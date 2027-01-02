if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3325'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - row triggers run in the database of their table`, function () {
	const a = 'test' + testId + 'a';
	const b = 'test' + testId + 'b';

	// t is a table of b, made while a was in use
	beforeEach(function () {
		alasql(`CREATE DATABASE ${a}; CREATE DATABASE ${b}`);
		alasql(`CREATE TABLE ${a}.log (x STRING); CREATE TABLE ${b}.log (x STRING)`);
		alasql(`USE ${a}`);
		alasql(`CREATE TABLE ${b}.t (v INT)`);
		alasql(`USE ${b}`);
	});

	afterEach(function () {
		alasql(`DROP DATABASE ${a}; DROP DATABASE ${b}`);
	});

	const log = db => alasql(`COLUMN OF SELECT x FROM ${db}.log`);
	const addTrigger = event =>
		alasql(
			`CREATE TRIGGER ${event.replace(/ /g, '_')} ${event} ON t INSERT INTO log VALUES ('${event}')`
		);

	it('A) BEFORE and AFTER triggers of INSERT, UPDATE and DELETE', function () {
		const events = [
			'BEFORE INSERT',
			'AFTER INSERT',
			'BEFORE UPDATE',
			'AFTER UPDATE',
			'BEFORE DELETE',
			'AFTER DELETE',
		];
		events.forEach(addTrigger);
		alasql('INSERT INTO t VALUES (1)');
		alasql('UPDATE t SET v = 2');
		alasql('DELETE FROM t WHERE v = 2');
		assert.deepStrictEqual(log(a), []);
		assert.deepStrictEqual(log(b), events);
	});

	it('B) INSTEAD OF triggers of INSERT, UPDATE and DELETE', function () {
		alasql('INSERT INTO t VALUES (1)');
		const events = ['INSTEAD OF INSERT', 'INSTEAD OF UPDATE', 'INSTEAD OF DELETE'];
		events.forEach(addTrigger);
		alasql('INSERT INTO t VALUES (2)');
		alasql('UPDATE t SET v = 3');
		alasql('DELETE FROM t WHERE v = 1');
		assert.deepStrictEqual(log(a), []);
		assert.deepStrictEqual(log(b), events);
	});

	it('C) statements that run while another database is in use', function () {
		const events = ['AFTER INSERT', 'AFTER UPDATE', 'AFTER DELETE'];
		events.forEach(addTrigger);
		alasql(`USE ${a}`);
		alasql(`INSERT INTO ${b}.t VALUES (1)`);
		alasql(`UPDATE ${b}.t SET v = 2`);
		alasql(`DELETE FROM ${b}.t WHERE v = 2`);
		assert.deepStrictEqual(log(a), []);
		assert.deepStrictEqual(log(b), events);
	});
});
