if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

var test = '3294'; // Use the ID of the issue being fixed by this PR

describe('Test ' + test + ' - DROP INDEX removes a UNIQUE index', function () {
	before(function () {
		alasql('create database test' + test);
		alasql('use test' + test);
	});

	after(function () {
		alasql('drop database test' + test);
	});

	it('A) DROP INDEX removes a UNIQUE index', function () {
		alasql('CREATE TABLE t (a INT)');
		alasql('CREATE UNIQUE INDEX ix ON t (a)');
		alasql('INSERT INTO t VALUES (1)');
		assert.deepStrictEqual(alasql('DROP INDEX ix'), 1);
		assert.deepStrictEqual(alasql('INSERT INTO t VALUES (1)'), 1);
		assert.deepStrictEqual(alasql('SELECT * FROM t'), [{a: 1}, {a: 1}]);
	});

	it('B) names and key data are removed, and a unique index on another column still works', function () {
		alasql('CREATE TABLE t2 (a INT, b INT)');
		alasql('INSERT INTO t2 VALUES (1, 1), (2, 2)');
		alasql('CREATE UNIQUE INDEX ix_a ON t2 (a)');
		alasql('CREATE UNIQUE INDEX ix_b ON t2 (b)');
		assert.deepStrictEqual(alasql.databases['test' + test].indices.ix_a, 't2');

		assert.deepStrictEqual(alasql('DROP INDEX ix_a'), 1);

		// index name is gone
		assert.deepStrictEqual(alasql.databases['test' + test].indices.ix_a, undefined);
		// uk for a is gone, uk for b remains
		var uk = alasql.tables.t2.uk;
		assert.deepStrictEqual(uk.length, 1);
		assert.deepStrictEqual(uk[0].onrightfns, "r['b']");

		// a is no longer enforced
		assert.deepStrictEqual(alasql('INSERT INTO t2 VALUES (1, 3)'), 1);
		// b is still enforced
		assert.throws(function () {
			alasql('INSERT INTO t2 VALUES (9, 1)');
		}, /Cannot insert record, because it already exists in unique index/);

		// update/delete still work
		assert.deepStrictEqual(alasql('UPDATE t2 SET b = 4 WHERE a = 1 AND b = 3'), 1);
		assert.deepStrictEqual(alasql('DELETE FROM t2 WHERE a = 1 AND b = 1'), 1);
		assert.deepStrictEqual(alasql('SELECT * FROM t2 ORDER BY a, b'), [
			{a: 1, b: 4},
			{a: 2, b: 2},
		]);
	});

	it('C) another key on the same column is still enforced', function () {
		alasql('CREATE TABLE t3 (a INT PRIMARY KEY, b INT)');
		alasql('CREATE UNIQUE INDEX ix3_a ON t3 (a)');
		alasql('CREATE UNIQUE INDEX ix3_b1 ON t3 (b)');
		alasql('CREATE UNIQUE INDEX ix3_b2 ON t3 (b)');
		alasql('INSERT INTO t3 VALUES (1, 1)');
		alasql('DROP INDEX ix3_a');
		alasql('DROP INDEX ix3_b1');
		assert.throws(() => alasql('INSERT INTO t3 VALUES (1, 2)'), /primary key/);
		assert.throws(() => alasql('INSERT INTO t3 VALUES (2, 1)'), /unique index/);
		alasql('DROP INDEX ix3_b2');
		assert.deepStrictEqual(alasql('INSERT INTO t3 VALUES (2, 1)'), 1);
	});

	it('D) DROP INDEX removes an index that is not UNIQUE', function () {
		alasql('CREATE TABLE t4 (a INT)');
		alasql('CREATE INDEX ix4 ON t4 (a)');
		assert.deepStrictEqual(alasql('DROP INDEX ix4'), 1);
		assert.deepStrictEqual(alasql('DROP INDEX IF EXISTS ix4'), 0);
		assert.deepStrictEqual(alasql.tables.t4.inddefs, {});
	});
});
