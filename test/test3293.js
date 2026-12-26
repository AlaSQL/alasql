if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3293'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - ALTER TABLE DROP COLUMN and the rules that read the column`, function () {
	beforeEach(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
	});

	afterEach(function () {
		alasql('drop database test' + testId);
	});

	// Runs each statement and gives its result or its error
	function run(statements) {
		return statements.map(function (sql) {
			try {
				return alasql(sql);
			} catch (err) {
				return err.message;
			}
		});
	}

	it('A) The case of the issue: the column and its key stay', function () {
		const res = run([
			'CREATE TABLE t (a INT, b INT UNIQUE)',
			'INSERT INTO t VALUES (1, 1)',
			'ALTER TABLE t DROP COLUMN b',
			'INSERT INTO t VALUES (2, 1)',
			'INSERT INTO t VALUES (2, 2)',
			'SELECT * FROM t',
		]);
		assert.deepStrictEqual(res, [
			1,
			1,
			'Cannot drop column "b" because a UNIQUE key of the table "t" uses it',
			'Cannot insert record, because it already exists in unique index',
			1,
			[
				{a: 1, b: 1},
				{a: 2, b: 2},
			],
		]);
	});

	// Each refused in SQLite too
	const refused = [
		['a column PRIMARY KEY', ['CREATE TABLE t (a INT, b INT PRIMARY KEY)'], 'the PRIMARY KEY'],
		[
			'PRIMARY KEY (a, b)',
			['CREATE TABLE t (a INT, b INT, PRIMARY KEY (a, b))'],
			'the PRIMARY KEY',
		],
		['UNIQUE (a, b)', ['CREATE TABLE t (a INT, b INT, UNIQUE (a, b))'], 'a UNIQUE key'],
		['UNIQUE ("b")', ['CREATE TABLE t (a INT, b INT, UNIQUE ("b"))'], 'a UNIQUE key'],
		['UNIQUE (a + b)', ['CREATE TABLE t (a INT, b INT, UNIQUE (a + b))'], 'a UNIQUE key'],
		[
			'a prefix, UNIQUE (b(3))',
			['CREATE TABLE t (a INT, b STRING, UNIQUE (b(3)))'],
			'a UNIQUE key',
		],
		[
			'CREATE UNIQUE INDEX',
			['CREATE TABLE t (a INT, b INT)', 'CREATE UNIQUE INDEX ix ON t (b)'],
			'a UNIQUE key',
		],
		[
			'CREATE INDEX on an expression',
			['CREATE TABLE t (a INT, b INT)', 'CREATE INDEX ix ON t (a + b)'],
			'the index "ix"',
		],
		['INDEX in CREATE TABLE', ['CREATE TABLE t (a INT, b INT, INDEX ix (b))'], 'the index "ix"'],
		['a table CHECK', ['CREATE TABLE t (a INT, b INT, CHECK (b > 0))'], 'a CHECK constraint'],
		[
			'a CHECK on another column',
			['CREATE TABLE t (a INT CHECK (a > b), b INT)'],
			'a CHECK constraint',
		],
		[
			'a table FOREIGN KEY',
			[
				'CREATE TABLE p (id INT PRIMARY KEY)',
				'CREATE TABLE t (a INT, b INT, FOREIGN KEY (b) REFERENCES p (id))',
			],
			'a FOREIGN KEY',
		],
	];
	refused.forEach(function ([name, create, user], i) {
		it(`B${i + 1}) Refuses a column in ${name}, and changes nothing`, function () {
			const res = run([...create, 'ALTER TABLE t DROP COLUMN b', 'SHOW COLUMNS FROM t']);
			assert.deepStrictEqual(
				[res[create.length], res[create.length + 1].map(col => col.columnid)],
				[`Cannot drop column "b" because ${user} of the table "t" uses it`, ['a', 'b']]
			);
		});
	});

	it('C) Drops a column that no rule reads, and keeps the rules of the others', function () {
		const res = run([
			'CREATE TABLE t (a INT UNIQUE CHECK (a > 0), b INT)',
			'INSERT INTO t VALUES (1, 1)',
			'ALTER TABLE t DROP COLUMN b',
			'INSERT INTO t VALUES (1)',
			'INSERT INTO t VALUES (0)',
			'INSERT INTO t VALUES (2)',
			'SELECT * FROM t',
		]);
		assert.deepStrictEqual(res, [
			1,
			1,
			1,
			'Cannot insert record, because it already exists in unique index',
			'Violation of CHECK constraint ',
			1,
			[{a: 1}, {a: 2}],
		]);
	});

	it('D) The CHECK and REFERENCES on the column itself go with it, as in SQLite', function () {
		const res = run([
			'CREATE TABLE p (id INT PRIMARY KEY)',
			'INSERT INTO p VALUES (1)',
			'CREATE TABLE t (a INT CHECK (a > 0), b INT NOT NULL CHECK (b > a) REFERENCES p (id), c INT REFERENCES p (id))',
			'ALTER TABLE t DROP COLUMN b',
			'INSERT INTO t VALUES (5, 1)',
			'INSERT INTO t VALUES (0, 1)',
			'INSERT INTO t VALUES (5, 9)',
			'SELECT * FROM t',
		]);
		assert.deepStrictEqual(res, [
			1,
			1,
			1,
			0,
			1,
			'Violation of CHECK constraint ',
			'Foreign key "9" not found in table "p"',
			[{a: 5, c: 1}],
		]);
	});

	it('E) DEFAULT, ON UPDATE and IDENTITY do not write the dropped column into new rows', function () {
		const res = run([
			'CREATE TABLE t (a INT, d INT DEFAULT 2, i INT IDENTITY, u INT ON UPDATE 7, k INT DEFAULT 3)',
			'ALTER TABLE t DROP COLUMN d',
			'ALTER TABLE t DROP COLUMN i',
			'ALTER TABLE t DROP COLUMN u',
			'INSERT INTO t (a) VALUES (1)',
			'UPDATE t SET a = 2',
		]);
		assert.deepStrictEqual(res, [1, 0, 0, 0, 1, 1]);
		// SELECT * reads the columns of the table, so look at the stored rows
		assert.deepStrictEqual(alasql.tables.t.data, [{a: 2, k: 3}]);
	});
});
