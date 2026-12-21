if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
	var {compileToJS} = require('../dist/precompile');
}

let testId = '3261';

describe('Test ' + testId + ' - ORDER BY position with overlapping aliases', function () {
	before(function () {
		alasql('CREATE DATABASE test' + testId);
		alasql('USE test' + testId);
		alasql('CREATE TABLE T (a INT, b INT)');
		alasql('INSERT INTO T VALUES (1,30),(3,10),(2,20)');
	});

	after(function () {
		alasql('DROP DATABASE test' + testId);
	});

	it('A) A later alias shadows the source name of the first column', function () {
		assert.deepStrictEqual(alasql('SELECT a AS x, b AS a FROM T ORDER BY 1'), [
			{x: 1, a: 30},
			{x: 2, a: 20},
			{x: 3, a: 10},
		]);
	});

	it('B) Swapped aliases sort by the requested position in either direction', function () {
		const sql = 'SELECT a AS b, b AS a FROM T ORDER BY ';
		const rows = [
			{b: 1, a: 30},
			{b: 2, a: 20},
			{b: 3, a: 10},
		];
		assert.deepStrictEqual(
			[alasql(sql + '1'), alasql(sql + '2'), alasql(sql + '2 DESC')],
			[rows, rows.slice().reverse(), rows]
		);
	});

	it('C) A position in a grouped query refers to the projected column', function () {
		assert.deepStrictEqual(alasql('SELECT a AS x, MAX(b) AS a FROM T GROUP BY T.a ORDER BY 1'), [
			{x: 1, a: 30},
			{x: 2, a: 20},
			{x: 3, a: 10},
		]);
	});

	it('D) An explicit alias still refers to the column with that output name', function () {
		assert.deepStrictEqual(alasql('SELECT a AS x, b AS a FROM T ORDER BY a'), [
			{x: 3, a: 10},
			{x: 2, a: 20},
			{x: 1, a: 30},
		]);
	});

	it('E) A later column can overwrite the selected alias in the output row', function () {
		const sql = 'SELECT a AS x, a, b AS x FROM T';
		const rows = [
			{x: 30, a: 1},
			{x: 20, a: 2},
			{x: 10, a: 3},
		];
		assert.deepStrictEqual(alasql(sql + ' ORDER BY 1'), rows);
		assert.deepStrictEqual(alasql(sql + ' GROUP BY T.a, T.b ORDER BY 1'), rows);
	});

	it('F) A star can overwrite the selected alias in the output row', function () {
		assert.deepStrictEqual(alasql('SELECT a AS b, * FROM T ORDER BY 1'), [
			{b: 30, a: 1},
			{b: 20, a: 2},
			{b: 10, a: 3},
		]);
	});

	it('G) A trailing star with unrelated columns does not affect the position', function () {
		const sql = 'SELECT a AS x, b AS a, U.* FROM T CROSS JOIN (SELECT 5 AS z) AS U';
		assert.deepStrictEqual(alasql(sql + ' ORDER BY 1 LIMIT 1'), [{x: 1, a: 30, z: 5}]);
	});

	it('H) compileToJS still sorts source rows for a grouped query', function () {
		const sql = 'SELECT a AS x, MAX(b) AS a FROM ? AS T GROUP BY T.a ORDER BY 1';
		const run = new Function('return ' + compileToJS(sql))().bind(alasql);
		const rows = [
			{a: 1, b: 30},
			{a: 3, b: 10},
			{a: 2, b: 20},
		];
		assert.deepStrictEqual(run([rows]), [rows[0], rows[2], rows[1]]);
	});
});
