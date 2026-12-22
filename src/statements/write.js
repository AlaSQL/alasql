import {cloneDeep, setOwn, setOwnJS} from '../utils/helpers.js';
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
	The rows of INSERT, UPDATE and DELETE on a table in memory pass through writeRows. Per row and
	in this order it runs the identity (insert), ON UPDATE and the SET list (update), the BEFORE
	and INSTEAD OF triggers, the checks and keys of tablerules.js, the write to table.data, the
	key and other indexes, and the AFTER triggers. The statements build the rows, with their
	defaults, and storage engines write rows their own way, in the statements.
*/

const alreadyExists = {
	pk: 'Cannot insert record, because it already exists in primary key index',
	uk: 'Cannot insert record, because it already exists in unique index',
};

// 4.x: the row triggers of a table run in the database that CREATE TABLE ran in, and its
// other indexes read the params of CREATE TABLE. A table without a home (one that a storage
// engine, Transaction.rollback or a ? parameter made) has no rules, and takes its rows as
// they are
const homes = new WeakMap();

export function startWrites(table, alasql, databaseid, params) {
	const home = {alasql, databaseid, params};
	homes.set(table, home);
	return home;
}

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

function insertRows(table, rows, ctx) {
	const output = ctx.output ? [] : undefined;
	let count = 0;

	// INSERT ... DEFAULT VALUES skips every rule, and a table without a home has none.
	// 4.x: the statement adds the rows its own way, as its error texts quote that code
	if (ctx.skipRules || !homes.has(table)) {
		const added = Array.from(rows);
		ctx.append(added);
		return {count: added.length, output: output && added.map(r => ({inserted: r}))};
	}

	for (let r of rows) {
		if (ctx.fill) r = ctx.fill(r);
		// 4.x: INSERT finds its table again for each row and calls its insert (ctx.insert), so a
		// trigger that drops or replaces the table changes where the next rows go.
		// 4.x: a row that a BEFORE or INSTEAD OF trigger stops is counted, and INSERT SELECT
		// counts and outputs the rows that IGNORE skips too
		if (ctx.insert(r) === false && !ctx.countSkipped) continue;
		count++;
		if (output) output.push({inserted: r});
	}
	return {count, output};
}

function updateRows(table, where, ctx) {
	const home = homes.get(table);
	const output = ctx.output ? [] : undefined;
	let count = 0;
	for (let i = 0, ilen = table.data.length; i < ilen; i++) {
		if (!where || where(table.data[i])) {
			const deleted = output ? cloneDeep(table.data[i]) : null;

			if (home) updateRow.call(table, ctx.assign, i, ctx.params, home);
			else ctx.assign(table.data[i]);

			if (output) output.push({inserted: cloneDeep(table.data[i]), deleted});
			// 4.x: a row that a BEFORE or INSTEAD OF trigger kept as it was is counted too
			count++;
		}
	}
	return {count, output};
}

// 4.x: a row that a BEFORE DELETE trigger keeps, or that an INSTEAD OF DELETE trigger takes,
// leaves table.data all the same. The AFTER DELETE triggers run once every row is gone, with a
// copy of each row, in the database of the statement, also on a table without a home
function deleteRows(table, where, ctx) {
	const home = homes.get(table);
	const before = table.data.length;
	const kept = [];
	const deleted = [];
	const keepDeleted = ctx.output || Object.keys(table.afterdelete || {}).length > 0;
	for (let i = 0, ilen = table.data.length; i < ilen; i++) {
		if (where(table.data[i])) {
			if (keepDeleted) deleted.push(cloneDeep(table.data[i]));
			if (home) deleteRow.call(table, i, home);
		} else {
			kept.push(table.data[i]);
		}
	}
	table.data = kept;

	if (table.afterdelete) {
		for (const r of deleted) {
			for (const tr in table.afterdelete) {
				const trigger = table.afterdelete[tr];
				if (trigger) ctx.alasql.executeTrigger(trigger, ctx.databaseid, r);
			}
		}
	}

	const count = before - table.data.length;
	return {count, output: ctx.output ? deleted.map(r => ({deleted: r})) : undefined};
}

