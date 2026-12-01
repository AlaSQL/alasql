if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3203'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - subquery in an argument of a table function in FROM`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
		alasql('CREATE TABLE u (x INT)');
		alasql('INSERT INTO u VALUES (1), (2)');
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	it('A scalar subquery in an argument of RANGE', function () {
		assert.deepEqual(alasql('SELECT COLUMN _ FROM RANGE(1, (SELECT MAX(x) FROM u))'), [1, 2]);
	});

	it('IN with a subquery in an argument of RANGE', function () {
		assert.deepEqual(alasql('SELECT COLUMN _ FROM RANGE(1, 2 + (3 IN (SELECT x FROM u)))'), [1, 2]);
	});

	it('EXISTS in an argument of RANGE', function () {
		assert.deepEqual(
			alasql('SELECT COLUMN _ FROM RANGE(1, 2 + (EXISTS (SELECT x FROM u)))'),
			[1, 2, 3]
		);
	});

	it('A subquery in the first argument of RANGE', function () {
		assert.deepEqual(alasql('SELECT COLUMN _ FROM RANGE((SELECT MIN(x) FROM u) + 1, 3)'), [2, 3]);
	});

	it('A subquery in an argument of RANGE in a subquery', function () {
		assert.deepEqual(
			alasql('SELECT COLUMN y FROM (SELECT _ AS y FROM RANGE(1, (SELECT MAX(x) FROM u)))'),
			[1, 2]
		);
	});

	it('A subquery in an argument with a parameter', function () {
		assert.deepEqual(alasql('SELECT COLUMN _ FROM RANGE(?, (SELECT MAX(x) FROM u))', [2]), [2]);
	});
});
