if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 3384 - string functions of NULL give no value', function () {
	for (const sql of [
		'SELECT TRIM(b) AS r FROM ?',
		'SELECT LTRIM(b) AS r FROM ?',
		'SELECT RTRIM(b) AS r FROM ?',
		'SELECT SUBSTRING(b, 1, 2) AS r FROM ?',
		'SELECT SUBSTRING(b, 1) AS r FROM ?',
		'SELECT INSTR(b, "x") AS r FROM ?',
	]) {
		it(sql + ' with a null value', function () {
			assert.deepStrictEqual(alasql(sql, [[{b: null}]]), [{r: undefined}]);
		});

		it(sql + ' with a missing value', function () {
			assert.deepStrictEqual(alasql(sql, [[{}]]), [{r: undefined}]);
		});
	}

	it('keeps the result for a present value', function () {
		assert.deepStrictEqual(
			alasql(
				'SELECT TRIM(b) AS t, LTRIM(b) AS l, RTRIM(b) AS r,' +
					' SUBSTRING(b, 2, 2) AS s, INSTR(b, "x") AS i FROM ?',
				[[{b: ' axb '}]]
			),
			[{t: 'axb', l: 'axb ', r: ' axb', s: 'ax', i: 3}]
		);
	});

	it('INSTR finds the position in a present value', function () {
		assert.deepStrictEqual(alasql("SELECT INSTR('abc', 'b') AS r"), [{r: 2}]);
	});

	it('gives no value for LEN, LENGTH, LOWER and UPPER of NULL too', function () {
		assert.deepStrictEqual(
			alasql('SELECT LEN(b) AS a, LENGTH(b) AS b, LOWER(b) AS c, UPPER(b) AS d FROM ?', [
				[{b: null}],
			]),
			[{a: undefined, b: undefined, c: undefined, d: undefined}]
		);
	});

	it('gives no value only for the null rows', function () {
		assert.deepStrictEqual(alasql('SELECT TRIM(b) AS r FROM ?', [[{b: ' a '}, {b: null}]]), [
			{r: 'a'},
			{r: undefined},
		]);
	});
});
