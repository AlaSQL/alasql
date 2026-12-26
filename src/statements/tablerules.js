/*
	The rules of a memory table: CHECK, NOT NULL, foreign keys, DEFAULT, ON UPDATE, IDENTITY,
	and the primary and unique keys.

	table.schema holds the definition as data. compileTableRules builds the rules from it onto
	the fields that INSERT, UPDATE and DELETE read: table.pk, table.uk, table.checks,
	table.defaultfns, table.onupdatefns and table.identities. table.insert, table.update and
	table.delete (createtable.js) call the rules below, one step each.

	A key is table.pk or one of table.uk. key.onrightfn(r) is the address of the row r
	in the index of the key, table.uniqs[key.hh].
*/

import {hash} from '../utils/helpers.js';

// The schema of a table that has no rules yet. It is not enumerable, so that BEGIN TRANSACTION,
// which keeps the database as JSON, and the storage engines see the table as before.
// tableid is the name at CREATE TABLE, which the errors of its foreign keys name (4.x, also
// after RENAME TO) (v5.0.0, #3298)
export function startSchema(table, tableid) {
	const schema = {
		tableid,
		columns: [],
		pk: null,
		uniques: [],
		foreignKeys: [],
		checks: [],
		// set when CREATE TABLE has read every column, as 4.x builds them only then
		defaults: null,
		onupdate: null,
		identity: [],
		triggers: [],
	};
	Object.defineProperty(table, 'schema', {value: schema, writable: true, configurable: true});
	return schema;
}

// The entry of a column in the schema, found by the column object of table.columns, as
// ALTER TABLE changes that object
const columnEntries = new WeakMap();

export function addSchemaColumn(table, col) {
	const entry = {
		columnid: col.columnid,
		dbtypeid: col.dbtypeid,
		dbsize: col.dbsize,
		dbprecision: col.dbprecision,
		notnull: col.notnull,
	};
	columnEntries.set(col, entry);
	table.schema.columns.push(entry);
}

export function schemaColumn(col) {
	return columnEntries.get(col);
}

// The place of a CHECK or FOREIGN KEY among both
export function checkOrder(schema) {
	return schema.checks.length + schema.foreignKeys.length;
}

/*
	The key of CREATE UNIQUE INDEX. A table that a storage engine or ROLLBACK made has no schema,
	as 4.x keeps only its data and some rules there, so it gets the key alone.
*/
export function addUniqueIndex(table, entry, alasql, internal) {
	if (table.schema) {
		table.schema.uniques.push(entry);
		compileTableRules(table, alasql, internal);
	} else {
		buildUniqueKey(table, entry, alasql, internal);
	}
}

/*
	Builds every rule of the schema that is not built yet. CREATE TABLE adds the rules one by one
	and builds each at once, so table.checks and table.uk are in the order of the definition, and
	a CREATE TABLE that throws half way keeps the rules before the error (4.x) (v5.0.0, #3297). A rule that is
	built is never built again, so its key, its index and its identity counter stay.
*/
export function compileTableRules(table, alasql, internal) {
	const schema = table.schema;

	for (const identity of schema.identity) {
		if (once(identity)) {
			table.identities[identity.columnid] = {value: identity.seed, step: identity.step};
		}
	}

	if (schema.pk && once(schema.pk)) buildPrimaryKey(table, schema.pk);
	for (const unique of schema.uniques) {
		if (once(unique)) buildUniqueKey(table, unique, alasql, internal);
	}

	// CHECK and FOREIGN KEY share table.checks, in the order of the definition
	const checks = schema.checks.concat(schema.foreignKeys).sort((a, b) => a.order - b.order);
	for (const entry of checks) {
		if (!once(entry)) continue;
		if (schema.checks.includes(entry)) table.checks.push(buildCheck(entry));
		else table.checks.push(buildForeignKey(entry, schema.tableid, internal));
	}

	if (schema.defaults && once(schema.defaults)) {
		table.defaultfns = schema.defaults
			.map(d => JSON.stringify('' + d.columnid) + ':' + d.expression.toJS('r', ''))
			.join(',');
	}
	if (schema.onupdate && once(schema.onupdate)) {
		table.onupdatefns = schema.onupdate
			.map(u => `r[${JSON.stringify(u.columnid)}]=` + u.expression.toJS('r', ''))
			.join(';');
	}
}

