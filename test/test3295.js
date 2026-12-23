if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

var test = '3295'; // Use the ID of the issue being fixed by this PR

describe('Test ' + test + ' - A failed CREATE UNIQUE INDEX keeps its key', function () {
	before(function () {
		alasql('create database test' + test);
		alasql('use test' + test);
	});

	after(function () {
		alasql('drop database test' + test);
	});

	it('A) A failed CREATE UNIQUE INDEX leaves the table as it was', function () {
		alasql('CREATE TABLE t (a INT)');
		alasql('INSERT INTO t VALUES (1), (2), (2), (3)');
		assert.throws(function () {
			alasql('CREATE UNIQUE INDEX ix ON t (a)');
		}, /Cannot create unique index with duplicate values/);
		assert.deepStrictEqual(alasql('INSERT INTO t VALUES (1)'), 1);
		assert.deepStrictEqual(alasql('INSERT INTO t VALUES (3)'), 1);
		assert.deepStrictEqual(alasql('SELECT * FROM t ORDER BY a'), [
			{a: 1},
			{a: 1},
			{a: 2},
			{a: 2},
			{a: 3},
			{a: 3},
		]);
	});

	it('B) names and key data are not left behind, and later indexes still work', function () {
		alasql('CREATE TABLE t2 (a INT, b INT)');
		alasql('INSERT INTO t2 VALUES (1, 10), (2, 10), (3, 30)');

		assert.throws(function () {
			alasql('CREATE UNIQUE INDEX ix_b ON t2 (b)');
		}, /Cannot create unique index with duplicate values/);

		// index name is not registered
		assert.deepStrictEqual(alasql.databases['test' + test].indices.ix_b, undefined);
		// no uk was left behind
		var uk = alasql.tables.t2.uk || [];
		assert.deepStrictEqual(uk.length, 0);

		// a good unique index on another column still works
		assert.deepStrictEqual(alasql('CREATE UNIQUE INDEX ix_a ON t2 (a)'), 1);
		assert.throws(function () {
			alasql('INSERT INTO t2 VALUES (1, 99)');
		}, /Cannot insert record, because it already exists in unique index/);

		// b is still not constrained
		assert.deepStrictEqual(alasql('INSERT INTO t2 VALUES (4, 10)'), 1);
		assert.deepStrictEqual(alasql('UPDATE t2 SET b = 10 WHERE a = 3'), 1);
		assert.deepStrictEqual(alasql('DELETE FROM t2 WHERE a = 2'), 1);
		assert.deepStrictEqual(alasql('SELECT * FROM t2 ORDER BY a, b'), [
			{a: 1, b: 10},
			{a: 3, b: 10},
			{a: 4, b: 10},
		]);
	});
});
