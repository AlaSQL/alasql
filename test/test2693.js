if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
	var {compileToJS} = require('../dist/precompile');
}

let testId = '2693';

describe('Test ' + testId + ' - ORDER BY items are resolved in one step', function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
		alasql('CREATE TABLE T (a INT, b INT)');
		alasql('INSERT INTO T VALUES (2,10),(1,30),(3,20)');
		alasql('CREATE TABLE U (a INT, b INT)');
		alasql('INSERT INTO U VALUES (5,15),(0,25)');
		alasql('CREATE TABLE G (a INT, b INT)');
		alasql('INSERT INTO G VALUES (2,10),(1,30),(3,5),(2,40),(3,1)');
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	// Rows with the same columns in different key orders
	const mixed = () => [
		{a: 2, b: 10},
		{b: 30, a: 1},
		{a: 3, b: 20},
	];

	// Runs the query with each ORDER BY item, ascending and descending. An item is
	// [text, the values of column a in ascending order, parameters]. The sort values are
	// unique, so DESC is the reverse.
	function check(sql, params, row, items) {
		for (const [item, order, itemParams] of items) {
			for (const direction of ['ASC', 'DESC']) {
				const text = sql + ' ORDER BY ' + item + ' ' + direction;
				const expected = (direction === 'ASC' ? order : order.slice().reverse()).map(row);
				const res = alasql(text, params().concat(itemParams || []));
				assert.deepStrictEqual(res, expected, text);
			}
		}
	}

	it('A) Plain query', function () {
		const k = {1: 30, 2: 10, 3: 20};
		check(
			'SELECT a, b AS k FROM T',
			() => [],
			a => ({a, k: k[a]}),
			[
				['a', [1, 2, 3]],
				['k', [2, 3, 1]],
				['2', [2, 3, 1]],
				["'k'", [2, 3, 1]],
				['?', [2, 3, 1], ['k']],
				['b * -1', [1, 3, 2]],
			]
		);
	});

	it('B) Grouped query', function () {
		const k = {1: 30, 2: 50, 3: 6};
		check(
			'SELECT a, SUM(b) AS k FROM G GROUP BY a',
			() => [],
			a => ({a, k: k[a]}),
			[
				['a', [1, 2, 3]],
				['k', [3, 1, 2]],
				['2', [3, 1, 2]],
				["'k'", [3, 1, 2]],
				['SUM(b) * -1', [2, 1, 3]],
			]
		);
	});

	it('C) Grouped query: a grouped column that is not in the select list', function () {
		assert.deepStrictEqual(alasql('SELECT SUM(b) AS k FROM G GROUP BY a ORDER BY a DESC'), [
			{k: 6},
			{k: 50},
			{k: 30},
		]);
	});

	it('D) Set operation', function () {
		const k = {0: 25, 1: 30, 2: 10, 3: 20, 5: 15};
		check(
			'SELECT a, b AS k FROM T UNION ALL SELECT a, b FROM U',
			() => [],
			a => ({a, k: k[a]}),
			[
				['a', [0, 1, 2, 3, 5]],
				['k', [2, 5, 3, 0, 1]],
				['2', [2, 5, 3, 0, 1]],
				["'k'", [2, 5, 3, 0, 1]],
				['k * -1', [1, 0, 3, 5, 2]],
			]
		);
	});

	it('E) A parameter is read on each run in a grouped query and in a set operation (#3260)', function () {
		const grouped = 'SELECT a, SUM(b) AS k FROM G GROUP BY a ORDER BY ?';
		const set = 'SELECT a, b AS k FROM T UNION ALL SELECT a, b FROM U ORDER BY ?';
		const res = [
			alasql(grouped, ['k']),
			alasql(grouped, ['a']),
			alasql(set, ['k']),
			alasql(set, ['a']),
		];
		const groupsByK = [
			{a: 3, k: 6},
			{a: 1, k: 30},
			{a: 2, k: 50},
		];
		const groupsByA = [
			{a: 1, k: 30},
			{a: 2, k: 50},
			{a: 3, k: 6},
		];
		const rowsByK = [
			{a: 2, k: 10},
			{a: 5, k: 15},
			{a: 3, k: 20},
			{a: 0, k: 25},
			{a: 1, k: 30},
		];
		const rowsByA = [
			{a: 0, k: 25},
			{a: 1, k: 30},
			{a: 2, k: 10},
			{a: 3, k: 20},
			{a: 5, k: 15},
		];
		assert.deepStrictEqual(res, [groupsByK, groupsByA, rowsByK, rowsByA]);
	});

	it('F) Set operation: positions and expressions over output columns (#3147)', function () {
		const expected = key => [3, 2, 1].map(v => ({[key]: v}));
		alasql('CREATE TABLE A (a INT); INSERT INTO A VALUES (1),(3)');
		alasql('CREATE TABLE B (a INT); INSERT INTO B VALUES (2)');
		const res = [
			alasql('SELECT a AS k FROM A UNION SELECT a FROM B ORDER BY 1 DESC'),
			alasql('SELECT a + 0 FROM A UNION SELECT a + 0 FROM B ORDER BY 1 DESC'),
			alasql('SELECT * FROM A UNION SELECT * FROM B ORDER BY 1 DESC'),
			alasql('SELECT a FROM A UNION SELECT a FROM B ORDER BY a * -1'),
		];
		assert.deepStrictEqual(res, [expected('k'), expected('a + 0'), expected('a'), expected('a')]);
	});

	it('G) Set operation: a position counts in the first SELECT, also behind parentheses', function () {
		const sql =
			'(SELECT a AS k, b FROM T ORDER BY b LIMIT 2) UNION ALL (SELECT a, b FROM U) ORDER BY 1 DESC';
		assert.deepStrictEqual(alasql(sql), [
			{k: 5, b: 15},
			{k: 3, b: 20},
			{k: 2, b: 10},
			{k: 0, b: 25},
		]);
	});

	it('H) Set operation: a name that is no output column has no effect', function () {
		const sql = 'SELECT a FROM T UNION ALL SELECT a FROM U ORDER BY ';
		const unsorted = [{a: 2}, {a: 1}, {a: 3}, {a: 5}, {a: 0}];
		const res = [alasql(sql + 'nosuch DESC'), alasql(sql + 'T.b'), alasql(sql + 'COUNT(*)')];
		assert.deepStrictEqual(res, [unsorted, unsorted, unsorted]);
	});

	it('I) SELECT * over a table', function () {
		const b = {1: 30, 2: 10, 3: 20};
		check(
			'SELECT *, a + b AS k FROM T',
			() => [],
			a => ({a, b: b[a], k: a + b[a]}),
			[
				['a', [1, 2, 3]],
				['k', [2, 3, 1]],
				['1', [1, 2, 3]],
				['2', [2, 3, 1]],
				["'b'", [2, 3, 1]],
				['?', [2, 3, 1], ['b']],
				['b * -1', [1, 3, 2]],
			]
		);
	});

	it('J) SELECT * over rows with different key orders', function () {
		const b = {1: 30, 2: 10, 3: 20};
		check(
			'SELECT * FROM ?',
			() => [mixed()],
			a => ({a, b: b[a]}),
			[
				['a', [1, 2, 3]],
				['1', [1, 2, 3]],
				['2', [2, 3, 1]],
				["'b'", [2, 3, 1]],
				['b * -1', [1, 3, 2]],
			]
		);
		check(
			'SELECT *, a + b AS k FROM ?',
			() => [mixed()],
			a => ({a, b: b[a], k: a + b[a]}),
			[
				['k', [2, 3, 1]],
				['?', [2, 3, 1], ['k']],
			]
		);
	});

	it('K) SELECT * with a position sorts every row by the same column', function () {
		const rows = [
			{a: 2, b: 1},
			{b: 5, a: 1},
			{a: 3, b: 0},
		];
		assert.deepStrictEqual(alasql('SELECT * FROM ? ORDER BY 1', [rows]), [
			{b: 5, a: 1},
			{a: 2, b: 1},
			{a: 3, b: 0},
		]);
	});

	it('L) The keys of * are those of the first row of each run', function () {
		const statement = alasql.compile('SELECT * FROM ? ORDER BY 1');
		const res = [
			statement([
				[
					{a: 2, b: 1},
					{b: 5, a: 1},
				],
			]),
			statement([
				[
					{b: 5, a: 1},
					{a: 2, b: 1},
				],
			]),
		];
		assert.deepStrictEqual(res, [
			[
				{b: 5, a: 1},
				{a: 2, b: 1},
			],
			[
				{a: 2, b: 1},
				{b: 5, a: 1},
			],
		]);
	});

	it('M) Set operation with SELECT * over rows with different key orders', function () {
		const sql = 'SELECT * FROM ? UNION ALL SELECT * FROM ? ORDER BY 2 DESC';
		assert.deepStrictEqual(alasql(sql, [mixed(), [{b: 15, a: 5}]]), [
			{a: 1, b: 30},
			{a: 3, b: 20},
			{a: 5, b: 15},
			{a: 2, b: 10},
		]);
	});

	it('N) A number outside the select list keeps its error', function () {
		const message = sql => {
			try {
				alasql(sql);
			} catch (err) {
				return err.message;
			}
		};
		const res = [
			message('SELECT a, b FROM T ORDER BY 0'),
			message('SELECT a, b FROM T ORDER BY 3'),
			message('SELECT a, SUM(b) FROM G GROUP BY a ORDER BY 3'),
			message('SELECT a, b FROM T UNION ALL SELECT a, b FROM U ORDER BY 3'),
		];
		const past = 'You are trying to order by column number 3 but you have only selected 2 columns.';
		assert.deepStrictEqual(res, [
			'Invalid column number 0. Column numbers must be at least 1.',
			past,
			past,
			past,
		]);
	});

	it('O) A precompiled statement sorts SELECT * by a position', function () {
		const statement = eval(compileToJS('SELECT * FROM ? ORDER BY 2 DESC'));
		assert.deepStrictEqual(statement.call(alasql, [mixed()]), [
			{b: 30, a: 1},
			{a: 3, b: 20},
			{a: 2, b: 10},
		]);
	});
});
