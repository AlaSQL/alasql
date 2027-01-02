if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3309';

describe(`Test ${testId} - a row that a BEFORE or INSTEAD OF trigger stops is not counted`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
		alasql.fn.stopit3309 = () => false;
		alasql.fn.take3309 = () => {};
		// Stops the rows with an odd a. For UPDATE the first argument is the row as it was
		alasql.fn.stopodd3309 = r => r.a % 2 === 0;
	});

	after(function () {
		alasql('drop database test' + testId);
		delete alasql.fn.stopit3309;
		delete alasql.fn.take3309;
		delete alasql.fn.stopodd3309;
	});

	it('A) INSERT with a BEFORE INSERT trigger that returns false', function () {
		let res = [];
		res.push(alasql('CREATE TABLE one (a INT)'));
		res.push(alasql('CREATE TRIGGER tr_one BEFORE INSERT ON one CALL stopit3309()'));
		res.push(alasql('INSERT INTO one VALUES (1), (2)'));
		res.push(alasql('INSERT INTO one VALUES (3) OUTPUT *'));
		res.push(alasql('INSERT INTO one SELECT * FROM ?', [[{a: 4}, {a: 5}]]));
		res.push(alasql('SELECT * FROM one'));
		assert.deepStrictEqual(res, [1, 1, 0, [], 0, []]);
	});

	it('B) INSERT with an INSTEAD OF INSERT trigger', function () {
		let res = [];
		res.push(alasql('CREATE TABLE two (a INT)'));
		res.push(alasql('CREATE TRIGGER tr_two INSTEAD OF INSERT ON two CALL take3309()'));
		res.push(alasql('INSERT INTO two VALUES (1), (2)'));
		res.push(alasql('INSERT INTO two VALUES (3) OUTPUT *'));
		res.push(alasql('SELECT * FROM two'));
		assert.deepStrictEqual(res, [1, 1, 0, [], []]);
	});

	it('C) Only the rows a trigger lets through are counted and output', function () {
		let res = [];
		res.push(alasql('CREATE TABLE three (a INT)'));
		res.push(alasql('CREATE TRIGGER tr_three BEFORE INSERT ON three CALL stopodd3309()'));
		res.push(alasql('INSERT INTO three VALUES (1), (2), (3), (4)'));
		res.push(alasql('INSERT INTO three VALUES (5), (6) OUTPUT *'));
		res.push(alasql('SELECT * FROM three ORDER BY a'));
		assert.deepStrictEqual(res, [1, 1, 2, [{a: 6}], [{a: 2}, {a: 4}, {a: 6}]]);
	});

	it('D) UPDATE with a BEFORE UPDATE trigger that returns false', function () {
		let res = [];
		res.push(alasql('CREATE TABLE four (a INT, b INT)'));
		res.push(alasql('INSERT INTO four VALUES (1, 0), (2, 0), (3, 0)'));
		res.push(alasql('CREATE TRIGGER tr_four BEFORE UPDATE ON four CALL stopodd3309()'));
		res.push(alasql('UPDATE four SET b = 1'));
		res.push(alasql('UPDATE four SET b = 2 OUTPUT *'));
		res.push(alasql('SELECT * FROM four ORDER BY a'));
		assert.deepStrictEqual(res, [
			1,
			3,
			1,
			1,
			[{a: 2, b: 2}],
			[
				{a: 1, b: 0},
				{a: 2, b: 2},
				{a: 3, b: 0},
			],
		]);
	});

	it('E) UPDATE with an INSTEAD OF UPDATE trigger', function () {
		let res = [];
		res.push(alasql('CREATE TABLE five (a INT)'));
		res.push(alasql('INSERT INTO five VALUES (1), (2)'));
		res.push(alasql('CREATE TRIGGER tr_five INSTEAD OF UPDATE ON five CALL take3309()'));
		res.push(alasql('UPDATE five SET a = 9'));
		res.push(alasql('SELECT * FROM five ORDER BY a'));
		assert.deepStrictEqual(res, [1, 2, 1, 0, [{a: 1}, {a: 2}]]);
	});

	it('F) A trigger that does not stop the row leaves the count as it was', function () {
		let res = [];
		res.push(alasql('CREATE TABLE six (a INT)'));
		res.push(alasql('CREATE TRIGGER tr_six_i BEFORE INSERT ON six CALL take3309()'));
		res.push(alasql('CREATE TRIGGER tr_six_u BEFORE UPDATE ON six CALL take3309()'));
		res.push(alasql('INSERT INTO six VALUES (1), (2)'));
		res.push(alasql('UPDATE six SET a = a + 1'));
		assert.deepStrictEqual(res, [1, 1, 1, 2, 2]);
	});
});
