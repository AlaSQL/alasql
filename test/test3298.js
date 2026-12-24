if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3298'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - the error of a table FOREIGN KEY names the table after RENAME TO`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
		alasql('CREATE TABLE p (id INT, u INT, PRIMARY KEY (id, u))');
		alasql('INSERT INTO p VALUES (1, 1)');
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	// Runs each statement and gives its result or its error
	function run(statements) {
		return statements.map(function (sql) {
			try {
				return alasql(sql);
			} catch (err) {
				return err.message;
			}
		});
	}

	it('A) INSERT and UPDATE name the new table, also after a second RENAME TO', function () {
		const res = run([
			'CREATE TABLE a1 (x INT, y INT, FOREIGN KEY (x, y) REFERENCES p (id, u))',
			'INSERT INTO a1 VALUES (1, NULL)',
			'ALTER TABLE a1 RENAME TO a2',
			'INSERT INTO a2 VALUES (1, NULL)',
			'INSERT INTO a2 VALUES (1, 1)',
			'UPDATE a2 SET y = NULL',
			'ALTER TABLE a2 RENAME TO a3',
			'INSERT INTO a3 VALUES (1, NULL)',
			'SELECT * FROM a3',
		]);
		assert.deepStrictEqual(res, [
			1,
			'Invalid foreign key on table a1',
			1,
			'Invalid foreign key on table a2',
			1,
			'Invalid foreign key on table a2',
			1,
			'Invalid foreign key on table a3',
			[{x: 1, y: 1}],
		]);
	});

	it('B) A new table with the old name has its own name in the error', function () {
		const res = run([
			'CREATE TABLE b1 (x INT, y INT, FOREIGN KEY (x, y) REFERENCES p (id, u))',
			'ALTER TABLE b1 RENAME TO b2',
			'CREATE TABLE b1 (x INT, y INT, FOREIGN KEY (x, y) REFERENCES p (id, u))',
			'INSERT INTO b1 VALUES (1, NULL)',
			'INSERT INTO b2 VALUES (1, NULL)',
		]);
		assert.deepStrictEqual(res, [
			1,
			1,
			1,
			'Invalid foreign key on table b1',
			'Invalid foreign key on table b2',
		]);
	});
});
