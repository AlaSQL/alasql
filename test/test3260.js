if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3260';

describe(`Test ${testId} - read an ORDER BY parameter on each run`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
		alasql('CREATE TABLE T (a INT, b INT)');
		alasql('INSERT INTO T VALUES (1,30),(3,10),(2,20)');
		alasql('CREATE TABLE T2 (a INT, b INT)');
		alasql('INSERT INTO T2 VALUES (4,5),(0,40)');
		alasql('CREATE TABLE G (a INT, b INT)');
		alasql('INSERT INTO G VALUES (1,10),(1,20),(2,5),(3,40),(3,1)');
		alasql('CREATE TABLE D (a INT, d DATE, b INT)');
		alasql('INSERT INTO D VALUES ?', [
			[
				{a: 3, d: new Date('2026-01-01'), b: 2},
				{a: 1, d: new Date('2026-01-01'), b: 3},
				{a: 2, d: new Date('2026-01-01'), b: 1},
			],
		]);
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	it('A) A cached plain query reads the parameter on each run', function () {
		const sql = 'SELECT a, b FROM T ORDER BY ?';
		const res = [alasql(sql, ['a']), alasql(sql, ['b'])];
		assert.deepStrictEqual(res, [
			[
				{a: 1, b: 30},
				{a: 2, b: 20},
				{a: 3, b: 10},
			],
			[
				{a: 3, b: 10},
				{a: 2, b: 20},
				{a: 1, b: 30},
			],
		]);
	});

	it('B) A compiled query reads the parameter on each call', function () {
		const statement = alasql.compile('SELECT a, b FROM T ORDER BY ?');
		const res = [statement(['a']), statement(['b'])];
		assert.deepStrictEqual(res, [
			[
				{a: 1, b: 30},
				{a: 2, b: 20},
				{a: 3, b: 10},
			],
			[
				{a: 3, b: 10},
				{a: 2, b: 20},
				{a: 1, b: 30},
			],
		]);
	});

	it('C) A grouped query reads the parameter on each run', function () {
		const sql = 'SELECT a, SUM(b) AS s FROM G GROUP BY a ORDER BY ?';
		const res = [alasql(sql, ['a']), alasql(sql, ['s'])];
		assert.deepStrictEqual(res, [
			[
				{a: 1, s: 30},
				{a: 2, s: 5},
				{a: 3, s: 41},
			],
			[
				{a: 2, s: 5},
				{a: 1, s: 30},
				{a: 3, s: 41},
			],
		]);
	});

	it('D) A set operation reads the parameter on each run', function () {
		const sql = 'SELECT a, b FROM T UNION ALL SELECT a, b FROM T2 ORDER BY ?';
		const res = [alasql(sql, ['a']), alasql(sql, ['b'])];
		assert.deepStrictEqual(res, [
			[
				{a: 0, b: 40},
				{a: 1, b: 30},
				{a: 2, b: 20},
				{a: 3, b: 10},
				{a: 4, b: 5},
			],
			[
				{a: 4, b: 5},
				{a: 3, b: 10},
				{a: 2, b: 20},
				{a: 1, b: 30},
				{a: 0, b: 40},
			],
		]);
	});

	it('E) A parameter can name an output alias', function () {
		assert.deepStrictEqual(alasql('SELECT a, b AS amount FROM T ORDER BY ?', ['amount']), [
			{a: 3, amount: 10},
			{a: 2, amount: 20},
			{a: 1, amount: 30},
		]);
	});

	it('F) DESC applies to the column named by a parameter', function () {
		assert.deepStrictEqual(alasql('SELECT a, b FROM T ORDER BY ? DESC', ['b']), [
			{a: 1, b: 30},
			{a: 2, b: 20},
			{a: 3, b: 10},
		]);
	});

	it('G) A named parameter can name an ORDER BY column', function () {
		assert.deepStrictEqual(alasql('SELECT a, b FROM T ORDER BY $col', {col: 'b'}), [
			{a: 3, b: 10},
			{a: 2, b: 20},
			{a: 1, b: 30},
		]);
	});

	it('H) An unknown parameter value behaves like a written-out unknown name', function () {
		const queries = [
			'SELECT a, b FROM T ORDER BY ',
			'SELECT a, SUM(b) AS s FROM G GROUP BY a ORDER BY ',
			'SELECT a, b FROM T UNION ALL SELECT a, b FROM T2 ORDER BY ',
		];
		const res = queries.map(sql => [alasql(sql + '?', ['nosuch']), alasql(sql + 'nosuch')]);
		assert.deepStrictEqual(
			res,
			res.map(([, written]) => [written, written])
		);
	});

	it('I) A cached parameter uses Date values and the next ORDER BY key', function () {
		const sql = 'SELECT a, d, b FROM D ORDER BY ?, b';
		const valueof = alasql.options.valueof;
		alasql.options.valueof = false;
		try {
			const byA = alasql(sql, ['a']);
			const byDate = alasql(sql, ['d']);

			assert.deepStrictEqual(
				byA.map(row => row.a),
				[1, 2, 3]
			);
			assert.deepStrictEqual(
				byDate.map(row => row.b),
				[1, 2, 3]
			);
		} finally {
			alasql.options.valueof = valueof;
		}
	});
});
