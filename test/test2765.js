if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '2765'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - MATRIX with result columns that share a name`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
		alasql('CREATE TABLE a (c0 INT, c1 INT)');
		alasql('CREATE TABLE b (c0 INT, c1 INT)');
		alasql('INSERT INTO a VALUES (1, 2), (3, 4)');
		alasql('INSERT INTO b VALUES (1, 20), (5, 60)');
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	it('A) Each column of the select list keeps its value', function () {
		assert.deepStrictEqual(alasql('MATRIX OF SELECT 0 AS c, 27 AS c'), [[0, 27]]);
		assert.deepStrictEqual(alasql('SELECT MATRIX 0 AS c, 27 AS c, 3 AS d, 4 AS c'), [
			[0, 27, 3, 4],
		]);
		assert.deepStrictEqual(
			alasql('MATRIX OF SELECT a.c1, b.c1 FROM a LEFT JOIN b ON a.c0 = b.c0'),
			[
				[2, 20],
				[4, undefined],
			]
		);
	});

	it('B) Aggregates and grouped queries', function () {
		assert.deepStrictEqual(alasql('MATRIX OF SELECT COUNT(*) AS c, 43 AS c FROM a'), [[2, 43]]);
		assert.deepStrictEqual(
			alasql('MATRIX OF SELECT c0 AS c, SUM(c1) AS c FROM a GROUP BY c0 HAVING SUM(c1) > 2'),
			[[3, 4]]
		);
		assert.deepStrictEqual(
			alasql('MATRIX OF SELECT a.c1, b.c1, COUNT(*) AS n FROM a, b GROUP BY a.c1, b.c1'),
			[
				[2, 20, 1],
				[2, 60, 1],
				[4, 20, 1],
				[4, 60, 1],
			]
		);
		assert.deepStrictEqual(alasql('MATRIX OF SELECT c1, c1 FROM a GROUP BY c1'), [
			[2, 2],
			[4, 4],
		]);
	});

	it('C) SELECT * over tables that share column names', function () {
		const expected = [
			[1, 2, 1, 20],
			[3, 4, undefined, undefined],
		];
		assert.deepStrictEqual(
			alasql('MATRIX OF SELECT * FROM a LEFT JOIN b ON a.c0 = b.c0'),
			expected
		);
		assert.deepStrictEqual(
			alasql('MATRIX OF SELECT a.*, b.* FROM a LEFT JOIN b ON a.c0 = b.c0'),
			expected
		);
		assert.deepStrictEqual(alasql('MATRIX OF SELECT 8 AS c0, *, 9 AS c0 FROM a'), [
			[8, 1, 2, 9],
			[8, 3, 4, 9],
		]);
	});

	it('D) DISTINCT compares every column', function () {
		assert.deepStrictEqual(alasql('MATRIX OF SELECT DISTINCT c0 AS c, 1 AS c FROM a'), [
			[1, 1],
			[3, 1],
		]);
	});

	it('E) Set operations keep every column of each part', function () {
		assert.deepStrictEqual(
			alasql('MATRIX OF SELECT c0 AS c, 1 AS c FROM a UNION ALL SELECT 7 AS d, 8 AS d'),
			[
				[1, 1],
				[3, 1],
				[7, 8],
			]
		);
		assert.deepStrictEqual(
			alasql('MATRIX OF SELECT c0 AS c, 1 AS c FROM a EXCEPT SELECT 1 AS d, 1 AS d'),
			[[3, 1]]
		);
	});

	it('F) ORDER BY a shared name reads the last column of that name', function () {
		assert.deepStrictEqual(alasql('MATRIX OF SELECT 1 AS c, c0 AS c FROM a ORDER BY c DESC'), [
			[1, 3],
			[1, 1],
		]);
	});

	it('G) Rows as objects, also of a MATRIX read as a table, have one value for each name', function () {
		assert.deepStrictEqual(alasql('SELECT 0 AS c, 27 AS c'), [{c: 27}]);
		assert.deepStrictEqual(alasql('SELECT * FROM (MATRIX OF SELECT 0 AS c, 27 AS c)'), [{c: 27}]);
		alasql('CREATE VIEW v AS MATRIX OF SELECT 0 AS c, 27 AS c');
		assert.deepStrictEqual(alasql('SELECT * FROM v'), [{c: 27}]);
	});

	it('H) The statement can run again with other parameters', function () {
		const statement = alasql.compile('MATRIX OF SELECT ? AS c, ? AS c');
		assert.deepStrictEqual(statement([1, 2]), [[1, 2]]);
		assert.deepStrictEqual(statement([3, 4]), [[3, 4]]);
	});
});
