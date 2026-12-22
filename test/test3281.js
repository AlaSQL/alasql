if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3281'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - INSERT OR REPLACE with keys held by several rows`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	it('A) A primary key and a unique key held by two rows', function () {
		let res = [];
		res.push(alasql('CREATE TABLE a (id INT PRIMARY KEY, u INT UNIQUE, v INT)'));
		res.push(alasql('INSERT INTO a VALUES (1, 10, 0), (2, 20, 0), (3, 30, 0)'));
		res.push(alasql('INSERT OR REPLACE INTO a VALUES (1, 20, 9)'));
		res.push(alasql('SELECT * FROM a ORDER BY id'));
		assert.deepStrictEqual(res, [
			1,
			3,
			1,
			[
				{id: 1, u: 20, v: 9},
				{id: 3, u: 30, v: 0},
			],
		]);
	});

	it('B) Two unique keys held by two rows', function () {
		let res = [];
		res.push(alasql('CREATE TABLE b (id INT, u INT UNIQUE, w INT UNIQUE, v INT)'));
		res.push(alasql('INSERT INTO b VALUES (1, 10, 100, 0), (2, 20, 200, 0)'));
		res.push(alasql('INSERT OR REPLACE INTO b VALUES (3, 10, 200, 9)'));
		res.push(alasql('SELECT * FROM b'));
		assert.deepStrictEqual(res, [1, 2, 1, [{id: 3, u: 10, w: 200, v: 9}]]);
	});

	it('C) The other keys of the replaced rows are free, and the keys of the new row are taken', function () {
		alasql('CREATE TABLE c (id INT PRIMARY KEY, u INT UNIQUE, w INT UNIQUE)');
		alasql('INSERT INTO c VALUES (1, 10, 100), (2, 20, 200), (3, 30, 300)');
		assert.strictEqual(alasql('INSERT OR REPLACE INTO c VALUES (1, 20, 300)'), 1);
		assert.deepStrictEqual(alasql('SELECT * FROM c'), [{id: 1, u: 20, w: 300}]);

		assert.throws(() => alasql('INSERT INTO c VALUES (1, 11, 111)'), /primary key index/);
		assert.throws(() => alasql('INSERT INTO c VALUES (4, 20, 111)'), /unique index/);
		assert.throws(() => alasql('INSERT INTO c VALUES (4, 11, 300)'), /unique index/);

		assert.strictEqual(alasql('INSERT INTO c VALUES (2, 10, 200), (3, 30, 100)'), 2);
		assert.strictEqual(alasql('DELETE FROM c WHERE id = 1'), 1);
		assert.strictEqual(alasql('INSERT INTO c VALUES (1, 20, 300)'), 1);
	});

	it('D) INSERT OR REPLACE from a SELECT', function () {
		alasql('CREATE TABLE d (id INT PRIMARY KEY, u INT UNIQUE)');
		alasql('INSERT INTO d VALUES (1, 10), (2, 20), (3, 30), (4, 40)');
		const rows = [
			{id: 1, u: 20},
			{id: 3, u: 40},
		];
		assert.strictEqual(alasql('INSERT OR REPLACE INTO d SELECT * FROM ?', [rows]), 2);
		assert.deepStrictEqual(alasql('SELECT * FROM d ORDER BY id'), rows);
	});

	it('E) A row that violates a CHECK replaces nothing', function () {
		alasql('CREATE TABLE e (id INT PRIMARY KEY, u INT UNIQUE, v INT, CHECK (v < 5))');
		alasql('INSERT INTO e VALUES (1, 10, 0), (2, 20, 0)');
		assert.throws(() => alasql('INSERT OR REPLACE INTO e VALUES (1, 20, 9)'), /CHECK/);
		assert.deepStrictEqual(alasql('SELECT * FROM e ORDER BY id'), [
			{id: 1, u: 10, v: 0},
			{id: 2, u: 20, v: 0},
		]);
	});

	it('F) The replaced rows leave an index that is not unique', function () {
		alasql('CREATE TABLE f (id INT PRIMARY KEY, u INT UNIQUE, v INT)');
		alasql('CREATE INDEX fv ON f (v)');
		alasql('INSERT INTO f VALUES (1, 10, 7), (2, 20, 8), (3, 30, 8)');
		alasql('INSERT OR REPLACE INTO f VALUES (1, 20, 9)');
		const index = alasql.tables.f.indices[alasql.tables.f.inddefs.fv.hh];
		assert.deepStrictEqual(index, {8: [{id: 3, u: 30, v: 8}], 9: [{id: 1, u: 20, v: 9}]});
	});

	it('G) Rows with the same key in an array that replaced table.data', function () {
		alasql('CREATE TABLE g (id INT PRIMARY KEY, u INT UNIQUE)');
		alasql.tables.g.data = [
			{id: 1, u: 10},
			{id: 1, u: 20},
			{id: 3, u: 30},
		];
		assert.strictEqual(alasql('INSERT OR REPLACE INTO g VALUES (1, 10)'), 1);
		assert.deepStrictEqual(alasql('SELECT * FROM g ORDER BY id'), [
			{id: 1, u: 10},
			{id: 3, u: 30},
		]);
		assert.strictEqual(alasql('INSERT INTO g VALUES (2, 20)'), 1);
	});

	it('H) A row that only shares a NULL with the new row is not removed', function () {
		alasql('CREATE TABLE h (id INT PRIMARY KEY, u INT UNIQUE, s STRING UNIQUE)');
		alasql("INSERT INTO h VALUES (1, 10, 'a'), (2, NULL, 'b'), (3, 30, NULL)");
		const rows = alasql('SELECT * FROM h');
		assert.throws(
			() => alasql("INSERT OR REPLACE INTO h VALUES (1, NULL, 'c')"),
			/Record already exists/
		);
		assert.throws(
			() => alasql('INSERT OR REPLACE INTO h VALUES (1, 11, NULL)'),
			/Record already exists/
		);
		assert.deepStrictEqual(alasql('SELECT * FROM h'), rows);
	});
});
