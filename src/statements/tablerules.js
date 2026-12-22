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

// An UPDATE from a BEFORE UPDATE trigger must leave the outer addresses alone
// (#3287). Use one flat list of [key, old address, new address] triples per row,
// so we can check and apply the changes without calling a key expression again.
export function keysBeforeUpdate(table, r, params, current) {
	const pk = table.pk;
	const count = (pk ? 1 : 0) + (table.uk || noKeys).length;
	const keys = new Array(3 * count);
	if (pk) {
		keys[0] = pk;
		keys[1] = heldAddress(table, pk, pk.onrightfn(r, params));
	}
	let k = pk ? 3 : 0;
	for (const uk of table.uk || noKeys) {
		keys[k] = uk;
		// A UNIQUE index created after a nested UPDATE holds the replacement row.
		const row = current.replacement && !current.replacement[k] ? current.row : r;
		keys[k + 1] = heldAddress(table, uk, uk.onrightfn(row));
		k += 3;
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

// Compare addresses as values, before they become property names. A change from
// 1 to '1' counts as a move (#3282).
function available(table, keys, k, current) {
	// If a nested UPDATE replaced this row, its new address is now our old
	// address. It is already known, even when the key calls a user function.
	const replacement = current.replacement;
	if (replacement && replacement[k] === keys[k]) keys[k + 1] = replacement[k + 2];
	const addr = keys[k + 2];
	return typeof table.uniqs[keys[k].hh][addr] === 'undefined' || addr === keys[k + 1];
}

export function keysAfterUpdate(table, r, keys, current) {
	// Stop at the first conflict, before calling any more user functions.
	// CREATE UNIQUE INDEX in a trigger or key expression can append a key
	// while this UPDATE is running. Work out its old address when we reach it.
	const primary = table.pk ? 1 : 0;
	const unique = table.uk || noKeys;
	for (let i = 0; i < primary + unique.length; i++) {
		const k = 3 * i;
		if (k === keys.length) {
			const uk = unique[i - primary];
			keys.push(uk, uk.onrightfn(current.row), undefined);
		}
		keys[k + 2] = keys[k].onrightfn(r);
		if (!available(table, keys, k, current)) return false;
	}
	// A later key expression could run an UPDATE that took an earlier address.
	for (let k = 0; k < keys.length - 3; k += 3) {
		if (!available(table, keys, k, current)) return false;
	}
	return true;
}

export function reindexRow(table, r, keys) {
	for (let k = 0; k < keys.length; k += 3) {
		const index = table.uniqs[keys[k].hh];
		index[keys[k + 1]] = undefined;
		index[keys[k + 2]] = r;
	}
}
