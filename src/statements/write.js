import {cloneDeep, setOwn} from '../utils/helpers.js';
import {
	syncKeyIndexes,
	checkRow,
	keyConflict,
	rowToReplace,
	indexRow,
	unindexRow,
	keysBeforeUpdate,
	keysAfterUpdate,
	reindexRow,
} from './tablerules.js';

/*
	The rows of INSERT, UPDATE and DELETE on a table in memory pass through writeRows. A table that
	CREATE TABLE made has insert, update and delete functions, and they take one row at a time
	through insertRow, updateRow and deleteRow. Per row and in this order these run the identity
	(insert), ON UPDATE and the SET list (update), the BEFORE and INSTEAD OF triggers, the checks
	and keys of tablerules.js, the write to table.data, the key and other indexes, and the AFTER
	triggers. writeRows calls the functions the table has, so a table without them, or with
	functions of its own, gets what they do. The statements build the rows, with their defaults,
	and storage engines write rows their own way, in the statements. An array given as a parameter
	is written as the data of a table without any of this (writeToArray).
*/

const alreadyExists = {
	pk: 'Cannot insert record, because it already exists in primary key index',
	uk: 'Cannot insert record, because it already exists in unique index',
};

/**
	Writes rows to a table in memory
	@param {object} table
	@param {string} op 'insert', 'update' or 'delete'
	@param {Iterable|function|null} rows The rows to insert, or for UPDATE and DELETE the WHERE as
	a function of a row (null for every row), as WHERE is read row by row while rows change
	@param {object} ctx What the statement asks for
	@return {{count: number, output: Array|undefined}} output holds {inserted, deleted} pairs
	when ctx.output is set
*/
export function writeRows(table, op, rows, ctx) {
	if (op === 'insert') return insertRows(table, rows, ctx);
	if (op === 'update') return updateRows(table, rows, ctx);
	if (rows) return deleteRows(table, rows, ctx);
	return deleteEveryRow(table, ctx);
}

// Each row goes through ctx.insert when the statement found an insert function on the table.
// INSERT VALUES looks when it compiles and INSERT SELECT when it runs. Without one, the rows are
// added as they are, and INSERT DEFAULT VALUES always adds its row so
function insertRows(table, rows, ctx) {
	const output = ctx.output ? [] : undefined;

	if (!ctx.insert) {
		const added = Array.from(rows);
		// 4.x: INSERT DEFAULT VALUES pushes into table.data, VALUES and SELECT give it a new array
		if (ctx.push) table.data.push(...added);
		else table.data = table.data.concat(added);
		return {count: added.length, output: output && added.map(r => ({inserted: r}))};
	}

	let count = 0;
	for (let r of rows) {
		if (ctx.fill) r = ctx.fill(r);
		// 4.x: ctx.insert finds the table again for each row, so a trigger that drops or replaces
		// the table changes where the next rows go (#3307).
		// 4.x: a row that a BEFORE or INSTEAD OF trigger stops is counted (#3309), and INSERT SELECT
		// counts and outputs the rows that IGNORE skips too (#3308)
		if (ctx.insert(r) === false && !ctx.countSkipped) continue;
		count++;
		if (output) output.push({inserted: r});
	}
	return {count, output};
}

function updateRows(table, where, ctx) {
	const output = ctx.output ? [] : undefined;
	let count = 0;
	for (let i = 0, ilen = table.data.length; i < ilen; i++) {
		if (!where || where(table.data[i])) {
			const deleted = output ? cloneDeep(table.data[i]) : null;

			if (table.update) table.update(ctx.assign, i, ctx.params);
			else ctx.assign(table.data[i]);

			if (output) output.push({inserted: cloneDeep(table.data[i]), deleted});
			// 4.x: a row that a BEFORE or INSTEAD OF trigger kept as it was is counted too (#3309)
			count++;
		}
	}
	return {count, output};
}

// 4.x: a row that a BEFORE DELETE trigger keeps, or that an INSTEAD OF DELETE trigger takes,
// leaves table.data all the same (#3310). The AFTER DELETE triggers run after each row, with a
// copy of it, in the database of the statement, also on a table without a delete function
function deleteRows(table, where, ctx) {
	if (Object.values(table.afterdelete || {}).some(Boolean)) {
		return deleteRowByRow(table, where, ctx);
	}

	const before = table.data.length;
	const kept = [];
	const deleted = [];
	for (let i = 0, ilen = table.data.length; i < ilen; i++) {
		if (where(table.data[i])) {
			if (ctx.output) deleted.push(cloneDeep(table.data[i]));
			if (table.delete) table.delete(i, ctx.params, ctx.alasql);
		} else {
			kept.push(table.data[i]);
		}
	}
	table.data = kept;

	const count = before - table.data.length;
	return {count, output: ctx.output ? deleted.map(r => ({deleted: r})) : undefined};
}

