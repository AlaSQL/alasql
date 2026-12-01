if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3197';

describe(`Test ${testId} - CASE in UPDATE, DELETE and CHECK`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	beforeEach(function () {
		alasql('DROP TABLE IF EXISTS s');
		alasql('CREATE TABLE s (a INT, b INT); INSERT INTO s VALUES (1, 0), (2, 0)');
	});

	it('A) CASE in SET of an UPDATE', function () {
		alasql('UPDATE s SET b = CASE WHEN a = 1 THEN 5 ELSE 1 END');
		assert.deepStrictEqual(alasql('SELECT * FROM s'), [
			{a: 1, b: 5},
			{a: 2, b: 1},
		]);
	});

	it('B) CASE with an operand in SET of an UPDATE', function () {
		alasql('UPDATE s SET b = CASE a WHEN 2 THEN 7 ELSE 8 END');
		assert.deepStrictEqual(alasql('SELECT * FROM s'), [
			{a: 1, b: 8},
			{a: 2, b: 7},
		]);
	});

	it('C) Nested CASE in SET of an UPDATE', function () {
		alasql('UPDATE s SET b = CASE WHEN a = 1 THEN CASE a WHEN 1 THEN 3 END ELSE 4 END');
		assert.deepStrictEqual(alasql('SELECT * FROM s'), [
			{a: 1, b: 3},
			{a: 2, b: 4},
		]);
	});

	it('D) CASE in WHERE of an UPDATE', function () {
		alasql('UPDATE s SET b = 1 WHERE CASE WHEN a = 1 THEN 5 ELSE 1 END = 5');
		assert.deepStrictEqual(alasql('SELECT * FROM s'), [
			{a: 1, b: 1},
			{a: 2, b: 0},
		]);
	});

	it('E) CASE in WHERE of a DELETE', function () {
		alasql('DELETE FROM s WHERE CASE WHEN a = 9 THEN 5 ELSE 1 END = 5');
		assert.deepStrictEqual(alasql('SELECT * FROM s'), [
			{a: 1, b: 0},
			{a: 2, b: 0},
		]);
		alasql('DELETE FROM s WHERE CASE a WHEN 2 THEN 1 ELSE 0 END = 1');
		assert.deepStrictEqual(alasql('SELECT * FROM s'), [{a: 1, b: 0}]);
	});

	it('F) CASE in a CHECK constraint', function () {
		alasql('CREATE TABLE c (a INT, b INT, CHECK (CASE WHEN a > 0 THEN b > 0 ELSE TRUE END))');
		alasql('INSERT INTO c VALUES (1, 1), (-1, -1)');
		assert.throws(function () {
			alasql('INSERT INTO c VALUES (1, -1)');
		});
		assert.deepStrictEqual(alasql('SELECT * FROM c'), [
			{a: 1, b: 1},
			{a: -1, b: -1},
		]);
	});
});
