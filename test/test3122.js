if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3122';

describe(`Test ${testId} - SELECT * includes the columns of an APPLY source`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
		alasql('CREATE TABLE t0 (k INT, x INT)');
		alasql('CREATE TABLE t1 (k INT, v INT)');
		alasql('INSERT INTO t0 VALUES (1, 5)');
		alasql('INSERT INTO t1 VALUES (1, 9)');
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	it('A) CROSS APPLY columns are included', function () {
		let res = alasql('SELECT * FROM t0 CROSS APPLY (SELECT v FROM t1 WHERE t1.k = t0.k) z');
		assert.deepStrictEqual(res, [{k: 1, x: 5, v: 9}]);
	});

	it('B) OUTER APPLY columns are included', function () {
		let res = alasql('SELECT * FROM t0 OUTER APPLY (SELECT v FROM t1 WHERE t1.k = t0.k) z');
		assert.deepStrictEqual(res, [{k: 1, x: 5, v: 9}]);
	});

	it('C) OUTER APPLY keeps the column of an unmatched row, with no value', function () {
		alasql('INSERT INTO t0 VALUES (2, 7)');
		let star = alasql('SELECT * FROM t0 OUTER APPLY (SELECT v FROM t1 WHERE t1.k = t0.k) z');
		let zColumn = alasql('SELECT z.v FROM t0 OUTER APPLY (SELECT v FROM t1 WHERE t1.k = t0.k) z');
		assert.strictEqual(star.length, 2);
		assert.deepStrictEqual(star[0], {k: 1, x: 5, v: 9});
		assert.strictEqual(star[1].k, 2);
		assert.strictEqual(star[1].x, 7);
		// the column is a key of the row, and its value is empty (null or undefined)
		assert.ok('v' in star[1]);
		assert.ok(star[1].v == null);
		// SELECT * reports the same v values as SELECT z.v
		assert.deepStrictEqual(
			star.map(row => row.v),
			zColumn.map(row => row.v)
		);
	});

	it('D) z.* and t0.*, z.* are unchanged', function () {
		let zStar = alasql('SELECT z.* FROM t0 OUTER APPLY (SELECT v FROM t1 WHERE t1.k = t0.k) z');
		let t0zStar = alasql(
			'SELECT t0.*, z.* FROM t0 OUTER APPLY (SELECT v FROM t1 WHERE t1.k = t0.k) z'
		);
		assert.deepStrictEqual(zStar, [{v: 9}, {v: undefined}]);
		assert.deepStrictEqual(t0zStar, [
			{k: 1, x: 5, v: 9},
			{k: 2, x: 7, v: undefined},
		]);
	});

	it('E) A JOIN after the APPLY wins a column name they share, as in FROM order', function () {
		alasql('CREATE TABLE t2 (k INT, v INT)');
		alasql('INSERT INTO t2 VALUES (1, 4)');
		let res = alasql(
			'SELECT * FROM t0 CROSS APPLY (SELECT v FROM t1 WHERE t1.k = t0.k) z JOIN t2 ON t2.k = t0.k'
		);
		assert.deepStrictEqual(res, [{k: 1, x: 5, v: 4}]);
	});
});
