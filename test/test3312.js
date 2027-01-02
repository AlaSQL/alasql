if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3312';

describe(`Test ${testId} - DELETE without WHERE runs the DELETE triggers`, function () {
	const calls = [];

	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
		alasql.fn.hit3312 = r => {
			calls.push(r.a);
		};
	});

	after(function () {
		alasql('drop database test' + testId);
		delete alasql.fn.hit3312;
	});

	beforeEach(function () {
		calls.length = 0;
	});

	it('A) AFTER DELETE runs for each row', function () {
		let res = [];
		res.push(alasql('CREATE TABLE one (a INT)'));
		res.push(alasql('INSERT INTO one VALUES (1), (2)'));
		res.push(alasql('CREATE TRIGGER tr_one AFTER DELETE ON one CALL hit3312()'));
		res.push(alasql('DELETE FROM one'));
		res.push(alasql('SELECT * FROM one'));
		res.push(calls.slice());
		assert.deepStrictEqual(res, [1, 2, 1, 2, [], [1, 2]]);
	});

	it('B) BEFORE DELETE and INSTEAD OF DELETE run for each row', function () {
		let res = [];
		res.push(alasql('CREATE TABLE two (a INT)'));
		res.push(alasql('INSERT INTO two VALUES (1), (2)'));
		res.push(alasql('CREATE TRIGGER tr_two BEFORE DELETE ON two CALL hit3312()'));
		res.push(alasql('DELETE FROM two'));
		res.push(calls.slice());

		res.push(alasql('CREATE TABLE three (a INT)'));
		res.push(alasql('INSERT INTO three VALUES (3), (4)'));
		res.push(alasql('CREATE TRIGGER tr_three INSTEAD OF DELETE ON three CALL hit3312()'));
		alasql('DELETE FROM three');
		res.push(calls.slice());
		assert.deepStrictEqual(res, [1, 2, 1, 2, [1, 2], 1, 2, 1, [1, 2, 3, 4]]);
	});

	it('C) The triggers run the same with and without a WHERE that matches every row', function () {
		let res = [];
		alasql('CREATE TABLE four (a INT PRIMARY KEY)');
		alasql('CREATE TRIGGER tr_four AFTER DELETE ON four CALL hit3312()');

		alasql('INSERT INTO four VALUES (1), (2), (3)');
		res.push(alasql('DELETE FROM four WHERE a > 0'));
		res.push(calls.splice(0));

		alasql('INSERT INTO four VALUES (1), (2), (3)');
		res.push(alasql('DELETE FROM four OUTPUT *'));
		res.push(calls.splice(0));

		// The keys are free again
		res.push(alasql('INSERT INTO four VALUES (1), (2)'));
		assert.deepStrictEqual(res, [3, [1, 2, 3], [{a: 1}, {a: 2}, {a: 3}], [1, 2, 3], 2]);
	});

	it('D) A dropped trigger does not run, and a table without triggers is emptied', function () {
		let res = [];
		res.push(alasql('CREATE TABLE five (a INT PRIMARY KEY)'));
		res.push(alasql('INSERT INTO five VALUES (1), (2)'));
		res.push(alasql('CREATE TRIGGER tr_five AFTER DELETE ON five CALL hit3312()'));
		res.push(alasql('DROP TRIGGER tr_five'));
		res.push(alasql('DELETE FROM five'));
		res.push(calls.slice());
		res.push(alasql('INSERT INTO five VALUES (1)'));
		res.push(alasql('SELECT * FROM five'));
		assert.deepStrictEqual(res, [1, 2, 1, 1, 2, [], 1, [{a: 1}]]);
	});

	it('E) In a batch of statements', function () {
		let res = [];
		alasql('CREATE TABLE six (a INT)');
		alasql('INSERT INTO six VALUES (1), (2)');
		alasql('CREATE TRIGGER tr_six AFTER DELETE ON six CALL hit3312()');
		res.push(alasql('DELETE FROM six; SELECT COUNT(*) AS n FROM six'));
		res.push(calls.slice());
		assert.deepStrictEqual(res, [
			[2, [{n: 0}]],
			[1, 2],
		]);
	});
});