/*
	ALTER TABLE RENAME COLUMN, once the columns and the rows have the new name: the schema names
	the column as `to`, and the rules that hold compiled code are built again from it. Names and
	expressions are replaced and not changed, as they belong to the parsed CREATE TABLE, which can
	run again. A table that a storage engine or ROLLBACK made has its identity counters, but no
	schema.
*/
export function renameRuleColumn(table, from, to, alasql, internal) {
	const identities = table.identities;
	if (identities && Object.prototype.hasOwnProperty.call(identities, from)) {
		identities[to] = identities[from];
		delete identities[from];
	}

	const schema = table.schema;
	if (!schema) return;

	const yy = alasql.yy;
	const copyWith = (node, change) => Object.assign(Object.create(node), change);
	const renameIn = expr =>
		expr.rewrite(function (node) {
			if (node instanceof yy.Column && node.columnid === from)
				return copyWith(node, {columnid: to});
		});
	// In a key "a" and the prefix a(N) are the column too, see indexColumnToJS
	const renameInKey = function (item) {
		const expr = item.expression;
		if (expr instanceof yy.StringValue && expr.doubleQuoted && expr.value === from) {
			return copyWith(item, {expression: copyWith(expr, {value: to})});
		}
		if (
			expr instanceof yy.FuncValue &&
			expr.funcid === from &&
			expr.args &&
			expr.args.length === 1 &&
			expr.args[0] instanceof yy.NumValue
		) {
			return copyWith(item, {expression: copyWith(expr, {funcid: to})});
		}
		return renameIn(item);
	};

	const {pk, uniques, checks, foreignKeys, defaults, onupdate, identity} = schema;
	for (const entry of [pk].concat(uniques, checks, foreignKeys, defaults, onupdate, identity)) {
		if (!entry) continue;
		if (entry.columns) entry.columns = renameInList(entry.columns, from, to);
		if (entry.column === from) entry.column = to;
		if (entry.columnid === from) entry.columnid = to;
		if (entry.expression) entry.expression = renameIn(entry.expression);
		if (entry.expressions) entry.expressions = entry.expressions.map(renameInKey);
	}

	// The keys of the rows stay the same, so each index moves to its new key as it is
	const keys = () => (table.pk ? [table.pk] : noKeys).concat(table.uk || noKeys);
	const indexes = keys().map(key => table.uniqs[key.hh]);
	keys().forEach(key => delete table.uniqs[key.hh]);
	if (table.uk) table.uk = [];
	table.checks = [];
	for (const entry of [pk, defaults, onupdate].concat(uniques, checks, foreignKeys)) {
		built.delete(entry);
	}
	compileTableRules(table, alasql, internal);
	keys().forEach((key, i) => (table.uniqs[key.hh] = indexes[i]));

	uniques.forEach(function (entry, i) {
		const uk = table.uk[i];
		if (entry.index) table.uniqdefs[entry.name] = {rightfns: uk.onrightfns, hh: uk.hh};
	});
}

// ALTER TABLE RENAME COLUMN: the foreign keys of all tables that refer to the column. They read
// the names from their entry in the schema, so nothing is built again
export function renameReferencedColumn(databases, databaseid, tableid, from, to) {
	for (const db of Object.values(databases)) {
		for (const table of Object.values(db.tables || {})) {
			if (!table || !table.schema) continue;
			for (const entry of table.schema.foreignKeys) {
				if (entry.table.tableid !== tableid || entry.table.databaseid !== databaseid) continue;
				entry.refColumns = renameInList(entry.refColumns, from, to);
				for (const columnid of entry.columns) {
					const fk = table.xcolumns[columnid] && table.xcolumns[columnid].foreignkey;
					if (fk && fk.tableid === tableid && fk.columnid === from) fk.columnid = to;
				}
			}
		}
	}
}

function renameInList(columnids, from, to) {
	return columnids.map(columnid => (columnid === from ? to : columnid));
}

// An entry is marked before it is built, so one that threw is not built later either, as in 4.x
const built = new WeakSet();

function once(entry) {
	if (built.has(entry)) return false;
	built.add(entry);
	return true;
}

/**
 JS for a column of an index, or with a prefix length for its first `prefix` characters,
 as in MySQL's a(N) (#406)
 */
