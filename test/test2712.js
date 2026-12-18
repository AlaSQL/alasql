if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '2712';

describe(`Test ${testId} - ORDER BY and LIMIT of each part of a set operation`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
		alasql('CREATE TABLE A (a INT); INSERT INTO A VALUES (3),(1),(2)');
		alasql('CREATE TABLE B (a INT); INSERT INTO B VALUES (9),(8),(2)');
		alasql('CREATE TABLE C (a INT); INSERT INTO C VALUES (5),(4)');
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	// A compiled statement gives the same rows every time it runs
	function rows(sql, params) {
		const statement = alasql.compile(sql);
		const first = statement(params);
		assert.deepStrictEqual(statement(params), first, 'second run of ' + sql);
		return first;
	}

	function column(sql, params) {
		return rows(sql, params).map(row => row.a);
	}

	// The expected rows are from SQLite 3.43, with a part in parentheses as SELECT * FROM (part)
	function sameAsSqlite(statement, expected) {
		for (const op of Object.keys(expected)) {
			for (const corresponding of ['', ' CORRESPONDING']) {
				const sql = statement(op + corresponding);
				assert.deepStrictEqual(column(sql), expected[op], sql);
			}
		}
	}

	it('A) The LIMIT of the first part limits only that part (#2711)', function () {
		sameAsSqlite(
			op => `(SELECT a FROM A ORDER BY a DESC LIMIT 2) ${op} SELECT a FROM B ORDER BY a`,
			{
				UNION: [2, 3, 8, 9],
				'UNION ALL': [2, 2, 3, 8, 9],
				EXCEPT: [3],
				INTERSECT: [2],
			}
		);
	});

	it('B) The ORDER BY of the statement sorts the rows of all parts (#3134)', function () {
		sameAsSqlite(
			op => `SELECT a FROM A ${op} (SELECT a FROM B ORDER BY a LIMIT 2) ORDER BY a DESC`,
			{
				UNION: [8, 3, 2, 1],
				'UNION ALL': [8, 3, 2, 2, 1],
				EXCEPT: [3, 1],
				INTERSECT: [2],
			}
		);
	});

	it('C) A set operation in parentheses keeps all its rows as the first part (#3135, #3136)', function () {
		sameAsSqlite(
			op => `(SELECT a FROM A UNION ALL SELECT a FROM C) ${op} SELECT a FROM B ORDER BY a`,
			{
				UNION: [1, 2, 3, 4, 5, 8, 9],
				'UNION ALL': [1, 2, 2, 3, 4, 5, 8, 9],
				EXCEPT: [1, 3, 4, 5],
				INTERSECT: [2],
			}
		);
	});

	it('D) A part in parentheses in the middle of a chain', function () {
		sameAsSqlite(
			op =>
				`SELECT a FROM A ${op} (SELECT a FROM B ORDER BY a LIMIT 1) ${op} SELECT a FROM A ORDER BY a`,
			{
				UNION: [1, 2, 3],
				'UNION ALL': [1, 1, 2, 2, 2, 3, 3],
				EXCEPT: [1, 2, 3],
				INTERSECT: [2],
			}
		);
	});

	it('E) The rows of the issues', function () {
		assert.deepStrictEqual(
			[
				column('(SELECT a FROM A ORDER BY a LIMIT 1) UNION ALL SELECT a FROM B'),
				column('SELECT a FROM A UNION ALL (SELECT a FROM C ORDER BY a LIMIT 1) ORDER BY a DESC'),
				column('(SELECT 1 AS a UNION ALL SELECT 2) UNION ALL SELECT 3'),
				column('(SELECT 1 AS a UNION ALL SELECT 2) EXCEPT SELECT 1'),
			],
			[[1, 9, 8, 2], [4, 3, 2, 1], [1, 2, 3], [2]]
		);
	});

	it('F) TOP and OFFSET of the first part', function () {
		assert.deepStrictEqual(
			[
				column('(SELECT TOP 1 a FROM A) UNION ALL SELECT a FROM C'),
				column('(SELECT a FROM A ORDER BY a LIMIT 1 OFFSET 1) UNION ALL SELECT a FROM C'),
			],
			[
				[3, 5, 4],
				[2, 5, 4],
			]
		);
	});

	it('G) The modifier and the parameters of the first part', function () {
		const sql =
			'(SELECT COLUMN a FROM A ORDER BY a DESC LIMIT ?) UNION ALL SELECT a FROM C WHERE a > ?';
		assert.deepStrictEqual(rows(sql, [1, 4]), [3, 5]);
	});

	it('H) Subqueries in a part and in the ORDER BY of the statement', function () {
		assert.deepStrictEqual(
			[
				rows(
					'(SELECT a, (SELECT 5) AS f FROM A ORDER BY a * (SELECT -1) LIMIT 2) UNION ALL SELECT a, (SELECT 6) FROM C ORDER BY f, a'
				),
				column('(SELECT a FROM A) ORDER BY a * (SELECT -1)'),
			],
			[
				[
					{a: 2, f: 5},
					{a: 3, f: 5},
					{a: 4, f: 6},
					{a: 5, f: 6},
				],
				[3, 2, 1],
			]
		);
	});

	it('I) What stays as it was', function () {
		assert.deepStrictEqual(
			[
				column('SELECT 1 AS a INTERSECT SELECT 1 UNION ALL SELECT 2'),
				column('SELECT a FROM A UNION ALL (SELECT a FROM B ORDER BY a LIMIT 1)'),
				column('(SELECT a FROM A ORDER BY a) ORDER BY a DESC'),
				column('SELECT TOP 2 a FROM A UNION ALL SELECT a FROM C'),
				// An ORDER BY alone in the first part sorts the whole result. SQLite gives 1, 2, 3, 5, 4
				column('(SELECT a FROM A ORDER BY a) UNION ALL SELECT a FROM C'),
			],
			[[1], [3, 1, 2, 2], [3, 2, 1], [3, 1], [1, 2, 3, 4, 5]]
		);
	});

	it('K) A part in parentheses reads the outer row', function () {
		const part =
			'(SELECT B.a FROM B WHERE B.a = A.a LIMIT 1) UNION ALL SELECT C.a FROM C WHERE C.a = A.a + 2';
		assert.deepStrictEqual(
			[
				column(`SELECT a FROM A WHERE EXISTS (${part})`),
				column(`SELECT a FROM A WHERE a IN (${part})`),
				rows(`SELECT a, (${part}) AS b FROM A`).map(row => row.b),
				rows(`SELECT A.a, x.a AS b FROM A CROSS APPLY (${part}) x`),
			],
			[
				[3, 2],
				[2],
				[5, undefined, 2],
				[
					{a: 3, b: 5},
					{a: 2, b: 2},
					{a: 2, b: 4},
				],
			]
		);
	});

	it('O) An IN over a subquery in FROM that reads no outer row runs it once', function () {
		let calls = 0;
		alasql.fn.counted2712 = function (value) {
			calls++;
			return value;
		};
		const subquery =
			'SELECT q.a FROM (SELECT B.a FROM B JOIN C ON C.a > B.a WHERE counted2712(C.a) > 0) q';
		const once = (alasql(subquery), calls);
		calls = 0;
		assert.deepStrictEqual(alasql(`SELECT a FROM A WHERE a IN (${subquery})`), [{a: 2}]);
		assert.deepStrictEqual(calls, once);
		delete alasql.fn.counted2712;
	});

	it('L) TOP in each SELECT without parentheses', function () {
		assert.deepStrictEqual(
			[
				column('SELECT TOP 1 a FROM A UNION ALL SELECT TOP 1 a FROM B'),
				column('SELECT * FROM (SELECT TOP 1 a FROM A UNION ALL SELECT TOP 1 a FROM B)'),
				column('SELECT TOP 2 a FROM A UNION ALL SELECT TOP 1 a FROM B ORDER BY a'),
			],
			[
				[3, 9],
				[3, 9],
				[1, 3, 9],
			]
		);
	});

	it('M) A LIMIT after a set operation in parentheses is of that part', function () {
		const sql =
			'(SELECT a FROM A ORDER BY a) UNION ALL ((SELECT a FROM B UNION ALL SELECT a FROM C) UNION ALL SELECT a FROM A LIMIT 2)';
		assert.deepStrictEqual(column(sql), [1, 2, 3, 9, 8]);
	});

	it('N) A position in the ORDER BY of the statement', function () {
		const sql = '(SELECT a FROM A LIMIT 3) UNION ALL SELECT a FROM B ORDER BY 1';
		assert.deepStrictEqual(
			[column(sql), column(sql + ' DESC LIMIT 2')],
			[
				[1, 2, 2, 3, 8, 9],
				[9, 8],
			]
		);
	});

	it('J) The text of a statement keeps the parentheses of the first part', function () {
		const sql = '(SELECT a FROM A ORDER BY a ASC LIMIT 1) UNION ALL SELECT a FROM B';
		assert.deepStrictEqual(alasql.parse(sql).statements[0].toString(), sql);
	});
});
