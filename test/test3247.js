if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 3247 - multi-column and empty grouping sets', function () {
	const data = [
		{a: 1, b: 1},
		{a: 1, b: 2},
	];

	it('A) Groups by both columns together and by a alone', function () {
		const res = alasql('SELECT a, b, COUNT(*) AS n FROM ? GROUP BY GROUPING SETS((a, b), a)', [
			data,
		]);
		assert.deepStrictEqual(
			res.sort((x, y) => x.n - y.n),
			[
				{a: 1, b: 1, n: 1},
				{a: 1, b: 2, n: 1},
				{a: 1, b: null, n: 2},
			]
		);
	});

	it('B) Includes a grand total for the empty set', function () {
		const res = alasql('SELECT a, COUNT(*) AS n FROM ? GROUP BY GROUPING SETS(a, ())', [data]);
		assert.deepStrictEqual(res, [
			{a: 1, n: 2},
			{a: null, n: 2},
		]);
	});

	it('C) Combines an empty set with a three-column set', function () {
		const sql = 'SELECT c, COUNT(*) AS n FROM ? GROUP BY GROUPING SETS((), (a, b, (c)))';
		assert.ok(alasql.parse(sql).toString().includes('GROUPING SETS((),(a,b,(c)))'));
		const res = alasql(sql, [
			[
				{a: 1, b: 1, c: 1},
				{a: 1, b: 1, c: 2},
			],
		]);
		assert.deepStrictEqual(res, [
			{c: null, n: 2},
			{c: 1, n: 1},
			{c: 2, n: 1},
		]);
	});
});
