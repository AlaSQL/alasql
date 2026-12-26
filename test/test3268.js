if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3268';

describe(`Test ${testId} - stage 3 of aggregates runs once per group with multiple grouping sets`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
		alasql('CREATE TABLE t (id INT, a INT, b INT)');
		alasql('INSERT INTO t VALUES (1,1,5),(2,1,6),(3,2,7)');
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	it('A) MEDIAN with GROUP BY a', function () {
		assert.deepStrictEqual(alasql('SELECT a, MEDIAN(b) AS m FROM t GROUP BY a'), [
			{a: 1, m: 5.5},
			{a: 2, m: 7},
		]);
	});

	it('B) MEDIAN with GROUP BY ROLLUP(a)', function () {
		assert.deepStrictEqual(alasql('SELECT a, MEDIAN(b) AS m FROM t GROUP BY ROLLUP(a)'), [
			{a: null, m: 6},
			{a: 1, m: 5.5},
			{a: 2, m: 7},
		]);
	});

	it('C) MEDIAN with GROUP BY GROUPING SETS(a, id)', function () {
		assert.deepStrictEqual(
			alasql('SELECT a, id, MEDIAN(b) AS m FROM t GROUP BY GROUPING SETS(a, id)'),
			[
				{a: 1, id: null, m: 5.5},
				{a: null, id: 1, m: 5},
				{a: null, id: 2, m: 6},
				{a: 2, id: null, m: 7},
				{a: null, id: 3, m: 7},
			]
		);
	});

	it('D) Custom aggregate with GROUP BY ROLLUP(a) and CUBE(a, id)', function () {
		let stage3Calls = 0;
		alasql.aggr.MYSUM3268 = function (v, s, stage) {
			if (stage === 1) return v;
			if (stage === 2) return s + v;
			stage3Calls++;
			return s * 10;
		};
		try {
			assert.deepStrictEqual(alasql('SELECT a, MYSUM3268(b) AS m FROM t GROUP BY ROLLUP(a)'), [
				{a: null, m: 180},
				{a: 1, m: 110},
				{a: 2, m: 70},
			]);
			assert.strictEqual(stage3Calls, 3);

			stage3Calls = 0;
			const cubeRes = alasql(
				'SELECT a, id, MYSUM3268(b) AS m FROM t GROUP BY CUBE(a, id) ORDER BY a, id'
			);
			assert.deepStrictEqual(cubeRes, [
				{a: null, id: null, m: 180},
				{a: null, id: 1, m: 50},
				{a: null, id: 2, m: 60},
				{a: null, id: 3, m: 70},
				{a: 1, id: null, m: 110},
				{a: 1, id: 1, m: 50},
				{a: 1, id: 2, m: 60},
				{a: 2, id: null, m: 70},
				{a: 2, id: 3, m: 70},
			]);
			assert.strictEqual(stage3Calls, 9);
		} finally {
			delete alasql.aggr.MYSUM3268;
		}
	});

	it('E) Multi-argument custom aggregate with GROUP BY ROLLUP(a)', function () {
		alasql.aggr.MYPAIR3268 = function (x, y, s, stage) {
			if (stage === 1) return x + y;
			if (stage === 2) return s + x + y;
			return s * 10;
		};
		try {
			assert.deepStrictEqual(alasql('SELECT a, MYPAIR3268(a, b) AS m FROM t GROUP BY ROLLUP(a)'), [
				{a: null, m: 220},
				{a: 1, m: 130},
				{a: 2, m: 90},
			]);
		} finally {
			delete alasql.aggr.MYPAIR3268;
		}
	});
});
