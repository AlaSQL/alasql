if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '893'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - VAR, VARP, STDEV and STDEVP keep the digits of large or equal values`, function () {
	const sql = 'SELECT VAR(x) AS v, STDEV(x) AS s, VARP(x) AS vp, STDEVP(x) AS sp FROM ?';

	it('A) Equal values', function () {
		const res = alasql(sql, [[{x: 7.4}, {x: 7.4}, {x: 7.4}]]);
		assert.deepStrictEqual(res, [{v: 0, s: 0, vp: 0, sp: 0}]);
	});

	it('B) Timestamps one second apart', function () {
		const t = Date.UTC(2026, 11, 25);
		const res = alasql(sql, [[{x: t}, {x: t + 1000}, {x: t + 2000}]]);
		assert.deepStrictEqual(res, [{v: 1e6, s: 1000, vp: 2e6 / 3, sp: Math.sqrt(2e6 / 3)}]);
	});

	it('C) NumAcc4 of the NIST Statistical Reference Datasets: the certified value is 0.1', function () {
		const data = [{x: 10000000.2}];
		for (let i = 0; i < 500; i++) data.push({x: 10000000.1}, {x: 10000000.3});
		const res = alasql(sql, [data]);
		assert.ok(Math.abs(res[0].s - 0.1) < 1e-8, String(res[0].s));
	});

	it('D) BigInt values, one and several in a group', function () {
		const data = [
			{g: 1, x: 5n},
			{g: 2, x: 1n},
			{g: 2, x: 3n},
		];
		const res = alasql(sql.replace('SELECT', 'SELECT g,') + ' GROUP BY g', [data]);
		assert.deepStrictEqual(res, [
			{g: 1, v: 0, s: 0, vp: 0, sp: 0},
			{g: 2, v: 2, s: Math.SQRT2, vp: 1, sp: 1},
		]);
	});

	it('E) VARP and STDEVP of a single value that is not a finite number', function () {
		for (const row of [{}, {x: 'a'}, {x: Infinity}]) {
			const res = alasql('SELECT VARP(x) AS vp, STDEVP(x) AS sp FROM ?', [[row]]);
			assert.deepStrictEqual(res, [{vp: undefined, sp: undefined}]);
		}
	});
});
