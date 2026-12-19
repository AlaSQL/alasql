// A caller can replace table.data or append rows without going through table.insert.
const indexedRows = new WeakMap();

export function rememberRows(table) {
	indexedRows.set(table, {data: table.data, length: table.data.length});
}

// DELETE filters into a new array. The old array may be assigned back later,
// but its deleted keys are no longer in the indexes.
export function forgetRows(table) {
	indexedRows.delete(table);
}

export function rebuildKeyIndex(table, key) {
	const index = (table.uniqs[key.hh] = {});
	table.data.forEach(row => {
		index[key.onrightfn(row)] = row;
	});
}

export function syncKeyIndexes(table) {
	const indexed = indexedRows.get(table);
	if (indexed && indexed.data === table.data && indexed.length === table.data.length) return;
	if (table.pk) rebuildKeyIndex(table, table.pk);
	for (const key of table.uk || []) rebuildKeyIndex(table, key);
	rememberRows(table);
}

export function checkRow(table, row, params, alasql) {
	for (const check of table.checks || []) {
		// A NULL check result passes. Only an explicit false violates the constraint.
		if (check.fn(row, params, alasql) === false) {
			throw new Error('Violation of CHECK constraint ' + (check.id || ''));
		}
	}
	for (const column of table.columns) {
		if (column.notnull && typeof row[column.columnid] === 'undefined') {
			throw new Error('Wrong NULL value in NOT NULL column ' + column.columnid);
		}
	}
}

// Keep UPDATE's old and new addresses local to the update. Key expressions
// can call user functions, so evaluate each address only once.
export function updateKeys(table, row, params) {
	const changes = new Map();
	if (table.pk) changes.set(table.pk, {old: table.pk.onrightfn(row, params)});
	for (const key of table.uk || []) changes.set(key, {old: key.onrightfn(row)});
	return changes;
}

// OR REPLACE updates the last conflict. Otherwise stop at the first one.
export function keyConflict(table, row, changes, replace = false) {
	function lookup(key) {
		const addr = key.onrightfn(row);
		if (changes) {
			const change = changes.get(key);
			change.next = addr;
			// Compare addresses before JS coerces them to object property names.
			if (addr === change.old) return;
		}
		return table.uniqs[key.hh][addr];
	}

	let conflict;
	if (table.pk) {
		const existing = lookup(table.pk);
		if (existing !== undefined) {
			conflict = {kind: 'pk', row: existing};
			if (!replace) return conflict;
		}
	}
	for (const key of table.uk || []) {
		const existing = lookup(key);
		if (existing !== undefined) {
			conflict = {kind: 'uk', row: existing};
			if (!replace) return conflict;
		}
	}
	return conflict;
}

export function indexRow(table, row, changes) {
	function add(key) {
		const addr = changes ? changes.get(key).next : key.onrightfn(row);
		table.uniqs[key.hh][addr] = row;
	}
	if (table.pk) add(table.pk);
	for (const key of table.uk || []) add(key);
	if (!changes) rememberRows(table);
}

export function unindexRow(table, row, changes) {
	let indexed = true;
	function remove(key, kind) {
		const index = table.uniqs[key.hh];
		const addr = changes ? changes.get(key).old : key.onrightfn(row);
		if (index[addr] === undefined) {
			if (!changes) throw new Error('Something wrong with ' + kind + ' index on table');
			indexed = false;
		}
		index[addr] = undefined;
	}
	if (table.pk) remove(table.pk, 'primary key');
	for (const key of table.uk || []) remove(key, 'unique');
	return indexed;
}
