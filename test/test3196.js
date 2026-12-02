if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3196';

describe(`Test ${testId} - TOP of a SELECT in a set operation`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
		alasql('CREATE TABLE A (a INT); INSERT INTO A VALUES (3),(1),(2)');
		alasql('CREATE TABLE B (a INT); INSERT INTO B VALUES (9),(8),(2)');
		alasql('CREATE TABLE C (a INT); INSERT INTO C VALUES (5),(4)');
		alasql('CREATE TABLE D (a INT); INSERT INTO D VALUES (3)');
		alasql('CREATE TABLE E (a INT); INSERT INTO E VALUES (1),(2)');
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	function rows(sql, params) {
		const statement = alasql.compile(sql);
		const first = statement(params);
		assert.deepStrictEqual(statement(params), first, 'second run of ' + sql);
		return first;
	}

	function column(sql, params) {
		return rows(sql, params).map(row => row.a);
	}

	it('A) The rows of the issue', function () {
		assert.deepStrictEqual(
			[
				column('SELECT TOP 1 a FROM A UNION ALL SELECT a FROM B'),
				column('SELECT a FROM A UNION ALL SELECT TOP 1 a FROM C UNION ALL SELECT a FROM B'),
				column('SELECT TOP 1 a FROM A UNION ALL SELECT TOP 1 a FROM B'),
			],
			[
				[3, 9, 8, 2],
				[3, 1, 2, 5, 9, 8, 2],
				[3, 9],
			]
		);
	});

	it('B) TOP of the first part in UNION, EXCEPT and INTERSECT', function () {
		assert.deepStrictEqual(
			[
				column('SELECT TOP 2 a FROM A UNION SELECT a FROM B'),
				column('SELECT TOP 2 a FROM A EXCEPT SELECT a FROM D'),
				column('SELECT TOP 2 a FROM A INTERSECT SELECT a FROM E'),
			],
			[[9, 8, 2, 3, 1], [1], [1]]
		);
	});

	it('C) TOP PERCENT and parameterized TOP belong to their own SELECT', function () {
		assert.deepStrictEqual(
			[
				column('SELECT TOP 50 PERCENT a FROM A UNION ALL SELECT a FROM B'),
				column('SELECT TOP ? a FROM A UNION ALL SELECT a FROM B', [1]),
				column('SELECT TOP ($lim) a FROM A UNION ALL SELECT a FROM B', {lim: 1}),
			],
			[
				[3, 9, 8, 2],
				[3, 9, 8, 2],
				[3, 9, 8, 2],
			]
		);
	});

	it('D) A trailing LIMIT or FETCH still applies to the whole set operation', function () {
		assert.deepStrictEqual(
			[
				column('SELECT a FROM A UNION ALL SELECT a FROM B LIMIT 1'),
				column('SELECT TOP 1 a FROM A UNION ALL SELECT a FROM B LIMIT 1'),
				column('SELECT TOP 50 PERCENT a FROM A UNION ALL SELECT a FROM B LIMIT 2'),
				column(
					'SELECT TOP 1 a FROM A UNION ALL SELECT a FROM B OFFSET 1 ROWS FETCH NEXT 2 ROWS ONLY'
				),
			],
			[[3], [3], [3, 9], [9, 8]]
		);
	});

	it('E) A final ORDER BY keeps the existing whole-result TOP behaviour', function () {
		assert.deepStrictEqual(
			[
				column('SELECT a FROM A UNION ALL SELECT a FROM B ORDER BY a'),
				column('SELECT TOP 1 a FROM A UNION ALL SELECT a FROM B ORDER BY a'),
			],
			[[1, 2, 2, 3, 8, 9], [1]]
		);
	});
});
