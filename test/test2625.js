if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '2625'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - a rollback brings the rows back and keeps the database`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
	});

	after(function () {
		alasql('drop database test' + testId);
		['a', 'b', 'c', 'x'].forEach(function (name) {
			if (alasql.databases['test' + testId + name]) alasql('drop database test' + testId + name);
		});
	});

	// The result of a statement, or the message when it throws
	function run(target, sql, params) {
		try {
			return target.exec ? target.exec(sql, params) : alasql(sql, params);
		} catch (err) {
			return 'ERR ' + err.message;
		}
	}

	it('A) tx.rollback() keeps the Database and its tables', function () {
		const db = new alasql.Database('test2625a');
		db.exec('CREATE TABLE t (a INT PRIMARY KEY)');
		db.exec('INSERT INTO t VALUES (1)');
		const table = db.tables.t;
		db.transaction(function (tx) {
			tx.exec('INSERT INTO t VALUES (2)');
			tx.rollback();
		});
		let res = [
			alasql.databases.test2625a === db,
			alasql.databases.test2625a instanceof alasql.Database,
			db.tables.t === table,
			db.tables.t instanceof alasql.Table,
			run(alasql, 'INSERT INTO test2625a.t VALUES (1)'),
			run(alasql, 'INSERT INTO test2625a.t VALUES (2)'),
			run(alasql, 'SELECT * FROM test2625a.t'),
		];
		assert.deepStrictEqual(res, [
			true,
			true,
			true,
			true,
			'ERR Cannot insert record, because it already exists in primary key index',
			1,
			[{a: 1}, {a: 2}],
		]);
	});

	it('B) tx.rollback() undoes INSERT, UPDATE and DELETE, and the rules still hold', function () {
		const db = new alasql.Database('test2625b');
		let fired = [];
		alasql.fn.test2625fired = function (row) {
			fired.push(row.id);
		};
		db.exec('CREATE TABLE t (id INT IDENTITY(1,1) PRIMARY KEY, u INT UNIQUE, d DATE, j JSON)');
		db.exec('CREATE INDEX ix ON t (u)');
		// CREATE TRIGGER reads the current database
		alasql('USE test2625b; CREATE TRIGGER tr AFTER INSERT ON t CALL test2625fired(); USE test2625');
		db.exec('INSERT INTO t (u, d, j) VALUES (10, ?, ?), (20, ?, ?)', [
			new Date(2020, 0, 2),
			{a: [1, 2]},
			new Date(2021, 0, 2),
			{a: [3]},
		]);
		const rows = db.tables.t.data.slice();
		const indexKeys = () =>
			Object.values(db.tables.t.indices).map(index =>
				Object.keys(index).map(key => [key, index[key].map(row => row.id)])
			);
		const indexBefore = indexKeys();

		let res = [];
		db.transaction(function (tx) {
			res.push(run(tx, 'INSERT INTO t (u) VALUES (30)'));
			res.push(run(tx, 'UPDATE t SET u = 11, j = ? WHERE id = 1', [{a: [9]}]));
			// a value changed in place, inside the row
			db.tables.t.data[1].j.a.push(4);
			res.push(run(tx, 'DELETE FROM t WHERE id = 2'));
			res.push(run(tx, 'SELECT id, u FROM t ORDER BY id'));
			tx.rollback();
		});
		res.push(run(db, 'SELECT id, u, YEAR(d) AS y, j FROM t ORDER BY id'));
		// the same row objects, so an index still holds the rows of the table
		res.push(db.tables.t.data.map((row, i) => row === rows[i]));
		res.push(JSON.stringify(indexKeys()) === JSON.stringify(indexBefore));
		res.push(run(db, 'INSERT INTO t (u) VALUES (10)'));
		res.push(run(db, 'INSERT INTO t (id, u) VALUES (2, 40)'));
		// IDENTITY goes on from where it was at the start, and the trigger still runs
		fired = [];
		res.push(run(db, 'INSERT INTO t (u) VALUES (30)'));
		res.push(run(db, 'SELECT COLUMN id FROM t ORDER BY id'));
		res.push(fired);
		delete alasql.fn.test2625fired;

		assert.deepStrictEqual(res, [
			1,
			1,
			1,
			[
				{id: 1, u: 11},
				{id: 3, u: 30},
			],
			[
				{id: 1, u: 10, y: 2020, j: {a: [1, 2]}},
				{id: 2, u: 20, y: 2021, j: {a: [3]}},
			],
			[true, true],
			true,
			'ERR Cannot insert record, because it already exists in unique index',
			'ERR Cannot insert record, because it already exists in primary key index',
			1,
			[1, 2, 3],
			[3],
		]);
	});

	it('C) tx.commit() keeps the rows, and a transaction ends once', function () {
		const db = new alasql.Database('test2625c');
		db.exec('CREATE TABLE t (a INT)');
		let res = [];
		db.transaction(function (tx) {
			tx.exec('INSERT INTO t VALUES (1)');
			tx.commit();
			try {
				tx.rollback();
			} catch (err) {
				res.push('ERR ' + err.message);
			}
		});
		db.transaction(function (tx) {
			tx.exec('INSERT INTO t VALUES (2)');
			tx.rollback();
			tx.exec('INSERT INTO t VALUES (3)');
			try {
				tx.rollback();
			} catch (err) {
				res.push('ERR ' + err.message);
			}
		});
		res.push(run(db, 'SELECT COLUMN a FROM t'));
		assert.deepStrictEqual(res, [
			'ERR Transaction already commited',
			'ERR Transaction already rolled back',
			[1, 3],
		]);
	});

	it('D) ROLLBACK TRANSACTION undoes the statements since BEGIN TRANSACTION', function () {
		let res = alasql(
			'CREATE TABLE s (a INT PRIMARY KEY); INSERT INTO s VALUES (1);' +
				'BEGIN TRANSACTION; INSERT INTO s VALUES (2); UPDATE s SET a = 5 WHERE a = 1;' +
				'ROLLBACK TRANSACTION; SELECT * FROM s'
		);
		res.push(run(alasql, 'INSERT INTO s VALUES (1)'));
		res.push(alasql.databases.test2625.tables.s instanceof alasql.Table);
		assert.deepStrictEqual(res, [
			1,
			1,
			1,
			1,
			1,
			1,
			[{a: 1}],
			'ERR Cannot insert record, because it already exists in primary key index',
			true,
		]);
	});

	it('E) COMMIT TRANSACTION keeps the rows, also when a ROLLBACK follows', function () {
		let res = alasql(
			'CREATE TABLE k (a INT); BEGIN TRANSACTION; INSERT INTO k VALUES (1);' +
				'COMMIT TRANSACTION; ROLLBACK TRANSACTION; SELECT * FROM k'
		);
		assert.deepStrictEqual(res, [1, 1, 1, 1, 1, [{a: 1}]]);
	});

	it('F) ROLLBACK TRANSACTION without BEGIN TRANSACTION changes nothing', function () {
		let res = alasql(
			'CREATE TABLE n (a INT); INSERT INTO n VALUES (1); ROLLBACK TRANSACTION; SELECT * FROM n'
		);
		assert.deepStrictEqual(res, [1, 1, 1, [{a: 1}]]);
	});

	it('G) A second BEGIN TRANSACTION starts a new transaction and keeps the rows so far', function () {
		let res = alasql(
			'CREATE TABLE m (a INT); BEGIN TRANSACTION; INSERT INTO m VALUES (1);' +
				'BEGIN TRANSACTION; INSERT INTO m VALUES (2); ROLLBACK TRANSACTION;' +
				'SELECT * FROM m; ROLLBACK TRANSACTION; SELECT * FROM m'
		);
		assert.deepStrictEqual(res, [1, 1, 1, 1, 1, 1, [{a: 1}], 1, [{a: 1}]]);
	});

	it('H) A rollback leaves CREATE TABLE, DROP TABLE and other databases as they are', function () {
		alasql('CREATE DATABASE test2625x; CREATE TABLE test2625x.o (a INT)');
		let res = alasql(
			'CREATE TABLE d1 (a INT); INSERT INTO d1 VALUES (1); CREATE TABLE d2 (a INT);' +
				'BEGIN TRANSACTION; CREATE TABLE made (a INT); INSERT INTO made VALUES (7);' +
				'DROP TABLE d2; INSERT INTO d1 VALUES (2); INSERT INTO test2625x.o VALUES (8);' +
				'ROLLBACK TRANSACTION;' +
				'SELECT * FROM d1; SELECT * FROM made; SELECT * FROM test2625x.o'
		);
		res.push(Object.keys(alasql.databases.test2625.tables).includes('d2'));
		assert.deepStrictEqual(res.slice(9), [1, [{a: 1}], [{a: 7}], [{a: 8}], false]);
	});

	it('I) A statement compiled before the rollback reads the rows after it', function () {
		alasql('CREATE TABLE c1 (a INT PRIMARY KEY); INSERT INTO c1 VALUES (1)');
		const count = alasql.compile('SELECT VALUE COUNT(*) FROM c1 WHERE a > 0');
		let res = [count()];
		alasql('BEGIN TRANSACTION; INSERT INTO c1 VALUES (2)');
		res.push(count());
		alasql('ROLLBACK TRANSACTION');
		res.push(count());
		assert.deepStrictEqual(res, [1, 2, 1]);
	});
});
