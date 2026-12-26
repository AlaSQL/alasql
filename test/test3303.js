if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 3303 - CAST and CONVERT of values beyond 32 bits', function () {
	it('A) CAST to BIGINT and BIGSERIAL keeps large values', function () {
		var res = alasql(
			'SELECT CAST(3000000000 AS BIGINT) AS a, CAST("-3000000000.7" AS BIGINT) AS b, \
			CONVERT(BIGSERIAL, "4294967296") AS c'
		);
		assert.deepStrictEqual(res, [{a: 3000000000, b: -3000000000, c: 4294967296}]);
	});

	it('B) CAST to MONEY keeps large values', function () {
		var res = alasql('SELECT CAST(3000000000.5 AS MONEY) AS a, CAST(-3000000000.5 AS MONEY) AS b');
		assert.deepStrictEqual(res, [{a: 3000000000.5, b: -3000000000.5}]);
	});

	it('C) CAST to BIGINT of small and non-numeric values is unchanged', function () {
		var res = alasql(
			'SELECT CAST(12.9 AS BIGINT) AS a, CAST(-0.5 AS BIGINT) AS b, CAST("abc" AS BIGINT) AS c'
		);
		assert.deepStrictEqual(res, [{a: 12, b: 0, c: 0}]);
	});
});