// DELETE on a table with AFTER DELETE triggers: each row leaves table.data before its triggers
// run. WHERE is read for every row first, so it does not see the table partly deleted
function deleteRowByRow(table, where, ctx) {
	const matched = [];
	table.data.forEach(function (row, position) {
		if (where(row)) matched.push({row, position});
	});

	// A new array, as DELETE without triggers gives one
	table.data = table.data.slice();

	const deleted = [];
	for (const {row, position} of matched) {
		let i = table.data.indexOf(row);
		if (i < 0) {
			// A trigger replaced the row, as UPDATE does, or deleted it
			i = position - deleted.length;
			if (!table.data[i] || !where(table.data[i])) continue;
		}

		const copy = cloneDeep(table.data[i]);
		if (table.delete) table.delete(i, ctx.params, ctx.alasql);
		table.data.splice(i, 1);
		deleted.push(copy);

		for (const tr in table.afterdelete) {
			const trigger = table.afterdelete[tr];
			if (trigger) ctx.alasql.executeTrigger(trigger, ctx.databaseid, copy);
		}
	}

	return {count: deleted.length, output: ctx.output ? deleted.map(r => ({deleted: r})) : undefined};
}

// 4.x: DELETE without WHERE empties the table and its indexes, with no trigger (#3312)
function deleteEveryRow(table, ctx) {
	const count = table.data.length;
	const output = ctx.output ? table.data.map(r => ({deleted: cloneDeep(r)})) : undefined;

	table.data.length = 0;
	for (const ix in table.uniqs) table.uniqs[ix] = {};
	for (const ix in table.indices) table.indices[ix] = {};

	return {count, output};
}

/**
	UPDATE ?, DELETE FROM ? and INSERT INTO ? write to the array that a parameter holds. For
	writeRows the array is the data of a table without columns, keys or triggers, and it belongs to
	no database
	@param {string} operation 'UPDATE', 'DELETE' or 'INSERT', for the error
	@param {number|string} paramIndex
	@param {function} compile Gives the statement function, which gets that table as its fourth
	argument
	@return {function} The compiled statement
*/
export function writeToArray(operation, paramIndex, compile) {
	return function (params, cb) {
		const data = params[paramIndex];
		if (!Array.isArray(data)) {
			const err = new Error(operation + ' requires an array for parameter ' + paramIndex);
			if (cb) return cb(null, err);
			throw err;
		}

		const table = {data};
		let finished = false;

		function finish(res, err) {
			finished = true;
			try {
				if (!err && table.data !== data) replaceRows(data, table.data);
			} catch (error) {
				res = null;
				err = error;
			}
			if (cb) return cb(res, err);
			if (err) throw err;
			return res;
		}

		try {
			// 4.x: compiled on every run, so a table that JavaScript replaced, changed or deleted
			// since the last run is seen (#3366)
			const statement = compile();
			return cb
				? statement(params, finish, undefined, table)
				: finish(statement(params, undefined, undefined, table));
		} catch (err) {
			// An error that cb threw is not reported to cb
			if (finished) throw err;
			return finish(null, err);
		}
	};
}

// INSERT and DELETE give a table a new array, and the caller's array gets the rows of it once the
// statement has succeeded. 4.x: INSERT writes every row again and not only the new ones, so an
// empty slot becomes undefined (#3367)
function replaceRows(data, rows) {
	data.length = 0;
	// By index, as for...of takes longer here for a long array on Node
	for (let i = 0; i < rows.length; i++) data.push(rows[i]);
}

/*
	The steps of one row, as the insert, update and delete functions of a table that CREATE TABLE
	made call them. Each runs with the table as this, and gets the home of the table.
*/

// One row of INSERT. Gives false when IGNORE skips the row. 4.x: alasql.inserted keeps the
// row when a BEFORE or INSTEAD OF trigger stops it (#3314)
export function insertRow(r, orreplace, ignore, home) {
	var {alasql, databaseid, params} = home;
	var oldinserted = alasql.inserted;
	alasql.inserted = [r];

	var table = this;

	// orreplace and ignore are mutually exclusive - orreplace takes precedence
	if (orreplace && ignore) {
		ignore = false;
	}

	// Trigger prevent functionality
	var prevent = false;
	for (var tr in table.beforeinsert) {
		var trigger = table.beforeinsert[tr];
		if (trigger) {
			if (alasql.executeTrigger(trigger, databaseid, r) === false) {
				prevent = prevent || true;
			}
		}
	}
	if (prevent) return;

	// Trigger prevent functionality
	var escape = false;
	for (tr in table.insteadofinsert) {
		escape = true;
		trigger = table.insteadofinsert[tr];
		if (trigger) {
			alasql.executeTrigger(trigger, databaseid, r);
		}
	}
	if (escape) return;

	for (var columnid in table.identities) {
		var ident = table.identities[columnid];
		// Only auto-assign identity value if not explicitly provided or if NULL
		if (typeof r[columnid] === 'undefined' || r[columnid] === null) {
			r[columnid] = ident.value;
		}
	}

	// 4.x: the checks of INSERT get no params (#3313)
	checkRow(table, r, {}, alasql);
	syncKeyIndexes(table);

	var toreplace;
	if (orreplace) {
		toreplace = rowToReplace(table, r);
	} else {
		var conflict = keyConflict(table, r);
		if (conflict && ignore) {
			alasql.inserted = oldinserted;
			return false; // Silently skip insertion and indicate it was skipped
		}
		if (conflict) throw new Error(alreadyExists[conflict.kind]);
	}

	if (toreplace) {
		// Do UPDATE!!!
		table.update(
			function (t) {
				for (var f in r) setOwn(t, f, r[f]);
			},
			table.data.indexOf(toreplace),
			params
		);
	} else {
		table.data.push(r);

		for (var columnid in table.identities) {
			var ident = table.identities[columnid];
			// Only increment if we used the auto-generated value
			// If user provided explicit value >= current counter, update counter
			if (
				typeof r[columnid] !== 'undefined' &&
				r[columnid] !== null &&
				+r[columnid] >= ident.value
			) {
				ident.value = +r[columnid] + ident.step;
			} else {
				ident.value += ident.step;
			}
		}

		indexRow(table, r);

		// Update regular indices (non-unique)
		if (table.inddefs) {
			for (var indexid in table.inddefs) {
				var indexdef = table.inddefs[indexid];
				var hh = indexdef.hh;
				if (table.indices[hh]) {
					var addr = new Function('r,params,alasql', 'var y;return ' + indexdef.rightfns)(
						r,
						params,
						alasql
					);
					if (!table.indices[hh][addr]) {
						table.indices[hh][addr] = [];
					}
					table.indices[hh][addr].push(r);
				}
			}
		}
	}

	// Trigger prevent functionality
	for (var tr in table.afterinsert) {
		var trigger = table.afterinsert[tr];
		if (trigger) {
			alasql.executeTrigger(trigger, databaseid, r);
		}
	}
	alasql.inserted = oldinserted;
}

