if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 3271 - aggregate the result of a function call', function () {
	it('uses a replacement for NULL and the absolute value of negative numbers', function () {
		const rows = [
			{n: 1, b: -5},
			{n: null, b: -6},
			{n: 2, b: 0},
		];
		assert.deepStrictEqual(
			alasql(
				'SELECT SUM(COALESCE(n, 7)) AS s, TOTAL(ABS(b)) AS t, MIN(COALESCE(n, 0)) AS lo, MAX(COALESCE(n, 7)) AS hi FROM ?',
				[rows]
			),
			[{s: 10, t: 11, lo: 0, hi: 7}]
		);
	});

	it('skips a missing first field as a projection of ABS does', function () {
		const rows = [{}, {a: 2}, {a: 0}];
		assert.deepStrictEqual(
			alasql(
				'SELECT SUM(ABS(a)) AS s, TOTAL(ABS(a)) AS t, MIN(ABS(a)) AS lo, MAX(ABS(a)) AS hi FROM ?',
				[rows]
			),
			[{s: 2, t: 2, lo: 0, hi: 2}]
		);
	});

	it('matches a projection before grouping in either row order', function () {
		const rows = [
			{k: 1, a: 5.25},
			{k: 1, a: null},
			{k: 2, a: -5.25},
			{k: 2, a: null},
		];
		for (const data of [rows, rows.slice().reverse()]) {
			const projected = alasql('SELECT k, CEIL(a) AS v FROM ?', [data]);
			assert.deepStrictEqual(
				alasql('SELECT k, MIN(CEIL(a)) AS lo, MAX(CEIL(a)) AS hi FROM ? GROUP BY k ORDER BY k', [
					data,
				]),
				alasql('SELECT k, MIN(v) AS lo, MAX(v) AS hi FROM ? GROUP BY k ORDER BY k', [projected])
			);
		}
	});

	it('skips a NULL result even when the argument is a number', function () {
		alasql.fn.SKIP3271 = v => (v === 2 ? null : v);
		try {
			assert.deepStrictEqual(
				alasql(
					'SELECT SUM(SKIP3271(n)) AS s, TOTAL(SKIP3271(n)) AS t, MIN(SKIP3271(n)) AS lo, MAX(SKIP3271(n)) AS hi FROM ?',
					[[{n: 4}, {n: 2}]]
				),
				[{s: 4, t: 4, lo: 4, hi: 4}]
			);
		} finally {
			delete alasql.fn.SKIP3271;
		}
	});

	it('reads the result of a call without arguments once per row', function () {
		let calls = 0;
		alasql.fn.NEXT3271 = () => ++calls;
		try {
			assert.deepStrictEqual(alasql('SELECT SUM(NEXT3271()) AS s FROM ?', [[{}, {}]]), [{s: 3}]);
			assert.deepStrictEqual(calls, 2);
		} finally {
			delete alasql.fn.NEXT3271;
		}
	});

	it('adds bigint results in each group', function () {
		const rows = [
			{k: 1, n: 1n},
			{k: 2, n: 4n},
			{k: 1, n: 2n},
		];
		assert.deepStrictEqual(
			alasql('SELECT k, SUM(COALESCE(n, 0)) AS s FROM ? GROUP BY k ORDER BY k', [rows]),
			[
				{k: 1, s: 3n},
				{k: 2, s: 4n},
			]
		);
	});
});