// 4.x: DELETE without WHERE empties the table and its indexes, with no trigger
function deleteEveryRow(table, ctx) {
	const count = table.data.length;
	const output = ctx.output ? table.data.map(r => ({deleted: cloneDeep(r)})) : undefined;

	table.data.length = 0;
	for (const ix in table.uniqs) table.uniqs[ix] = {};
	for (const ix in table.indices) table.indices[ix] = {};

	return {count, output};
}

/*
	4.x: insertRow, updateRow and deleteRow keep the code of the table closures of 4.x as Bun
	bundled it, with the names table2 and params2 and the row read from this.data, as the error
	texts quote that code. Each runs with the table as this, and the home of the table.
*/

// One row of INSERT. Gives false when IGNORE skips the row. 4.x: alasql.inserted keeps the
// row when a trigger stops it
export function insertRow(r, orreplace, ignore, home) {
	var {alasql, databaseid, params} = home;
	var oldinserted = alasql.inserted;
	alasql.inserted = [r];

	var table2 = this;

	// orreplace and ignore are mutually exclusive - orreplace takes precedence
	if (orreplace && ignore) {
		ignore = false;
	}

	// Trigger prevent functionality
	var prevent = false;
	for (var tr in table2.beforeinsert) {
		var trigger = table2.beforeinsert[tr];
		if (trigger) {
			if (alasql.executeTrigger(trigger, databaseid, r) === false) {
				prevent = prevent || true;
			}
		}
	}
	if (prevent) return;

	// Trigger prevent functionality
	var escape = false;
	for (tr in table2.insteadofinsert) {
		escape = true;
		trigger = table2.insteadofinsert[tr];
		if (trigger) {
			alasql.executeTrigger(trigger, databaseid, r);
		}
	}
	if (escape) return;

	for (var columnid in table2.identities) {
		var ident = table2.identities[columnid];
		// Only auto-assign identity value if not explicitly provided or if NULL
		if (typeof r[columnid] === 'undefined' || r[columnid] === null) {
			r[columnid] = ident.value;
		}
	}

	// 4.x: the checks of INSERT get no params
	checkRow(table2, r, {}, alasql);
	syncKeyIndexes(table2);

	var toreplace;
	if (orreplace) {
		toreplace = rowToReplace(table2, r);
	} else {
		var conflict = keyConflict(table2, r);
		if (conflict && ignore) {
			alasql.inserted = oldinserted;
			return false; // Silently skip insertion and indicate it was skipped
		}
		if (conflict) throw new Error(alreadyExists[conflict.kind]);
	}

	if (toreplace) {
		// Do UPDATE!!!
		table2.update(
			function (t) {
				for (var f in r) setOwn(t, f, r[f]);
			},
			table2.data.indexOf(toreplace),
			params
		);
	} else {
		table2.data.push(r);

		for (var columnid in table2.identities) {
			var ident = table2.identities[columnid];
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

		indexRow(table2, r);

		// Update regular indices (non-unique)
		if (table2.inddefs) {
			for (var indexid in table2.inddefs) {
				var indexdef = table2.inddefs[indexid];
				var hh = indexdef.hh;
				if (table2.indices[hh]) {
					var addr = new Function('r,params,alasql', 'return ' + indexdef.rightfns)(
						r,
						params,
						alasql
					);
					if (!table2.indices[hh][addr]) {
						table2.indices[hh][addr] = [];
					}
					table2.indices[hh][addr].push(r);
				}
			}
		}
	}

	// Trigger prevent functionality
	for (var tr in table2.afterinsert) {
		var trigger = table2.afterinsert[tr];
		if (trigger) {
			alasql.executeTrigger(trigger, databaseid, r);
		}
	}
	alasql.inserted = oldinserted;
}

// One row of UPDATE: the row at index i becomes a changed copy. Gives false when a BEFORE
// UPDATE trigger stops it
export function updateRow(assignfn, i, params2, home) {
	var {alasql, databaseid} = home;
	var table2 = this;
	// TODO: Analyze the speed
	var r = cloneDeep(this.data[i]);

	syncKeyIndexes(table2);
	var keys = keysBeforeUpdate(table2, r, params2);

	assignfn(r, params2, alasql);

	// Prevent trigger
	var prevent = false;
	for (var tr in table2.beforeupdate) {
		var trigger = table2.beforeupdate[tr];
		if (trigger) {
			if (alasql.executeTrigger(trigger, databaseid, this.data[i], r) === false) {
				prevent = prevent || true;
			}
		}
	}
	if (prevent) return false;

	// Trigger prevent functionality
	var escape = false;
	for (var tr in table2.insteadofupdate) {
		escape = true;
		var trigger = table2.insteadofupdate[tr];
		if (trigger) {
			alasql.executeTrigger(trigger, databaseid, this.data[i], r);
		}
	}
	if (escape) return;

	checkRow(table2, r, params2, alasql);

	if (!keysAfterUpdate(table2, r, keys)) throw new Error('Record already exists');
	reindexRow(table2, r);

	this.data[i] = r;

	// Trigger prevent functionality
	for (var tr in table2.afterupdate) {
		var trigger = table2.afterupdate[tr];
		if (trigger) {
			alasql.executeTrigger(trigger, databaseid, this.data[i], r);
		}
	}
}

// One row of DELETE: the keys let go of the row at index, and the statement takes it out of
// table.data. Gives false when a BEFORE DELETE trigger stops it
export function deleteRow(index, home) {
	var {alasql, databaseid} = home;
	var table2 = this;
	var r = table2.data[index];

	// Prevent trigger
	var prevent = false;
	for (var tr in table2.beforedelete) {
		var trigger = table2.beforedelete[tr];
		if (trigger) {
			if (alasql.executeTrigger(trigger, databaseid, r) === false) {
				prevent = prevent || true;
			}
		}
	}
	if (prevent) return false;

	// Trigger prevent functionality
	var escape = false;
	for (var tr in table2.insteadofdelete) {
		escape = true;
		var trigger = table2.insteadofdelete[tr];
		if (trigger) {
			alasql.executeTrigger(trigger, databaseid, r);
		}
	}
	if (escape) return;

	syncKeyIndexes(table2);
	unindexRow(table2, r);
}

/*
	The rows of OUTPUT, from the {inserted, deleted} pairs of writeRows. * gives the columns of
	the inserted row, or of the deleted row for DELETE. DELETED.x reads the row before UPDATE.
	4.x: INSERT and DELETE have one row each, and every column reads it, also DELETED.x in INSERT
	and INSERTED.x in DELETE. A column that is not a plain column gives nothing (#2649).
	4.x: each reads its rows with the code of 4.x, INSERT VALUES with code compiled from the
	OUTPUT list (compiled), as the error texts quote that code
*/
export function outputRows(spec, pairs, compiled) {
	if (compiled) return pairs.map(pair => compiledOutputRow(spec)(pair.inserted));
	return pairs.map(function (pair) {
		if ('inserted' in pair && 'deleted' in pair) {
			return updateOutputRow(spec, pair.inserted, pair.deleted);
		}
		return oneSideOutputRow(spec, 'inserted' in pair ? pair.inserted : pair.deleted);
	});
}

function oneSideOutputRow(spec, r) {
	var outputRow = {};
	spec.columns.forEach(function (col) {
		if (col.columnid === '*') {
			for (var key in r) {
				setOwn(outputRow, key, r[key]);
			}
		} else {
			var colname = col.as || col.columnid;
			outputRow[colname] = r[col.columnid];
		}
	});
	return outputRow;
}

function updateOutputRow(spec, inserted, deleted) {
	var outputRow = {};
	spec.columns.forEach(function (col) {
		if (col.columnid === '*') {
			for (var key in inserted) {
				setOwn(outputRow, key, inserted[key]);
			}
		} else {
			var colname = col.as || col.columnid;
			if (col.tableid === 'DELETED') {
				outputRow[colname] = deleted[col.columnid];
			} else {
				outputRow[colname] = inserted[col.columnid];
			}
		}
	});
	return outputRow;
}

const compiledOutputRows = new WeakMap();

function compiledOutputRow(spec) {
	let fn = compiledOutputRows.get(spec);
	if (fn) return fn;
	let s = 'var outputRow = {};';
	spec.columns.forEach(function (col) {
		if (col.columnid === '*') {
			s += 'for(var key in r){ ' + setOwnJS('outputRow', 'key', 'r[key]') + ' }';
		} else {
			var colname = col.as || col.columnid;
			s += "outputRow['" + colname + "']=r['" + col.columnid + "'];";
		}
	});
	fn = new Function('r', s + 'return outputRow;');
	compiledOutputRows.set(spec, fn);
	return fn;
}
