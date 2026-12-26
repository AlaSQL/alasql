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

	it('throws a clear error instead of TypeError for subquery source', function () {
		assert.throws(
			() => alasql('SELECT * FROM t l NATURAL JOIN (SELECT a, b FROM t) r'),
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
