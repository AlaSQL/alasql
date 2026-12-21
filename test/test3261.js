if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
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
		assert.deepStrictEqual([alasql(sql + '1'), alasql(sql + '2 DESC')], [rows, rows]);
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
});