export function columnPrefixToJS(columnid, prefix) {
	var col = 'r[' + JSON.stringify(columnid) + ']';
	if (prefix === undefined) {
		return col;
	}
	return '(' + col + '==null?' + col + ':String(' + col + ').substr(0,' + prefix + '))';
}

function buildPrimaryKey(table, entry) {
	const pk = (table.pk = {});
	pk.columns = entry.columns;
	pk.onrightfns = entry.columns
		.map(function (columnid, i) {
			return columnPrefixToJS(columnid, entry.prefixes && entry.prefixes[i]);
		})
		.join("+'`'+");
	pk.onrightfn = new Function('r', 'var y;return ' + pk.onrightfns);
	pk.hh = hash(pk.onrightfns);
	table.uniqs[pk.hh] = {};
}

// Three forms, as 4.x builds them: UNIQUE on a column, UNIQUE (...) of the table and
// CREATE UNIQUE INDEX. The order of the steps is kept, as a key whose code fails stays in table.uk
function buildUniqueKey(table, entry, alasql, internal) {
	const uk = {};
	if (!entry.index) {
		table.uk = table.uk || [];
		table.uk.push(uk);
	}

	if (!entry.expressions) {
		uk.columns = entry.columns;
		uk.onrightfns = columnPrefixToJS(entry.columns[0]);
		uk.onrightfn = new Function('r', 'var y;return ' + uk.onrightfns);
	} else {
		uk.columns = entry.expressions;
		uk.onrightfns = entry.expressions
			.map(function (expr) {
				return internal.indexColumnToJS(expr.expression, table);
			})
			.join("+'`'+");
		// 4.x: the key of CREATE UNIQUE INDEX is compiled without `var y` (v5.0.0, #3296)
		const ukfn = new Function(
			'r,params,alasql',
			(entry.index ? '' : 'var y;') + 'return ' + uk.onrightfns
		);
		// The key can call functions that compile to alasql.*, as UNIQUE (ROUND(a)) does (#2876)
		uk.onrightfn = function (r, params) {
			return ukfn(r, params, alasql);
		};
	}

	if (entry.index) {
		table.uk = table.uk || [];
		table.uk.push(uk);
	}
	uk.hh = hash(uk.onrightfns);
	// CREATE INDEX makes and fills the index of its own key, after it names the index in uniqdefs
	if (!entry.index) table.uniqs[uk.hh] = {};
}

// A CHECK on a column and one of the table give objects of two shapes, as in 4.x
function buildCheck(entry) {
	const fn = new Function('r,params,alasql', 'var y;return ' + entry.expression.toJS('r', ''));
	if (entry.column !== undefined) return {id: entry.name, fn};
	return {fn, id: entry.name, fk: false};
}

function buildForeignKey(entry, tableid, internal) {
	const parent = entry.table;

	// The columns are read from the entry for each row, as RENAME COLUMN changes them there
	if (entry.column !== undefined) {
		const fn = function (r) {
			const columnid = entry.columns[0];
			const fkcolumnid = entry.refColumns[0];
			var rr = {};
			var val = r[columnid];
			// Only check foreign key if value is not null, undefined, or NaN
			if (val != null && !(typeof val === 'number' && isNaN(val))) {
				rr[fkcolumnid] = val;
				// Get the table when checking, as storage engines can replace the table object
				var fkdb = internal.bind.table(parent, parent.databaseid).db;
				var fktable = fkdb.tables[parent.tableid];
				if (!foreignKeyExists(fktable, rr)) {
					throw new Error('Foreign key "' + val + '" not found in table "' + parent.tableid + '"');
				}
			}
			return true;
		};
		return {fn, fk: true};
	}

	const fn = function (r) {
		var rr = {};

		//Composite foreign keys
		entry.refColumns.forEach(function (colFk, i) {
			var val = r[entry.columns[i]];
			// Only include non-null, non-undefined, non-NaN values
			if (val != null && !(typeof val === 'number' && isNaN(val))) {
				rr[colFk] = val;
			}
		});

		if (Object.keys(rr).length === 0) {
			//all values of foreign key was null
			return true;
		}
		if (Object.keys(rr).length !== entry.columns.length) {
			throw new Error('Invalid foreign key on table ' + tableid);
		}
		//reset fkTable as we need an up to date uniqs
		var fkdb = internal.bind.table(parent, parent.databaseid).db;
		var fktable = fkdb.tables[parent.tableid];
		if (!foreignKeyExists(fktable, rr)) {
			var keyValues = entry.columns.map(function (col) {
				return r[col];
			});
			throw new Error(
				'Foreign key "' + keyValues.join(', ') + '" not found in table "' + parent.tableid + '"'
			);
		}
		return true;
	};
	return {fn, id: entry.name, fk: true};
}

