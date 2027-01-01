if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 1091 - a join sees the changed rows of a storage engine', function () {
	const joins = [
		'SELECT link.id, item.name FROM link LEFT JOIN item ON link.itemid = item.itemid',
		'SELECT link.id, item.name FROM link LEFT JOIN item USING itemid',
		'SELECT link.id, item.name FROM link, item WHERE link.itemid = item.itemid',
	];

	// Runs every join before and after each change of the joined table
	async function readJoins() {
		const res = [];
		for (const sql of joins) res.push(await alasql.promise(sql));
		return res;
	}
	async function changeAndRead() {
		const res = [await readJoins()];
		await alasql.promise("UPDATE item SET name = 'changed' WHERE itemid = 10");
		res.push(await readJoins());
		await alasql.promise('INSERT INTO item SELECT * FROM ?', [[{itemid: 20, name: 'new'}]]);
		res.push(await readJoins());
		await alasql.promise('DELETE FROM item WHERE itemid = 10');
		res.push(await readJoins());
		return res;
	}
	const left = (one, two) => [one, two].map((name, i) => ({id: i + 1, name}));
	const inner = (one, two) => left(one, two).filter(row => row.name);
	const rows = (one, two) => [left(one, two), left(one, two), inner(one, two)];
	const expected = [
		rows('old', undefined),
		rows('changed', undefined),
		rows('changed', 'new'),
		rows(undefined, 'new'),
	];

	// Keeps its rows outside of the table and answers later, as INDEXEDDB does
	describe('an engine that keeps its rows outside of the table', function () {
		let store;

		before(function () {
			store = {
				link: [
					{id: 1, itemid: 10},
					{id: 2, itemid: 20},
				],
				item: [{itemid: 10, name: 'old'}],
			};
			const later = (cb, ...args) => setTimeout(() => cb(...args), 0);
			alasql.engines.TEST1091 = {
				fromTable(databaseid, tableid, cb, idx, query) {
					later(
						cb,
						store[tableid].map(row => ({...row})),
						idx,
						query
					);
				},
				intoTable(databaseid, tableid, value, columns, cb) {
					store[tableid].push(...value);
					later(cb, value.length);
				},
				updateTable(databaseid, tableid, assignfn, wherefn, params, cb) {
					const found = store[tableid].filter(row => !wherefn || wherefn(row, params));
					found.forEach(row => assignfn(row, params));
					later(cb, found.length);
				},
				deleteFromTable(databaseid, tableid, wherefn, params, cb) {
					const kept = store[tableid].filter(row => wherefn && !wherefn(row, params, alasql));
					const count = store[tableid].length - kept.length;
					store[tableid] = kept;
					later(cb, count);
				},
			};
			const db = new alasql.Database('test1091');
			db.engineid = 'TEST1091';
			db.tables = {link: {}, item: {}};
			alasql('USE test1091');
		});

		after(function () {
			alasql('USE alasql');
			delete alasql.databases.test1091;
			delete alasql.engines.TEST1091;
		});

		it('1. after UPDATE, INSERT and DELETE', async () => {
			assert.deepStrictEqual(await changeAndRead(), expected);
		});
	});

	// IndexedDB only exists in a browser
	if (typeof indexedDB !== 'undefined') {
		describe('INDEXEDDB', function () {
			before(async function () {
				await alasql.promise('DROP INDEXEDDB DATABASE IF EXISTS test1091idb');
				await alasql.promise(`
					CREATE INDEXEDDB DATABASE test1091idb;
					ATTACH INDEXEDDB DATABASE test1091idb;
					USE test1091idb;
					CREATE TABLE link (id INT, itemid INT);
					CREATE TABLE item (itemid INT, name STRING);
					INSERT INTO link VALUES (1, 10), (2, 20);
					INSERT INTO item VALUES (10, 'old')
				`);
				// A table that exists already has no rows in memory, as after loading the page again
				await alasql.promise('DETACH DATABASE test1091idb');
				await alasql.promise('ATTACH INDEXEDDB DATABASE test1091idb; USE test1091idb');
			});

			after(async function () {
				await alasql.promise('USE alasql');
				await alasql.promise('DETACH DATABASE test1091idb');
				await alasql.promise('DROP INDEXEDDB DATABASE test1091idb');
			});

			it('2. after UPDATE, INSERT and DELETE', async () => {
				assert.deepStrictEqual(await changeAndRead(), expected);
			});
		});
	}
});
