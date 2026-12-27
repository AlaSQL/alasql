if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 3389 - column names of a set operation after GROUP BY', function () {
	const first = [{a: 1}, {a: 1}];
	const second = [{a: 2}];
	const grouped = 'SELECT a, COUNT(*) AS n FROM ? GROUP BY a ';

	it('A) UNION ALL', function () {
		const res = alasql(grouped + 'UNION ALL SELECT a, 1 FROM ?', [first, second]);
		assert.deepStrictEqual(res, [
			{a: 1, n: 2},
			{a: 2, n: 1},
		]);
	});

	it('B) UNION ALL without GROUP BY', function () {
		const res = alasql('SELECT a, 5 AS n FROM ? UNION ALL SELECT a, 1 FROM ?', [[{a: 1}], second]);
		assert.deepStrictEqual(res, [
			{a: 1, n: 5},
			{a: 2, n: 1},
		]);
	});

	it('C) UNION', function () {
		const res = alasql(grouped + 'UNION SELECT a, 1 FROM ?', [first, second]);
		assert.deepStrictEqual(res, [
			{a: 2, n: 1},
			{a: 1, n: 2},
		]);
	});

	it('D) EXCEPT', function () {
		const res = alasql(grouped + 'EXCEPT SELECT a, 2 FROM ?', [first, [{a: 1}]]);
		assert.deepStrictEqual(res, []);
	});

	it('E) INTERSECT', function () {
		const res = alasql(grouped + 'INTERSECT SELECT a, 2 FROM ?', [first, [{a: 1}]]);
		assert.deepStrictEqual(res, [{a: 1, n: 2}]);
	});

	it('F) first SELECT without rows', function () {
		const res = alasql(grouped + 'UNION ALL SELECT a, 1 FROM ?', [[], second]);
		assert.deepStrictEqual(res, [{a: 2, n: 1}]);
	});

	it('G) aggregate and column without alias', function () {
		const res = alasql('SELECT a, COUNT(*) FROM ? GROUP BY a UNION ALL SELECT 2, 3 FROM ?', [
			first,
			second,
		]);
		assert.deepStrictEqual(res, [
			{a: 1, 'COUNT(*)': 2},
			{a: 2, 'COUNT(*)': 3},
		]);
	});

	it('H) aggregate without GROUP BY', function () {
		const res = alasql('SELECT COUNT(*) AS n FROM ? UNION ALL SELECT a FROM ?', [first, second]);
		assert.deepStrictEqual(res, [{n: 2}, {n: 2}]);
	});
});