// Whether the referenced table has a row with the key values in rr. In a table with a primary
// key, the index of the key with the named columns is used. Otherwise the named columns are
// searched, as SQL-92 allows a foreign key to a UNIQUE column (#2779, #3153)
function foreignKeyExists(fktable, rr) {
	var columnids = Object.keys(rr);
	var hasPk = fktable.pk && fktable.pk.columns && fktable.pk.columns.length > 0;
	var key =
		hasPk &&
		[fktable.pk].concat(fktable.uk || []).find(function (key) {
			return (
				key.columns.length === columnids.length &&
				// the columns of UNIQUE (a, b) are expressions
				key.columns.every(col => columnids.includes(col.expression ? col.expression.columnid : col))
			);
		});
	if (key) {
		// The key can hold only a prefix of the values, so compare the whole values (#2883)
		var parent = fktable.uniqs[key.hh][key.onrightfn(rr)];
		var found =
			!!parent &&
			columnids.every(function (columnid) {
				return String(parent[columnid]) === String(rr[columnid]);
			});
		if (found || key === fktable.pk) return found;
	}
	return fktable.data.some(function (row) {
		return columnids.every(function (columnid) {
			return row[columnid] != null && String(row[columnid]) === String(rr[columnid]);
		});
	});
}

// The array of rows that the key indexes of a table were built from
const indexed = new WeakMap();

const noKeys = [];

// CREATE TABLE: the indexes are empty, and they describe the array the table has now
export function startKeyIndexes(table) {
	indexed.set(table, table.data);
}

// table.data can be replaced behind the rules (alasql.tables.t.data = rows), so check before
// a statement relies on the indexes.
// 4.x: rows pushed into the same array are not seen, as SELECT INTO a table does (#3285)
export function syncKeyIndexes(table) {
	if (indexed.get(table) === table.data) return;
	rebuildKeyIndexes(table);
	indexed.set(table, table.data);
}

export function rebuildKeyIndexes(table) {
	if (table.pk) rebuildKeyIndex(table, table.pk);
	for (const uk of table.uk || noKeys) rebuildKeyIndex(table, uk);
}

// If the rows hold duplicate keys, the last one wins
function rebuildKeyIndex(table, key) {
	const index = (table.uniqs[key.hh] = {});
	table.data.forEach(function (row) {
		index[key.onrightfn(row)] = row;
	});
}

export function checkRow(table, r, params, alasql) {
	for (const check of table.checks || []) {
		// A CHECK that gives NULL passes, only false fails
		if (check.fn(r, params, alasql) === false) {
			throw new Error('Violation of CHECK constraint ' + (check.id || ''));
		}
	}
	for (const column of table.columns) {
		if (column.notnull && typeof r[column.columnid] === 'undefined') {
			throw new Error('Wrong NULL value in NOT NULL column ' + column.columnid);
		}
	}
}

// INSERT: the first key of r that is taken, as {kind: 'pk' | 'uk', row}
export function keyConflict(table, r) {
	const pk = table.pk;
	if (pk) {
		const row = table.uniqs[pk.hh][pk.onrightfn(r)];
		if (typeof row !== 'undefined') return {kind: 'pk', row};
	}
	for (const uk of table.uk || noKeys) {
		const row = table.uniqs[uk.hh][uk.onrightfn(r)];
		if (typeof row !== 'undefined') return {kind: 'uk', row};
	}
}

// INSERT OR REPLACE: 4.x replaces one row, the row under the last key of r that is taken.
// A row under an earlier key stays as it is (#3281)
export function rowToReplace(table, r) {
	const pk = table.pk;
	let taken;
	if (pk) {
		const row = table.uniqs[pk.hh][pk.onrightfn(r)];
		if (typeof row !== 'undefined') taken = row;
	}
	for (const uk of table.uk || noKeys) {
		const row = table.uniqs[uk.hh][uk.onrightfn(r)];
		if (typeof row !== 'undefined') taken = row;
	}
	return taken;
}

