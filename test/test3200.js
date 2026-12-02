if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3200';

describe(`Test ${testId} - IN and NOT IN subqueries in a WHILE condition are read in every round`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	beforeEach(function () {
		alasql('DROP TABLE IF EXISTS w');
		alasql('CREATE TABLE w (x INT)');
		alasql('SET @n = 0');
	});

	it('A) IN (SELECT ...) is false once the loop deletes the row', function () {
		alasql('INSERT INTO w VALUES (1),(2),(3)');
		alasql(
			'WHILE 1 IN (SELECT x FROM w) BEGIN DELETE FROM w WHERE x = 1; SET @n = @n + 1; IF @n > 5 BREAK; END'
		);
		assert.strictEqual(alasql('SELECT VALUE @n'), 1);
	});

	it('B) NOT IN (SELECT ...) is false once the loop inserts the row', function () {
		alasql(
			'WHILE 1 NOT IN (SELECT x FROM w) BEGIN INSERT INTO w VALUES (1); SET @n = @n + 1; IF @n > 5 BREAK; END'
		);
		assert.strictEqual(alasql('SELECT VALUE @n'), 1);
		assert.strictEqual(alasql('SELECT VALUE COUNT(*) FROM w'), 1);
	});

	it('C) IN (SELECT ...) sees each row the loop deletes', function () {
		alasql('INSERT INTO w VALUES (1),(2),(3)');
		alasql(
			'WHILE 3 IN (SELECT x FROM w) BEGIN DELETE FROM w WHERE x = @n + 1; SET @n = @n + 1; IF @n > 5 BREAK; END'
		);
		assert.strictEqual(alasql('SELECT VALUE @n'), 3);
		assert.strictEqual(alasql('SELECT VALUE COUNT(*) FROM w'), 0);
	});

	it('D) IN (SELECT ...) in an asynchronous WHILE', async function () {
		alasql('INSERT INTO w VALUES (1),(2),(3)');
		await alasql.promise(
			'WHILE 1 IN (SELECT x FROM w) BEGIN DELETE FROM w WHERE x = 1; SET @n = @n + 1; IF @n > 5 BREAK; END'
		);
		assert.strictEqual(alasql('SELECT VALUE @n'), 1);
	});
});
