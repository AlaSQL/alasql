if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
} else {
	__dirname = '.';
}

describe('Test 1208 - CAST and CONVERT of NULL give NULL', function () {
	// the NULL literal is undefined in AlaSQL, a null property is null
	var isNull = function (value, message) {
		assert.ok(value === null || value === undefined, message + ': got ' + value);
	};
	var data = [{g: 'a', v: 4}, {g: 'a'}, {g: 'b', v: null}];

	it('1. CAST(NULL AS type) is NULL for every type', function () {
		['INT', 'NUMBER', 'FLOAT', 'STRING', 'VARCHAR(10)', 'BOOLEAN', 'DATE', 'MONEY'].forEach(
			function (type) {
				var res = alasql('SELECT VALUE CAST(NULL AS ' + type + ')');
				isNull(res, type);
			}
		);
	});

	it('2. CAST of a missing or null column is not 0, "null" or "undefined"', function () {
		var res = alasql('SELECT CAST(v AS NUMBER) AS n, CAST(v AS STRING) AS s FROM ?', [data]);
		assert.strictEqual(res[0].n, 4);
		assert.strictEqual(res[0].s, '4');
		assert.strictEqual(res[1].n, undefined);
		assert.strictEqual(res[1].s, undefined);
		assert.strictEqual(res[2].n, null);
		assert.strictEqual(res[2].s, null);
	});

	it('3. CONVERT of NULL is NULL, with and without a style', function () {
		isNull(alasql('SELECT VALUE CONVERT(INT, NULL)'), 'CONVERT');
		isNull(alasql('SELECT VALUE CONVERT(VARCHAR(10), NULL)'), 'CONVERT');
		isNull(alasql('SELECT VALUE CONVERT(DATE, NULL, 101)'), 'CONVERT');
	});

	it('4. AVG and SUM over CAST skip NULL rows like they do without CAST', function () {
		var res = alasql(
			'SELECT g, AVG(CAST(v AS NUMBER)) AS a, SUM(CAST(v AS NUMBER)) AS s FROM ? GROUP BY g',
			[data]
		);
		assert.strictEqual(res[0].a, 4);
		assert.strictEqual(res[0].s, 4);
		assert.strictEqual(res[1].a, null);
	});

	it('5. values that are not NULL still convert', function () {
		assert.strictEqual(alasql('SELECT VALUE CAST(0 AS BOOLEAN)'), false);
		assert.strictEqual(alasql("SELECT VALUE CAST('12' AS INT)"), 12);
		assert.strictEqual(alasql('SELECT VALUE CAST(5 AS STRING)'), '5');
		assert.strictEqual(alasql("SELECT VALUE CAST('' AS NUMBER)"), 0);
	});
});
