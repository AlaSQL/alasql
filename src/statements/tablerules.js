/*
	The rules of a memory table: CHECK, NOT NULL, and the primary and unique keys.
	table.insert, table.update and table.delete (createtable.js) call them, one step each.

	A key is table.pk or one of table.uk. key.onrightfn(r) is the address of the row r
	in the index of the key, table.uniqs[key.hh].
*/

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
export function keysAfterUpdate(table, r, keys, current) {
	const pk = table.pk;
	let k = keys.length / 2;
	if (pk) {
		const addr = (keys[k++] = keepAddress(pk, 'after', pk.onrightfn(r)));
		if (takenByOtherRow(table, pk, addr, current)) {
			return false;
		}
	}
	for (const uk of table.uk || noKeys) {
		const addr = (keys[k++] = keepAddress(uk, 'after', uk.onrightfn(r)));
		if (takenByOtherRow(table, uk, addr, current)) {
			return false;
		}
	}
	return true;
}

// The index uses property names, so 1 and '1' can refer to the same row (#3282).
// A trigger can update another row or replace this one, so check the current row too.
function takenByOtherRow(table, key, addr, current) {
	const index = table.uniqs[key.hh];
	const row = index[addr];
	return (
		typeof row !== 'undefined' && (row !== current || row !== index[lastAddress(key, 'before')])
	);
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
