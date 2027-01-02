if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3441';

describe(`Test ${testId} - UNIQUE column allows multiple NULL values`, function () {
	before(function () {
		alasql('CREATE DATABASE test' + testId);
		alasql('USE test' + testId);
	});

	after(function () {
		alasql('DROP DATABASE test' + testId);
	});

	it('A) Allows multiple NULLs and omitted values in a UNIQUE column', function () {
		alasql('CREATE TABLE t1 (a STRING UNIQUE, b INT)');
		assert.strictEqual(alasql('INSERT INTO t1 VALUES (NULL, 1)'), 1);
		assert.strictEqual(alasql('INSERT INTO t1 VALUES (NULL, 2)'), 1);
		assert.strictEqual(alasql('INSERT INTO t1 (b) VALUES (3)'), 1);
		assert.strictEqual(alasql('INSERT INTO t1 (b) VALUES (4)'), 1);
		assert.strictEqual(alasql('INSERT INTO t1 VALUES ("x", 5)'), 1);
		assert.throws(() => alasql('INSERT INTO t1 VALUES ("x", 6)'), /already exists in unique index/);
		assert.deepStrictEqual(alasql('SELECT b FROM t1 ORDER BY b'), [
			{b: 1},
			{b: 2},
			{b: 3},
			{b: 4},
			{b: 5},
		]);
	});

	it('B) Does not confuse literal strings "null" and "undefined" with NULL', function () {
		alasql('CREATE TABLE t2 (a STRING UNIQUE, b INT)');
		assert.strictEqual(alasql('INSERT INTO t2 VALUES (NULL, 1)'), 1);
		assert.strictEqual(alasql('INSERT INTO t2 (b) VALUES (2)'), 1);
		assert.strictEqual(alasql('INSERT INTO t2 VALUES ("null", 3)'), 1);
		assert.throws(
			() => alasql('INSERT INTO t2 VALUES ("null", 4)'),
			/already exists in unique index/
		);
		assert.strictEqual(alasql('INSERT INTO t2 VALUES ("undefined", 5)'), 1);
		assert.throws(
			() => alasql('INSERT INTO t2 VALUES ("undefined", 6)'),
			/already exists in unique index/
		);
		assert.strictEqual(alasql('INSERT INTO t2 VALUES ("", 7)'), 1);
		assert.throws(() => alasql('INSERT INTO t2 VALUES ("", 8)'), /already exists in unique index/);
	});

	it('C) Allows NULLs in composite UNIQUE constraints while rejecting duplicate non-NULLs', function () {
		alasql('CREATE TABLE t3 (a STRING, b STRING, c INT, UNIQUE (a, b))');
		assert.strictEqual(alasql('INSERT INTO t3 VALUES (NULL, "1", 1)'), 1);
		assert.strictEqual(alasql('INSERT INTO t3 VALUES (NULL, "1", 2)'), 1);
		assert.strictEqual(alasql('INSERT INTO t3 VALUES ("1", NULL, 3)'), 1);
		assert.strictEqual(alasql('INSERT INTO t3 VALUES ("1", NULL, 4)'), 1);
		assert.strictEqual(alasql('INSERT INTO t3 VALUES (NULL, NULL, 5)'), 1);
		assert.strictEqual(alasql('INSERT INTO t3 VALUES (NULL, NULL, 6)'), 1);
		assert.strictEqual(alasql('INSERT INTO t3 (b, c) VALUES ("2", 7)'), 1);
		assert.strictEqual(alasql('INSERT INTO t3 (b, c) VALUES ("2", 8)'), 1);
		assert.strictEqual(alasql('INSERT INTO t3 VALUES ("1", "2", 9)'), 1);
		assert.throws(
			() => alasql('INSERT INTO t3 VALUES ("1", "2", 10)'),
			/already exists in unique index/
		);
		assert.strictEqual(alasql('SELECT COUNT(*) AS cnt FROM t3')[0].cnt, 9);
	});

	it('D) Supports UPDATE and DELETE on rows with NULL in a UNIQUE column', function () {
		alasql('CREATE TABLE t4 (id INT PRIMARY KEY, a STRING UNIQUE)');
		alasql('INSERT INTO t4 VALUES (1, NULL), (2, NULL), (3, "x")');

		// Updating a non-NULL row to NULL should succeed even when NULL rows already exist
		assert.strictEqual(alasql('UPDATE t4 SET a = NULL WHERE id = 3'), 1);
		// Old value "x" is now free again
		assert.strictEqual(alasql('INSERT INTO t4 VALUES (4, "x")'), 1);
		// Updating a NULL row to an existing non-NULL value must fail
		assert.throws(() => alasql('UPDATE t4 SET a = "x" WHERE id = 1'), /Record already exists/);
		// Updating a NULL row to a fresh non-NULL value succeeds and indexes it
		assert.strictEqual(alasql('UPDATE t4 SET a = "y" WHERE id = 1'), 1);
		assert.throws(() => alasql('INSERT INTO t4 VALUES (5, "y")'), /already exists in unique index/);
		// Deleting NULL rows must not fail unique index maintenance
		assert.strictEqual(alasql('DELETE FROM t4 WHERE a IS NULL'), 2);
		assert.deepStrictEqual(alasql('SELECT id, a FROM t4 ORDER BY id'), [
			{id: 1, a: 'y'},
			{id: 4, a: 'x'},
		]);
	});

	it('E) Allows CREATE UNIQUE INDEX on tables with multiple NULLs', function () {
		alasql('CREATE TABLE t5 (a STRING, b INT)');
		alasql('INSERT INTO t5 VALUES (NULL, 1), (NULL, 2), ("x", 3)');
		assert.strictEqual(alasql('CREATE UNIQUE INDEX idx_t5_a ON t5 (a)'), 1);
		assert.strictEqual(alasql('INSERT INTO t5 VALUES (NULL, 4)'), 1);
		assert.throws(() => alasql('INSERT INTO t5 VALUES ("x", 5)'), /already exists in unique index/);
		assert.strictEqual(alasql('DELETE FROM t5 WHERE b = 2'), 1);
		assert.strictEqual(alasql('SELECT COUNT(*) AS cnt FROM t5')[0].cnt, 3);
	});
});
