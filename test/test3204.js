if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3204';

describe(`Test ${testId} - CASE in table function arguments in FROM and JOIN`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	it('A) Searched CASE in second argument of RANGE in FROM', function () {
		const res = alasql('SELECT COLUMN _ FROM RANGE(1, CASE WHEN 1 = 1 THEN 3 ELSE 2 END)');
		assert.deepStrictEqual(res, [1, 2, 3]);
	});

	it('B) Simple CASE with operand in first argument of RANGE in FROM', function () {
		const res = alasql('SELECT COLUMN _ FROM RANGE(CASE 1 WHEN 1 THEN 2 ELSE 1 END, 4)');
		assert.deepStrictEqual(res, [2, 3, 4]);
	});

	it('C) CASE with parameter in RANGE in FROM', function () {
		const res = alasql('SELECT COLUMN _ FROM RANGE(1, CASE WHEN ? = 1 THEN 3 ELSE 2 END)', [0]);
		assert.deepStrictEqual(res, [1, 2]);
	});

	it('D) CASE in table function argument in JOIN', function () {
		const res = alasql(
			'SELECT a._ AS a, b._ AS b FROM RANGE(1, 2) AS a JOIN RANGE(1, CASE WHEN 1 = 1 THEN 2 ELSE 1 END) AS b ON a._ = b._'
		);
		assert.deepStrictEqual(res, [
			{a: 1, b: 1},
			{a: 2, b: 2},
		]);
	});
});