// One row of UPDATE: the row at index i becomes a changed copy. Gives false when a BEFORE
// UPDATE trigger stops it
export function updateRow(assignfn, i, params, home) {
	var {alasql, databaseid} = home;
	var table = this;
	// TODO: Analyze the speed
	var r = cloneDeep(table.data[i]);

	syncKeyIndexes(table);
	var keys = keysBeforeUpdate(table, r, params);

	assignfn(r, params, alasql);

	// Prevent trigger
	var prevent = false;
	for (var tr in table.beforeupdate) {
		var trigger = table.beforeupdate[tr];
		if (trigger) {
			if (alasql.executeTrigger(trigger, databaseid, table.data[i], r) === false) {
				prevent = prevent || true;
			}
		}
	}
	if (prevent) return false;

	// Trigger prevent functionality
	var escape = false;
	for (var tr in table.insteadofupdate) {
		escape = true;
		var trigger = table.insteadofupdate[tr];
		if (trigger) {
			alasql.executeTrigger(trigger, databaseid, table.data[i], r);
		}
	}
	if (escape) return;

	checkRow(table, r, params, alasql);

	if (!keysAfterUpdate(table, r, keys)) throw new Error('Record already exists');
	reindexRow(table, r);

	table.data[i] = r;

	// Trigger prevent functionality
	for (var tr in table.afterupdate) {
		var trigger = table.afterupdate[tr];
		if (trigger) {
			alasql.executeTrigger(trigger, databaseid, table.data[i], r);
		}
	}
}

// One row of DELETE: the keys let go of the row at index, and the statement takes it out of
// table.data. Gives false when a BEFORE DELETE trigger stops it
export function deleteRow(index, home) {
	var {alasql, databaseid} = home;
	var table = this;
	var r = table.data[index];

	// Prevent trigger
	var prevent = false;
	for (var tr in table.beforedelete) {
		var trigger = table.beforedelete[tr];
		if (trigger) {
			if (alasql.executeTrigger(trigger, databaseid, r) === false) {
				prevent = prevent || true;
			}
		}
	}
	if (prevent) return false;

	// Trigger prevent functionality
	var escape = false;
	for (var tr in table.insteadofdelete) {
		escape = true;
		var trigger = table.insteadofdelete[tr];
		if (trigger) {
			alasql.executeTrigger(trigger, databaseid, r);
		}
	}
	if (escape) return;

	syncKeyIndexes(table);
	unindexRow(table, r);
}

/*
	The rows of OUTPUT, from the {inserted, deleted} pairs of writeRows. * gives the columns of
	the inserted row, or of the deleted row for DELETE. DELETED.x reads the row before UPDATE.
	4.x: INSERT and DELETE have one row each, and every column reads it, also DELETED.x in INSERT
	and INSERTED.x in DELETE. A column that is not a plain column gives nothing (#2649)
*/
export function outputRows(spec, pairs) {
	return pairs.map(function (pair) {
		const both = 'inserted' in pair && 'deleted' in pair;
		const r = 'inserted' in pair ? pair.inserted : pair.deleted;
		const outputRow = {};
		for (const col of spec.columns) {
			if (col.columnid === '*') {
				for (const key in r) setOwn(outputRow, key, r[key]);
			} else {
				const from = both && col.tableid === 'DELETED' ? pair.deleted : r;
				outputRow[col.as || col.columnid] = from[col.columnid];
			}
		}
		return outputRow;
	});
}
