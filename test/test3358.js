if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 3358 - NATURAL JOIN with non-table sources', function () {
	it('throws a clear error instead of TypeError for parameter source', function () {
		alasql('CREATE DATABASE test3358');
		alasql('USE test3358');
		alasql('CREATE TABLE t (a INT, b STRING)');

		assert.throws(
			() => alasql('SELECT * FROM t l NATURAL JOIN ? r', [[{a: 1}]]),
			/NATURAL JOIN works for tables with predefined columns only/
		);
	});

	it('joins a subquery with known columns', function () {
		alasql("INSERT INTO t VALUES (1, 'x'), (2, 'y')");
		alasql('CREATE TABLE u (a INT, c INT)');
		alasql('INSERT INTO u VALUES (2, 20), (3, 30)');
		assert.deepStrictEqual(alasql('SELECT * FROM t l NATURAL JOIN (SELECT a, c FROM u) r'), [
			{a: 2, b: 'y', c: 20},
		]);
		assert.deepStrictEqual(alasql('SELECT * FROM (SELECT a, c FROM u) l NATURAL JOIN t r'), [
			{a: 2, b: 'y', c: 20},
		]);
	});

	it('throws a clear error for a subquery with unknown columns', function () {
		assert.throws(
			() => alasql('SELECT * FROM t l NATURAL JOIN (SELECT * FROM ?) r', [[{a: 1}]]),
			/NATURAL JOIN works for tables with predefined columns only/
		);
		assert.throws(
			() => alasql('SELECT * FROM (SELECT * FROM ?) l NATURAL JOIN t r', [[{a: 1}]]),
			/NATURAL JOIN works for tables with predefined columns only/
		);
	});

	it('throws a clear error instead of TypeError when left source is not a table', function () {
		assert.throws(
			() => alasql('SELECT * FROM ? l NATURAL JOIN t r', [[{a: 1}]]),
			/NATURAL JOIN works for tables with predefined columns only/
		);

		alasql('DROP DATABASE test3358');
	});
});
