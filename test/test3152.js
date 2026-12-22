if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 3152 - grouping sets written in parentheses', function () {
	var data = [
		{a: 2, b: 3},
		{a: 2, b: 4},
	];

	function sorted(res) {
		return res
			.map(function (r) {
				return JSON.stringify([r.a, r.b, r.c]);
			})
			.sort();
	}

	it('A) GROUPING SETS((a), (b)) gives NULL for the column outside the set', function () {
		var res = alasql('SELECT a, b, COUNT(*) AS c FROM ? GROUP BY GROUPING SETS((a), (b))', [data]);
		assert.deepStrictEqual(res, [
			{a: 2, b: null, c: 2},
			{a: null, b: 3, c: 1},
			{a: null, b: 4, c: 1},
		]);
	});

	it('B) ROLLUP((a), b) is ROLLUP(a, b)', function () {
		var res = alasql('SELECT a, b, COUNT(*) AS c FROM ? GROUP BY ROLLUP((a), b)', [data]);
		assert.deepStrictEqual(
			sorted(res),
			sorted([
				{a: null, b: null, c: 2},
				{a: 2, b: null, c: 2},
				{a: 2, b: 3, c: 1},
				{a: 2, b: 4, c: 1},
			])
		);
	});

	it('C) CUBE((a), (b)) is CUBE(a, b)', function () {
		var res = alasql('SELECT a, b, COUNT(*) AS c FROM ? GROUP BY CUBE((a), (b))', [data]);
		assert.deepStrictEqual(
			sorted(res),
			sorted([
				{a: null, b: null, c: 2},
				{a: 2, b: null, c: 2},
				{a: null, b: 3, c: 1},
				{a: null, b: 4, c: 1},
				{a: 2, b: 3, c: 1},
				{a: 2, b: 4, c: 1},
			])
		);
	});

	it('D) More than one pair of parentheses', function () {
		var res = alasql('SELECT a, b, COUNT(*) AS c FROM ? GROUP BY GROUPING SETS(((a)), b)', [data]);
		assert.deepStrictEqual(res, [
			{a: 2, b: null, c: 2},
			{a: null, b: 3, c: 1},
			{a: null, b: 4, c: 1},
		]);
	});

	it('E) Plain GROUP BY with parentheses keeps same-named columns apart', function () {
		var t1 = [
			{id: 1, a: 10},
			{id: 2, a: 20},
			{id: 3, a: 10},
		];
		var t2 = [
			{id: 1, a: 100},
			{id: 2, a: 100},
			{id: 3, a: 200},
		];
		var sql =
			'SELECT t1.a, t2.a AS a2, COUNT(*) AS n FROM ? t1 JOIN ? t2 ON t1.id = t2.id GROUP BY ';
		assert.deepStrictEqual(
			alasql(sql + '(t1.a), (t2.a)', [t1, t2]),
			alasql(sql + 't1.a, t2.a', [t1, t2])
		);
	});
});
