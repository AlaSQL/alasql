if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
	var {compileToJS} = require('../dist/precompile');
}

describe('Test 3165 - ORDER BY keys stay outside result rows', function () {
	it('A) DISTINCT keeps the sort key of the first matching row (#756)', function () {
		const rows = [
			{a: 1, b: 1},
			{a: 2, b: 2},
			{a: 1, b: 3},
		];
		assert.deepStrictEqual(alasql('SELECT DISTINCT a FROM ? ORDER BY b', [rows]), [{a: 1}, {a: 2}]);
	});

	it('B) A column named $$$0 survives sorting (#3146)', function () {
		const rows = [
			{a: 2, $$$0: 'x'},
			{a: 1, $$$0: 'y'},
		];
		assert.deepStrictEqual(alasql('SELECT a, [$$$0] FROM ? ORDER BY a', [rows]), [
			{a: 1, $$$0: 'y'},
			{a: 2, $$$0: 'x'},
		]);
	});

	it('C) Each part of a set operation sorts and limits its own rows', function () {
		const rows = [{a: 2}, {a: 3}, {a: 1}];
		const expected = {
			UNION: [3, 2, 1],
			'UNION ALL': [3, 2, 2, 1],
			EXCEPT: [3],
			INTERSECT: [2],
		};
		for (const op of Object.keys(expected)) {
			const sql = `(SELECT a FROM ? ORDER BY a DESC LIMIT 2) ${op} (SELECT a FROM ? ORDER BY a LIMIT 2) ORDER BY a DESC`;
			assert.deepStrictEqual(
				alasql(sql, [rows, rows]),
				expected[op].map(a => ({a})),
				op
			);
		}
	});

	it('D) LIMIT and OFFSET follow the order of an aggregate alias', function () {
		const rows = [{a: 1}, {a: 2}, {a: 3}, {a: 2}, {a: 3}, {a: 3}];
		const sql = 'SELECT a, COUNT(*) AS n FROM ? GROUP BY a ORDER BY n DESC LIMIT 1 OFFSET 1';
		assert.deepStrictEqual(alasql(sql, [rows]), [{a: 2, n: 2}]);
	});

	it('E) A compiled statement computes new keys on each run', function () {
		const statement = alasql.compile('SELECT a FROM ? ORDER BY b');
		const first = [
			{a: 1, b: 2},
			{a: 2, b: 1},
		];
		const second = [
			{a: 1, b: 1},
			{a: 2, b: 2},
		];
		assert.deepStrictEqual(statement([first]), [{a: 2}, {a: 1}]);
		assert.deepStrictEqual(statement([second]), [{a: 1}, {a: 2}]);
	});

	it('F) compileToJS sorts on a source column without overwriting the result', function () {
		const sql = 'SELECT [$$$0] FROM ? ORDER BY b';
		const run = new Function('return ' + compileToJS(sql))().bind(alasql);
		const rows = [
			{$$$0: 'x', b: 2},
			{$$$0: 'y', b: 1},
		];
		assert.deepStrictEqual(run([rows]), [{$$$0: 'y'}, {$$$0: 'x'}]);
	});

	it('G) compileToJS sorts by a hidden column before DISTINCT and LIMIT', function () {
		const sql = 'SELECT DISTINCT a FROM ? ORDER BY b LIMIT 1';
		const run = new Function('return ' + compileToJS(sql))().bind(alasql);
		const rows = [
			{a: 1, b: 1},
			{a: 2, b: 2},
			{a: 1, b: 3},
		];
		assert.deepStrictEqual(run([rows]), [{a: 1}]);
	});

	it('H) Equal sort keys keep numeric DISTINCT values in input order', function () {
		const rows = [{a: 3}, {a: 1}];
		const sql = 'SELECT DISTINCT a FROM ? ORDER BY a % 2 LIMIT 1';
		assert.deepStrictEqual(alasql(sql, [rows]), [{a: 3}]);
	});

	it('I) An OrderBy callback on a set operation compares the output rows', function () {
		const select = alasql.parse('SELECT a FROM ? UNION ALL SELECT a FROM ?').statements[0];
		const run = select.OrderBy(row => row.a).compile('alasql');
		assert.deepStrictEqual(run([[{a: 2}], [{a: 1}]]), [{a: 1}, {a: 2}]);
	});

	it('J) compileToJS sorts before DISTINCT keeps the first copy, as in 4.x', function () {
		const sql = 'SELECT DISTINCT a FROM ? ORDER BY b';
		const run = new Function('return ' + compileToJS(sql))().bind(alasql);
		const rows = [
			{a: 1, b: 3},
			{a: 2, b: 2},
			{a: 1, b: 1},
		];
		assert.deepStrictEqual(run([rows]), [{a: 1}, {a: 2}]);
	});
});
