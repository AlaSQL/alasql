if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3178'; // A correlation in the HAVING of a subquery

describe(`Test ${testId} - HAVING reads the row of the SELECT around it`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
		alasql('CREATE TABLE t (k INT, g INT); INSERT INTO t VALUES (1, 1), (2, 1), (3, 2)');
		alasql('CREATE TABLE p (k INT); INSERT INTO p VALUES (1), (2), (3)');
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	it('A) EXISTS', function () {
		let res = alasql(
			'SELECT p.k FROM p WHERE EXISTS (SELECT t.g FROM t GROUP BY t.g HAVING t.g = p.k)'
		);
		assert.deepStrictEqual(res, [{k: 1}, {k: 2}]);
	});

	it('B) IN', function () {
		let res = alasql(
			'SELECT p.k FROM p WHERE p.k IN (SELECT t.g FROM t GROUP BY t.g HAVING t.g = p.k)'
		);
		assert.deepStrictEqual(res, [{k: 1}, {k: 2}]);
	});

	it('C) Scalar subquery that compares an aggregate with the outer column', function () {
		let res = alasql(
			'SELECT p.k, (SELECT t.g FROM t GROUP BY t.g HAVING COUNT(*) = p.k) AS g FROM p'
		);
		assert.deepStrictEqual(res, [
			{k: 1, g: 2},
			{k: 2, g: 1},
			{k: 3, g: undefined},
		]);
	});

	it('D) A table name in HAVING still reads a source that has an alias', function () {
		let res = alasql('SELECT x.g FROM t AS x GROUP BY x.g HAVING t.g = 2');
		assert.deepStrictEqual(res, [{g: 2}]);
	});

	it('E) An IN over a subquery with HAVING that reads no outer row runs it once', function () {
		alasql('CREATE TABLE u (k INT, n INT); INSERT INTO u VALUES (1, 5), (2, 5), (3, 5)');
		let calls = 0;
		alasql.fn.counted3178 = function (value) {
			calls++;
			return value;
		};
		const run = function (sql) {
			calls = 0;
			return [alasql(sql), calls];
		};
		[
			'SELECT t.g FROM t JOIN u ON u.k = t.k GROUP BY t.g HAVING SUM(counted3178(u.n)) > 5',
			'SELECT t.g FROM t GROUP BY t.g HAVING SUM(counted3178(t.k)) > 0 AND t.g IN (SELECT u.k FROM u)',
		].forEach(function (subquery) {
			const once = run(subquery)[1];
			const outer = run('SELECT p.k FROM p WHERE p.k IN (' + subquery + ')');
			assert(once > 0);
			assert.deepStrictEqual(outer[1], once, subquery);
		});
		delete alasql.fn.counted3178;
	});
});
