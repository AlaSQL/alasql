if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3145'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - UPDATE reads an uncorrelated subquery in WHERE before the first row changes`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	it('A) Scalar subquery over the updated table', function () {
		alasql('CREATE TABLE s (b INT); INSERT INTO s VALUES (1),(2),(3),(4)');
		alasql('UPDATE s SET b = 10 WHERE b >= (SELECT MAX(b) FROM s) - 2');
		assert.deepStrictEqual(alasql('SELECT COLUMN b FROM s'), [1, 10, 10, 10]);
	});

	it('B) EXISTS subquery over the updated table', function () {
		alasql('CREATE TABLE e (b INT); INSERT INTO e VALUES (1),(2),(3)');
		alasql('UPDATE e SET b = 0 WHERE EXISTS (SELECT 1 FROM e WHERE b = 1)');
		assert.deepStrictEqual(alasql('SELECT COLUMN b FROM e'), [0, 0, 0]);
	});

	it('C) IN subquery over another table still works', function () {
		alasql('CREATE TABLE c (b INT); INSERT INTO c VALUES (1),(2),(3)');
		alasql('CREATE TABLE k (v INT); INSERT INTO k VALUES (2),(3)');
		alasql('UPDATE c SET b = b + 10 WHERE b IN (SELECT v FROM k)');
		assert.deepStrictEqual(alasql('SELECT COLUMN b FROM c'), [1, 12, 13]);
	});

	it('D) The subqueries in WHERE and in SET see the same table', function () {
		alasql('CREATE TABLE d (b INT); INSERT INTO d VALUES (1),(2),(3)');
		alasql('UPDATE d SET b = (SELECT MAX(b) FROM d) WHERE b < (SELECT MAX(b) FROM d)');
		assert.deepStrictEqual(alasql('SELECT COLUMN b FROM d'), [3, 3, 3]);
	});

	it('E) An INSERT in the WHERE still runs per row', function () {
		alasql('CREATE TABLE f (b INT); INSERT INTO f VALUES (1),(2)');
		alasql('CREATE TABLE g (v INT)');
		assert.strictEqual(alasql('UPDATE f SET b = 5 WHERE b = (INSERT INTO g VALUES (7))'), 1);
		assert.deepStrictEqual(alasql('SELECT COLUMN b FROM f'), [5, 2]);
		assert.deepStrictEqual(alasql('SELECT COLUMN v FROM g'), [7, 7]);
	});
});
