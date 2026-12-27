if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3384'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - TRIM, SUBSTRING and INSTR of NULL give no value`, function () {
	before(function () {
		alasql('CREATE DATABASE test' + testId + '; USE test' + testId);
	});

	after(function () {
		alasql('DROP DATABASE test' + testId);
	});

	for (const [sql, expected] of [
		['TRIM(b)', 'xyz'],
		['LTRIM(b)', 'xyz '],
		['RTRIM(b)', ' xyz'],
		['SUBSTRING(b, 2)', 'xyz '],
		['SUBSTRING(b, 2, 2)', 'xy'],
		['SUBSTR(b, 2, 2)', 'xy'],
		['MID(b, 2, 2)', 'xy'],
		['INSTR(b, "y")', 3],
	]) {
		it(sql + ' of null, of a missing property and of a text', function () {
			const rows = [{b: null}, {}, {b: ' xyz '}];
			const result = alasql('SELECT ' + sql + ' AS r FROM ?', [rows]);
			assert.deepStrictEqual(
				result.map(row => row.r),
				[undefined, undefined, expected]
			);
		});
	}

	it('gives no value for a NULL in a table', function () {
		alasql('CREATE TABLE t (b STRING)');
		alasql('INSERT INTO t VALUES (NULL), (" xyz ")');
		const result = alasql(
			'SELECT TRIM(b) AS s, SUBSTRING(b, 2, 2) AS u, INSTR(b, "y") AS i FROM t'
		);
		assert.deepStrictEqual(
			result.map(row => [row.s, row.u, row.i]),
			[
				[undefined, undefined, undefined],
				['xyz', 'xy', 3],
			]
		);
	});

	it('keeps an empty text apart from NULL', function () {
		const result = alasql(
			'SELECT TRIM(b) AS s, SUBSTRING(b, 1, 2) AS u, INSTR(b, "x") AS i FROM ?',
			[[{b: ''}]]
		);
		assert.deepStrictEqual(result, [{s: '', u: '', i: 0}]);
	});

	it('works in WHERE and ORDER BY', function () {
		const rows = [{b: ' b'}, {b: null}, {b: 'a '}];
		assert.deepStrictEqual(alasql('SELECT * FROM ? WHERE TRIM(b) = "a"', [rows]), [{b: 'a '}]);
		assert.deepStrictEqual(alasql('SELECT * FROM ? WHERE INSTR(b, "b") > 0', [rows]), [{b: ' b'}]);
		assert.deepStrictEqual(alasql('SELECT * FROM ? WHERE b IS NOT NULL ORDER BY TRIM(b)', [rows]), [
			{b: 'a '},
			{b: ' b'},
		]);
		assert.strictEqual(alasql('SELECT * FROM ? ORDER BY TRIM(b)', [rows]).length, 3);
	});

	it('reads nested functions', function () {
		const rows = [{b: null}, {b: ' xyz '}];
		const result = alasql('SELECT INSTR(TRIM(b), SUBSTRING(b, 3, 1)) AS r FROM ?', [rows]);
		assert.deepStrictEqual(
			result.map(row => row.r),
			[undefined, 2]
		);
	});
});
