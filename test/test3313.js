if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3313'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - INSERT checks a CHECK with the parameters of the statement`, function () {
	const violation = /Violation of CHECK constraint/;

	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	beforeEach(function () {
		alasql('CREATE TABLE t (a INT PRIMARY KEY, b INT, CHECK (b < ?))');
	});

	afterEach(function () {
		alasql('DROP TABLE t');
	});

	it('A) INSERT VALUES', function () {
		assert.throws(() => alasql('INSERT INTO t VALUES (1, 50)', [10]), violation);
		assert.strictEqual(alasql('INSERT INTO t VALUES (1, 5)', [10]), 1);
		assert.deepStrictEqual(alasql('SELECT * FROM t'), [{a: 1, b: 5}]);
	});

	it('B) The same statement with other parameters', function () {
		const insert = alasql.compile('INSERT INTO t VALUES (1, 50)');
		assert.throws(() => insert([10]), violation);
		assert.strictEqual(insert([100]), 1);
	});

	it('C) INSERT SET', function () {
		assert.throws(() => alasql('INSERT INTO t SET a = 1, b = 50', [10]), violation);
		assert.strictEqual(alasql('INSERT INTO t SET a = 1, b = 5', [10]), 1);
	});

	it('D) INSERT SELECT', function () {
		alasql('CREATE TABLE src (a INT, b INT)');
		alasql('INSERT INTO src VALUES (1, 50)');
		assert.throws(() => alasql('INSERT INTO t SELECT * FROM src', [10]), violation);
		assert.strictEqual(alasql('INSERT INTO t SELECT * FROM src', [100]), 1);
		alasql('DROP TABLE src');
	});

	it('E) INSERT OR REPLACE, for a new row and for a row it replaces', function () {
		assert.throws(() => alasql('INSERT OR REPLACE INTO t VALUES (1, 50)', [10]), violation);
		assert.strictEqual(alasql('INSERT OR REPLACE INTO t VALUES (1, 5)', [10]), 1);
		assert.throws(() => alasql('INSERT OR REPLACE INTO t VALUES (1, 50)', [10]), violation);
		assert.strictEqual(alasql('INSERT OR REPLACE INTO t VALUES (1, 50)', [100]), 1);
		assert.deepStrictEqual(alasql('SELECT * FROM t'), [{a: 1, b: 50}]);
	});

	it('F) INSERT OR REPLACE does not read the parameters of CREATE TABLE', function () {
		alasql('CREATE TABLE p (a INT PRIMARY KEY, b INT, CHECK (b < ?))', [10]);
		alasql('INSERT INTO p VALUES (1, 5)', [100]);
		assert.strictEqual(alasql('INSERT OR REPLACE INTO p VALUES (1, 50)', [100]), 1);
		assert.deepStrictEqual(alasql('SELECT * FROM p'), [{a: 1, b: 50}]);
		alasql('DROP TABLE p');
	});

	it('G) UPDATE and a CHECK without a parameter work as before', function () {
		alasql('INSERT INTO t VALUES (1, 5)', [10]);
		assert.throws(() => alasql('UPDATE t SET b = 60', [10]), violation);
		alasql('CREATE TABLE plain (a INT, CHECK (a < 10))');
		assert.strictEqual(alasql('INSERT INTO plain VALUES (5)'), 1);
		assert.throws(() => alasql('INSERT INTO plain VALUES (50)'), violation);
		alasql('DROP TABLE plain');
	});
});
