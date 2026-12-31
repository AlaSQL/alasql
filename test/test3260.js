if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 3260 - ORDER BY ? reads its parameter on each run', function () {
	const rows = [
		{a: 1, b: 30},
		{a: 3, b: 10},
		{a: 2, b: 20},
	];
	const pluck = (res, key = 'a') => res.map(row => row[key]);

	before(function () {
		alasql('CREATE DATABASE test3260; USE test3260');
		alasql('CREATE TABLE T (a INT, b INT); INSERT INTO T VALUES (1,30),(3,10),(2,20)');
	});

	after(function () {
		alasql('DROP DATABASE test3260');
	});

	it('A) A statement that runs again sorts by the new column', function () {
		const sql = 'SELECT a, b FROM T ORDER BY ?';
		assert.deepStrictEqual(pluck(alasql(sql, ['a'])), [1, 2, 3]);
		assert.deepStrictEqual(pluck(alasql(sql, ['b'])), [3, 2, 1]);
		assert.deepStrictEqual(pluck(alasql(sql, ['a'])), [1, 2, 3]);
	});

	it('B) compile gives a statement that reads the parameter', function () {
		const run = alasql.compile('SELECT a, b FROM T ORDER BY ?');
		assert.deepStrictEqual(pluck(run(['a'])), [1, 2, 3]);
		assert.deepStrictEqual(pluck(run(['b'])), [3, 2, 1]);
	});

	it('C) SELECT * from a table and from an array', function () {
		assert.deepStrictEqual(pluck(alasql('SELECT * FROM T ORDER BY ? DESC', ['b'])), [1, 2, 3]);
		assert.deepStrictEqual(pluck(alasql('SELECT * FROM ? ORDER BY ?', [rows, 'b'])), [3, 2, 1]);
		assert.deepStrictEqual(pluck(alasql('SELECT * FROM ? ORDER BY ?', [rows, 'a'])), [1, 2, 3]);
	});

	it('D) A named parameter', function () {
		const sql = 'SELECT a, b FROM T ORDER BY $by';
		assert.deepStrictEqual(pluck(alasql(sql, {by: 'a'})), [1, 2, 3]);
		assert.deepStrictEqual(pluck(alasql(sql, {by: 'b'})), [3, 2, 1]);
	});

	it('E) A grouped query', function () {
		const sql = 'SELECT a, SUM(b) AS s FROM T GROUP BY a ORDER BY ?';
		assert.deepStrictEqual(pluck(alasql(sql, ['a'])), [1, 2, 3]);
		assert.deepStrictEqual(pluck(alasql(sql, ['s'])), [3, 2, 1]);
	});

	it('F) A set operation', function () {
		const sql = 'SELECT a, b FROM T UNION ALL SELECT 4 AS a, 5 AS b ORDER BY ?';
		assert.deepStrictEqual(pluck(alasql(sql, ['a'])), [1, 2, 3, 4]);
		assert.deepStrictEqual(pluck(alasql(sql, ['b'])), [4, 3, 2, 1]);
	});

	it('G) Equal dates leave the order to the next item', function () {
		const day = n => new Date(2026, 0, n);
		const data = [
			{a: 2, d: day(2)},
			{a: 3, d: day(1)},
			{a: 1, d: day(2)},
		];
		const res = alasql('SELECT a, d FROM ? ORDER BY ?, a', [data, 'd']);
		assert.deepStrictEqual(pluck(res), [3, 1, 2]);
	});

	it('H) A value that is not an output column has no effect', function () {
		assert.deepStrictEqual(pluck(alasql('SELECT a FROM T ORDER BY ?', ['zz'])), [1, 3, 2]);
	});
});