export function indexRow(table, r) {
	if (table.pk) table.uniqs[table.pk.hh][table.pk.onrightfn(r)] = r;
	for (const uk of table.uk || noKeys) table.uniqs[uk.hh][uk.onrightfn(r)] = r;
}

// DELETE: a key that does not hold r stops it, and the keys before it have let go of r
export function unindexRow(table, r) {
	const pk = table.pk;
	if (pk) {
		const index = table.uniqs[pk.hh];
		const addr = pk.onrightfn(r);
		if (typeof index[addr] === 'undefined') {
			throw new Error('Something wrong with primary key index on table');
		}
		index[addr] = undefined;
	}
	for (const uk of table.uk || noKeys) {
		const index = table.uniqs[uk.hh];
		const addr = uk.onrightfn(r);
		if (typeof index[addr] === 'undefined') {
			throw new Error('Something wrong with unique index on table');
		}
		index[addr] = undefined;
	}
}

// UPDATE works out each address once before the row changes and once after, as a key can
// call a function of the user. One list per row holds both, first the old addresses with
// the primary key first, then the new ones in the same order. A list for each of the two
// made UPDATE 20 percent slower on Node.
export function keysBeforeUpdate(table, r, params) {
	const pk = table.pk;
	const count = (pk ? 1 : 0) + (table.uk || noKeys).length;
	if (count === 0) return noKeys;

	const keys = new Array(2 * count);
	let k = 0;
	if (pk) keys[k++] = heldAddress(table, pk, keepAddress(pk, 'before', pk.onrightfn(r, params)));
	for (const uk of table.uk || noKeys) {
		keys[k++] = heldAddress(table, uk, keepAddress(uk, 'before', uk.onrightfn(r)));
	}
	return keys;
}

// 4.x: when a key does not hold the row that UPDATE is about to change, the index of that
// key is built again from the rows. That takes in a row that was pushed or changed behind
// the rules, which no other statement does (#3283, #3285)
function heldAddress(table, key, addr) {
	if (typeof table.uniqs[key.hh][addr] === 'undefined') rebuildKeyIndex(table, key);
	return addr;
}

// Adds the new addresses to keys. Gives false when r moved to an address that is taken.
// The addresses are compared as values, before they become property names, so from 1 to
// '1' is a move (#3282)
export function keysAfterUpdate(table, r, keys) {
	const pk = table.pk;
	let k = keys.length / 2;
	if (pk) {
		const addr = (keys[k++] = keepAddress(pk, 'after', pk.onrightfn(r)));
		if (typeof table.uniqs[pk.hh][addr] !== 'undefined' && addr !== lastAddress(pk, 'before')) {
			return false;
		}
	}
	for (const uk of table.uk || noKeys) {
		const addr = (keys[k++] = keepAddress(uk, 'after', uk.onrightfn(r)));
		if (typeof table.uniqs[uk.hh][addr] !== 'undefined' && addr !== lastAddress(uk, 'before')) {
			return false;
		}
	}
	return true;
}

export function reindexRow(table, r) {
	const pk = table.pk;
	if (pk) {
		table.uniqs[pk.hh][lastAddress(pk, 'before')] = undefined;
		table.uniqs[pk.hh][lastAddress(pk, 'after')] = r;
	}
	for (const uk of table.uk || noKeys) {
		table.uniqs[uk.hh][lastAddress(uk, 'before')] = undefined;
		table.uniqs[uk.hh][lastAddress(uk, 'after')] = r;
	}
}

// 4.x: the addresses of a key are read back from the key, where the last UPDATE that worked
// them out left them, as main kept them on pk.pkaddr and uk.ukaddr. So an UPDATE that a
// BEFORE UPDATE trigger runs inside another UPDATE of the table changes the addresses the
// outer one then uses. Without this rule, keysAfterUpdate and reindexRow read keys (#3287)
const lastAddresses = new WeakMap();

function keepAddress(key, when, addr) {
	let last = lastAddresses.get(key);
	if (!last) lastAddresses.set(key, (last = {before: undefined, after: undefined}));
	last[when] = addr;
	return addr;
}

// A key that CREATE UNIQUE INDEX added during the UPDATE has no address yet, as on main
function lastAddress(key, when) {
	const last = lastAddresses.get(key);
	return last && last[when];
}
