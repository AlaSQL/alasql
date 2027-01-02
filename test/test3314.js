if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3314';

describe(`Test ${testId} - alasql.inserted is set back when a trigger stops the insert`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
		alasql.fn.stopit3314 = () => false;
		alasql.fn.seen3314 = () => {};
	});

	after(function () {
		alasql('drop database test' + testId);
		delete alasql.fn.stopit3314;
		delete alasql.fn.seen3314;
		alasql.inserted = undefined;
	});

	beforeEach(function () {
		alasql.inserted = undefined;
	});

	it('A) A BEFORE INSERT trigger that returns false', function () {
		alasql('CREATE TABLE one (a INT)');
		alasql('CREATE TRIGGER tr_one BEFORE INSERT ON one CALL stopit3314()');
		alasql('INSERT INTO one VALUES (5)');
		assert.deepStrictEqual(alasql.inserted, undefined);
	});

	it('B) An INSTEAD OF INSERT trigger', function () {
		alasql('CREATE TABLE two (a INT)');
		alasql('CREATE TRIGGER tr_two INSTEAD OF INSERT ON two CALL seen3314()');
		alasql('INSERT INTO two VALUES (5)');
		assert.deepStrictEqual(alasql.inserted, undefined);
	});

	it('C) The value from before the INSERT comes back, not undefined', function () {
		alasql('CREATE TABLE three (a INT)');
		alasql('CREATE TRIGGER tr_three BEFORE INSERT ON three CALL stopit3314()');
		const outer = [{a: 'outer'}];
		alasql.inserted = outer;
		alasql('INSERT INTO three VALUES (5), (6)');
		assert.strictEqual(alasql.inserted, outer);
	});

	it('D) A trigger still reads the row in alasql.inserted while it runs', function () {
		alasql('CREATE TABLE four (a INT)');
		const during = [];
		alasql.fn.read3314 = () => {
			during.push(alasql.inserted[0].a);
			return false;
		};
		alasql('CREATE TRIGGER tr_four BEFORE INSERT ON four CALL read3314()');
		alasql('INSERT INTO four VALUES (7), (8)');
		delete alasql.fn.read3314;
		assert.deepStrictEqual([during, alasql.inserted], [[7, 8], undefined]);
	});
});
