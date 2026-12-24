if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3296'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - the key of an index on an expression does not write the global y`, function () {
	let hadY, oldY;

	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	beforeEach(function () {
		hadY = 'y' in globalThis;
		oldY = globalThis.y;
		globalThis.y = 'untouched';
	});

	afterEach(function () {
		if (hadY) globalThis.y = oldY;
		else delete globalThis.y;
	});

	// Runs each statement and gives its result, or its error, with the global y after it
	function run(statements) {
		return statements.map(function (sql) {
			let res;
			try {
				res = alasql(sql);
			} catch (err) {
				res = err.message;
			}
			return [res, globalThis.y];
		});
	}

	it('A) CREATE UNIQUE INDEX, and the statements that use its key', function () {
		const res = run([
			'CREATE TABLE one (a INT, b INT)',
			'INSERT INTO one VALUES (1, 2)',
			'CREATE UNIQUE INDEX ix1 ON one (a + b)',
			'INSERT INTO one VALUES (5, 6)',
			'INSERT INTO one VALUES (2, 1)',
			'UPDATE one SET b = 7 WHERE a = 5',
			'DELETE FROM one WHERE a = 1',
			'SELECT * FROM one',
		]);
		assert.deepStrictEqual(res, [
			[1, 'untouched'],
			[1, 'untouched'],
			[1, 'untouched'],
			[1, 'untouched'],
			['Cannot insert record, because it already exists in unique index', 'untouched'],
			[1, 'untouched'],
			[1, 'untouched'],
			[[{a: 5, b: 7}], 'untouched'],
		]);
	});

	it('B) CREATE INDEX, and an INSERT that adds to the index', function () {
		const res = run([
			'CREATE TABLE two (a INT, b INT)',
			'INSERT INTO two VALUES (1, 2)',
			'CREATE INDEX ix2 ON two (a + b)',
			'INSERT INTO two VALUES (5, 6)',
			'SELECT * FROM two',
		]);
		assert.deepStrictEqual(res, [
			[1, 'untouched'],
			[1, 'untouched'],
			[1, 'untouched'],
			[1, 'untouched'],
			[
				[
					{a: 1, b: 2},
					{a: 5, b: 6},
				],
				'untouched',
			],
		]);
	});

	it('C) UNIQUE in CREATE TABLE', function () {
		const res = run([
			'CREATE TABLE three (a INT, b INT, UNIQUE (a + b))',
			'INSERT INTO three VALUES (1, 2)',
			'INSERT INTO three VALUES (2, 1)',
		]);
		assert.deepStrictEqual(res, [
			[1, 'untouched'],
			[1, 'untouched'],
			['Cannot insert record, because it already exists in unique index', 'untouched'],
		]);
	});
});
