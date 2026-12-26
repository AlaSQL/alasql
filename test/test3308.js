if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3308';

describe(`Test ${testId} - INSERT IGNORE with SELECT does not count the rows it skips`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	it('A) The count of INSERT IGNORE with SELECT is the count of INSERT IGNORE with VALUES', function () {
		let res = [];
		res.push(alasql('CREATE TABLE one (a INT PRIMARY KEY)'));
		res.push(alasql('INSERT INTO one VALUES (1)'));
		res.push(alasql('INSERT IGNORE INTO one SELECT * FROM ?', [[{a: 1}, {a: 2}]]));
		res.push(alasql('INSERT IGNORE INTO one VALUES (2), (3)'));
		res.push(alasql('SELECT * FROM one ORDER BY a'));
		assert.deepStrictEqual(res, [1, 1, 1, 1, [{a: 1}, {a: 2}, {a: 3}]]);
	});

	it('B) OUTPUT has only the rows that were inserted', function () {
		let res = [];
		res.push(alasql('CREATE TABLE two (a INT PRIMARY KEY, b INT)'));
		res.push(alasql('INSERT INTO two VALUES (1, 10)'));
		res.push(
			alasql('INSERT IGNORE INTO two SELECT * FROM ? OUTPUT *', [
				[
					{a: 1, b: 11},
					{a: 2, b: 20},
					{a: 2, b: 21},
				],
			])
		);
		res.push(alasql('SELECT * FROM two ORDER BY a'));
		assert.deepStrictEqual(res, [
			1,
			1,
			[{a: 2, b: 20}],
			[
				{a: 1, b: 10},
				{a: 2, b: 20},
			],
		]);
	});

	it('C) Every row skipped gives 0, and a unique key counts the same way', function () {
		let res = [];
		res.push(alasql('CREATE TABLE three (a INT, b INT UNIQUE)'));
		res.push(alasql('INSERT INTO three VALUES (1, 1), (2, 2)'));
		res.push(
			alasql('INSERT IGNORE INTO three SELECT * FROM ?', [
				[
					{a: 3, b: 1},
					{a: 4, b: 2},
				],
			])
		);
		res.push(
			alasql('INSERT IGNORE INTO three SELECT * FROM ?', [
				[
					{a: 5, b: 2},
					{a: 6, b: 3},
				],
			])
		);
		assert.deepStrictEqual(res, [1, 2, 0, 1]);
	});

	it('D) INSERT SELECT without IGNORE and with OR REPLACE count as before', function () {
		let res = [];
		res.push(alasql('CREATE TABLE four (a INT PRIMARY KEY, b INT)'));
		res.push(
			alasql('INSERT INTO four SELECT * FROM ?', [
				[
					{a: 1, b: 1},
					{a: 2, b: 2},
				],
			])
		);
		res.push(
			alasql('INSERT OR REPLACE INTO four SELECT * FROM ?', [
				[
					{a: 1, b: 9},
					{a: 3, b: 3},
				],
			])
		);
		res.push(alasql('SELECT * FROM four ORDER BY a'));
		assert.deepStrictEqual(res, [
			1,
			2,
			2,
			[
				{a: 1, b: 9},
				{a: 2, b: 2},
				{a: 3, b: 3},
			],
		]);
	});
});
