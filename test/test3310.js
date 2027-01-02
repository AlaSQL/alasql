if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3310';

describe(`Test ${testId} - a BEFORE or INSTEAD OF DELETE trigger that stops a row keeps it`, function () {
	const seen = [];

	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
		alasql.fn.stopit3310 = () => false;
		alasql.fn.take3310 = () => {};
		alasql.fn.stopodd3310 = r => r.a % 2 === 0;
		alasql.fn.after3310 = r => {
			seen.push(r.a);
		};
	});

	after(function () {
		alasql('drop database test' + testId);
		delete alasql.fn.stopit3310;
		delete alasql.fn.take3310;
		delete alasql.fn.stopodd3310;
		delete alasql.fn.after3310;
	});

	it('A) A BEFORE DELETE trigger that returns false', function () {
		let res = [];
		res.push(alasql('CREATE TABLE one (a INT)'));
		res.push(alasql('INSERT INTO one VALUES (1), (2)'));
		res.push(alasql('CREATE TRIGGER tr_one BEFORE DELETE ON one CALL stopit3310()'));
		res.push(alasql('DELETE FROM one WHERE a = 1'));
		res.push(alasql('SELECT * FROM one'));
		assert.deepStrictEqual(res, [1, 2, 1, 0, [{a: 1}, {a: 2}]]);
	});

	it('B) An INSTEAD OF DELETE trigger', function () {
		let res = [];
		res.push(alasql('CREATE TABLE two (a INT)'));
		res.push(alasql('INSERT INTO two VALUES (1), (2)'));
		res.push(alasql('CREATE TRIGGER tr_two INSTEAD OF DELETE ON two CALL take3310()'));
		res.push(alasql('DELETE FROM two WHERE a > 0'));
		res.push(alasql('SELECT * FROM two'));
		assert.deepStrictEqual(res, [1, 2, 1, 0, [{a: 1}, {a: 2}]]);
	});

	it('C) Only the rows that are deleted are counted, output and given to AFTER DELETE', function () {
		seen.length = 0;
		let res = [];
		res.push(alasql('CREATE TABLE three (a INT)'));
		res.push(alasql('INSERT INTO three VALUES (1), (2), (3), (4)'));
		res.push(alasql('CREATE TRIGGER tr_three_b BEFORE DELETE ON three CALL stopodd3310()'));
		res.push(alasql('CREATE TRIGGER tr_three_a AFTER DELETE ON three CALL after3310()'));
		res.push(alasql('DELETE FROM three WHERE a < 3'));
		res.push(alasql('DELETE FROM three WHERE a >= 3 OUTPUT *'));
		res.push(alasql('SELECT * FROM three ORDER BY a'));
		res.push(seen.slice());
		assert.deepStrictEqual(res, [1, 4, 1, 1, 1, [{a: 4}], [{a: 1}, {a: 3}], [2, 4]]);
	});

	it('D) The kept row is still found by its key, and its key stays taken', function () {
		let res = [];
		res.push(alasql('CREATE TABLE four (a INT PRIMARY KEY, b INT)'));
		res.push(alasql('INSERT INTO four VALUES (1, 10), (2, 20)'));
		res.push(alasql('CREATE TRIGGER tr_four BEFORE DELETE ON four CALL stopit3310()'));
		res.push(alasql('DELETE FROM four WHERE a = 1'));
		res.push(alasql('SELECT * FROM four WHERE a = 1'));
		let err;
		try {
			alasql('INSERT INTO four VALUES (1, 11)');
		} catch (e) {
			err = e.message;
		}
		res.push(err);
		assert.deepStrictEqual(res, [
			1,
			2,
			1,
			0,
			[{a: 1, b: 10}],
			'Cannot insert record, because it already exists in primary key index',
		]);
	});

	it('E) A trigger that does not stop the row lets DELETE remove it', function () {
		let res = [];
		res.push(alasql('CREATE TABLE five (a INT)'));
		res.push(alasql('INSERT INTO five VALUES (1), (2)'));
		res.push(alasql('CREATE TRIGGER tr_five BEFORE DELETE ON five CALL take3310()'));
		res.push(alasql('DELETE FROM five WHERE a = 1'));
		res.push(alasql('SELECT * FROM five'));
		assert.deepStrictEqual(res, [1, 2, 1, 1, [{a: 2}]]);
	});
});
