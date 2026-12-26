if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3284'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - INSERT OR REPLACE and REPLACE with a column list`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	beforeEach(function () {
		alasql('DROP TABLE IF EXISTS t');
		alasql('CREATE TABLE t (id INT PRIMARY KEY, u INT, v STRING)');
		alasql("INSERT INTO t VALUES (1, 1, 'a'), (2, 2, 'b')");
	});

	it('A) INSERT OR REPLACE with a column list sets the listed columns of the row with the same key', function () {
		alasql('INSERT OR REPLACE INTO t (id, u) VALUES (1, 3)');
		assert.deepStrictEqual(alasql('SELECT * FROM t ORDER BY id'), [
			{id: 1, u: 3, v: 'a'},
			{id: 2, u: 2, v: 'b'},
		]);
	});

	it('B) REPLACE with a column list sets the listed columns of the row with the same key', function () {
		alasql('REPLACE INTO t (id, u) VALUES (2, 9)');
		assert.deepStrictEqual(alasql('SELECT * FROM t ORDER BY id'), [
			{id: 1, u: 1, v: 'a'},
			{id: 2, u: 9, v: 'b'},
		]);
	});

	it('C) Several rows, new and existing keys', function () {
		alasql("INSERT OR REPLACE INTO t (id, v) VALUES (1, 'x'), (3, 'y')");
		alasql("REPLACE INTO t (v, id) VALUES ('z', 2)");
		assert.deepStrictEqual(alasql('SELECT id, v FROM t ORDER BY id'), [
			{id: 1, v: 'x'},
			{id: 2, v: 'z'},
			{id: 3, v: 'y'},
		]);
	});

	it('D) The VALUES keyword is optional, as for INSERT', function () {
		alasql('INSERT OR REPLACE INTO t (id, u) (1, 5)');
		alasql('REPLACE INTO t (id, u) (2, 6)');
		assert.deepStrictEqual(alasql('SELECT id, u FROM t ORDER BY id'), [
			{id: 1, u: 5},
			{id: 2, u: 6},
		]);
	});

	it('E) Returns the number of rows written', function () {
		assert.strictEqual(alasql('INSERT OR REPLACE INTO t (id, u) VALUES (1, 3), (4, 4)'), 2);
		assert.strictEqual(alasql('REPLACE INTO t (id, u) VALUES (2, 9)'), 1);
	});

	it('F) A table name qualified with the database works too', function () {
		alasql('INSERT OR REPLACE INTO test' + testId + '.t (id, u) VALUES (1, 7)');
		alasql('REPLACE INTO test' + testId + '.t (id, u) VALUES (2, 8)');
		assert.deepStrictEqual(alasql('SELECT id, u FROM t ORDER BY id'), [
			{id: 1, u: 7},
			{id: 2, u: 8},
		]);
	});
});
