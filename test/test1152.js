if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
	// Node has no IndexedDB, so the tests run on an implementation of it in memory
	var fakeIndexedDB = require('fake-indexeddb').indexedDB;
}

let testId = '1152'; // SHOW COLUMNS and ALTER TABLE on an IndexedDB table

describe(`Test ${testId} - SHOW COLUMNS and ALTER TABLE on an IndexedDB table`, function () {
	const sql = alasql.promise;
	const ixdb = 'test' + testId;
	let setGlobal = false;

	// A new page load: the database is attached again and the table comes from IndexedDB
	async function reattach() {
		await sql(`USE alasql; DETACH DATABASE ${ixdb}`);
		await sql(`ATTACH INDEXEDDB DATABASE ${ixdb}; USE ${ixdb}`);
	}

	const columnids = cols => cols.map(col => col.columnid);

	before(async function () {
		if (!globalThis.indexedDB) {
			globalThis.indexedDB = fakeIndexedDB;
			setGlobal = true;
		}
		await sql(`DROP INDEXEDDB DATABASE IF EXISTS ${ixdb}`);
	});

	after(async function () {
		await sql(`DROP INDEXEDDB DATABASE IF EXISTS ${ixdb}`);
		if (setGlobal) {
			delete globalThis.indexedDB;
		}
	});

	beforeEach(async function () {
		await sql(`CREATE INDEXEDDB DATABASE ${ixdb}; ATTACH INDEXEDDB DATABASE ${ixdb}; USE ${ixdb}`);
		await sql('CREATE TABLE users (id INT, email STRING)');
		await sql("INSERT INTO users VALUES (1, 'a@x.com'), (2, 'b@x.com')");
		await reattach();
	});

	afterEach(async function () {
		await sql(`USE alasql; DETACH DATABASE ${ixdb}`);
		await sql(`DROP INDEXEDDB DATABASE ${ixdb}`);
	});

	it('A) SHOW COLUMNS after ATTACH gives the columns of the stored rows', async function () {
		const res = await sql('SHOW COLUMNS FROM users');
		assert.deepStrictEqual(res, [
			{columnid: 'id', dbtypeid: undefined, dbsize: undefined},
			{columnid: 'email', dbtypeid: undefined, dbsize: undefined},
		]);
	});

	it('B) ALTER TABLE ADD COLUMN after ATTACH', async function () {
		const res = [];
		res.push(await sql('ALTER TABLE users ADD COLUMN name STRING'));
		res.push(columnids(await sql('SHOW COLUMNS FROM users')));
		// VALUES without a column list are matched to the columns of the table
		res.push(await sql("INSERT INTO users VALUES (3, 'c@x.com', 'Carol')"));
		await reattach();
		res.push(columnids(await sql('SHOW COLUMNS FROM users')));
		res.push(await sql('SELECT * FROM users'));
		assert.deepStrictEqual(res, [
			1,
			['id', 'email', 'name'],
			1,
			['id', 'email', 'name'],
			[
				{id: 1, email: 'a@x.com', name: undefined},
				{id: 2, email: 'b@x.com', name: undefined},
				{id: 3, email: 'c@x.com', name: 'Carol'},
			],
		]);
	});

	it('C) ALTER TABLE RENAME COLUMN changes the stored rows', async function () {
		const res = [];
		res.push(await sql('ALTER TABLE users RENAME COLUMN email TO mail'));
		res.push(await sql('SELECT * FROM users'));
		await reattach();
		res.push(columnids(await sql('SHOW COLUMNS FROM users')));
		res.push(await sql('SELECT * FROM users'));
		assert.deepStrictEqual(res, [
			2,
			[
				{id: 1, mail: 'a@x.com'},
				{id: 2, mail: 'b@x.com'},
			],
			['id', 'mail'],
			[
				{id: 1, mail: 'a@x.com'},
				{id: 2, mail: 'b@x.com'},
			],
		]);
	});

	it('D) ALTER TABLE DROP COLUMN removes the column from the stored rows', async function () {
		const res = [];
		res.push(await sql('ALTER TABLE users DROP COLUMN email'));
		await reattach();
		res.push(columnids(await sql('SHOW COLUMNS FROM users')));
		res.push(await sql('SELECT * FROM users'));
		assert.deepStrictEqual(res, [2, ['id'], [{id: 1}, {id: 2}]]);
	});

	it('E) ALTER TABLE RENAME TO renames the object store', async function () {
		const res = [];
		res.push(await sql('ALTER TABLE users RENAME TO people'));
		res.push(await sql('SELECT * FROM people'));
		await reattach();
		res.push(await sql('SHOW TABLES'));
		res.push(await sql('SELECT * FROM people'));
		const rows = [
			{id: 1, email: 'a@x.com'},
			{id: 2, email: 'b@x.com'},
		];
		assert.deepStrictEqual(res, [1, rows, [{tableid: 'people'}], rows]);
	});
});
