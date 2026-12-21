/*
	The rules of a memory table: CHECK, NOT NULL, and the primary and unique keys.
	table.insert, table.update and table.delete (createtable.js) call them, one step each.

	A key is table.pk or one of table.uk. key.onrightfn(r) is the address of the row r
	in the index of the key, table.uniqs[key.hh].
*/

// What the key indexes of a table describe: the array of rows and how long it was
const indexed = new WeakMap();

const noKeys = [];

// Rows can arrive behind the rules: table.data is replaced, or rows are pushed into it
// (SELECT INTO a table does that, #1005). So check before a statement relies on the indexes.
export function syncKeyIndexes(table) {
	const seen = indexed.get(table);
	if (seen && seen.data === table.data && seen.length === table.data.length) return;
	rebuildKeyIndexes(table);
}

export function rebuildKeyIndexes(table) {
	if (table.pk) rebuildKeyIndex(table, table.pk);
	for (const uk of table.uk || noKeys) rebuildKeyIndex(table, uk);
	indexed.set(table, {data: table.data, length: table.data.length});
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

	const seen = indexed.get(table);
	if (seen) seen.length = table.data.length;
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
	const count = (table.pk ? 1 : 0) + (table.uk || noKeys).length;
	if (count === 0) return noKeys;

	const keys = new Array(2 * count);
	let k = 0;
	if (table.pk) keys[k++] = heldAddress(table, table.pk, table.pk.onrightfn(r, params));
	for (const uk of table.uk || noKeys) keys[k++] = heldAddress(table, uk, uk.onrightfn(r));
	return keys;
}

// 4.x: when a key does not hold the row that UPDATE is about to change, the index of that
// key is built again from the rows. That takes in a row changed behind the rules (#3283)
function heldAddress(table, key, addr) {
	if (typeof table.uniqs[key.hh][addr] === 'undefined') rebuildKeyIndex(table, key);
	return addr;
}

// Adds the new addresses to keys. Gives false when r moved to an address that is taken.
// The addresses are compared as values, before they become property names, so from 1 to
// '1' is a move (#3282)
export function keysAfterUpdate(table, r, keys) {
	const pk = table.pk;
	const count = keys.length / 2;
	let k = count;
	if (pk) {
		const addr = (keys[k] = pk.onrightfn(r));
		if (typeof table.uniqs[pk.hh][addr] !== 'undefined' && addr !== keys[k - count]) return false;
		k++;
	}
	for (const uk of table.uk || noKeys) {
		const addr = (keys[k] = uk.onrightfn(r));
		if (typeof table.uniqs[uk.hh][addr] !== 'undefined' && addr !== keys[k - count]) return false;
		k++;
	}
	return true;
}

export function reindexRow(table, r, keys) {
	const pk = table.pk;
	const count = keys.length / 2;
	let k = 0;
	if (pk) {
		table.uniqs[pk.hh][keys[k]] = undefined;
		table.uniqs[pk.hh][keys[k + count]] = r;
		k++;
	}
	for (const uk of table.uk || noKeys) {
		table.uniqs[uk.hh][keys[k]] = undefined;
		table.uniqs[uk.hh][keys[k + count]] = r;
		k++;
	}
}
