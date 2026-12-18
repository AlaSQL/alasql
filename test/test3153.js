if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3153'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - column REFERENCES p(code) checks the named column`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	it('A) Column REFERENCES to a UNIQUE column of a table with a primary key', function () {
		let res = [];
		res.push(alasql('CREATE TABLE p3 (id INT PRIMARY KEY, code INT UNIQUE)'));
		res.push(alasql('INSERT INTO p3 VALUES (1, 70)'));
		res.push(alasql('CREATE TABLE d3 (v INT REFERENCES p3(code))'));
		res.push(alasql('INSERT INTO d3 VALUES (70)'));
		assert.throws(
			() => alasql('INSERT INTO d3 VALUES (1)'),
			/Foreign key "1" not found in table "p3"/
		);
		res.push(alasql('SELECT * FROM d3'));
		res.push(alasql.databases['test' + testId].tables.d3.xcolumns.v.foreignkey);
		assert.deepStrictEqual(res, [1, 1, 1, 1, [{v: 70}], {tableid: 'p3', columnid: 'code'}]);
	});

	it('B) Table FOREIGN KEY to a UNIQUE column of a table with a primary key', function () {
		let res = [];
		res.push(alasql('CREATE TABLE p4 (id INT PRIMARY KEY, code INT UNIQUE)'));
		res.push(alasql('INSERT INTO p4 VALUES (1, 70)'));
		res.push(alasql('CREATE TABLE d4 (v INT, FOREIGN KEY (v) REFERENCES p4(code))'));
		res.push(alasql('INSERT INTO d4 VALUES (70)'));
		assert.throws(
			() => alasql('INSERT INTO d4 VALUES (1)'),
			/Foreign key "1" not found in table "p4"/
		);
		res.push(alasql('SELECT * FROM d4'));
		assert.deepStrictEqual(res, [1, 1, 1, 1, [{v: 70}]]);
	});

	it('C) Column REFERENCES to the primary key column still uses it', function () {
		let res = [];
		res.push(alasql('CREATE TABLE p5 (id INT PRIMARY KEY, code INT UNIQUE)'));
		res.push(alasql('INSERT INTO p5 VALUES (1, 70)'));
		res.push(alasql('CREATE TABLE d5 (v INT REFERENCES p5(id))'));
		res.push(alasql('INSERT INTO d5 VALUES (1)'));
		assert.throws(
			() => alasql('INSERT INTO d5 VALUES (70)'),
			/Foreign key "70" not found in table "p5"/
		);
		res.push(alasql('SELECT * FROM d5'));
		assert.deepStrictEqual(res, [1, 1, 1, 1, [{v: 1}]]);
	});

	it('D) A UNIQUE column that changes, and a UNIQUE key of two columns', function () {
		let res = [];
		alasql('CREATE TABLE p6 (id INT PRIMARY KEY, code INT UNIQUE, a INT, b INT, UNIQUE (a, b))');
		alasql('INSERT INTO p6 VALUES (1, 70, 1, 2), (2, 80, 3, 4)');
		alasql('CREATE TABLE d6 (v INT REFERENCES p6(code))');
		alasql('CREATE TABLE e6 (x INT, y INT, FOREIGN KEY (x, y) REFERENCES p6(a, b))');
		alasql('UPDATE p6 SET code = 71 WHERE id = 1');
		alasql('DELETE FROM p6 WHERE id = 2');
		// The index of the UNIQUE key finds 71 and (1, 2). Only a value it misses is searched for
		let data = alasql.databases['test' + testId].tables.p6.data;
		let searches = 0;
		data.some = function (fn) {
			searches++;
			return Array.prototype.some.call(this, fn);
		};
		res.push(alasql('INSERT INTO d6 VALUES (71)'));
		assert.throws(() => alasql('INSERT INTO d6 VALUES (70)'), /Foreign key "70" not found/);
		assert.throws(() => alasql('INSERT INTO d6 VALUES (80)'), /Foreign key "80" not found/);
		res.push(alasql('INSERT INTO e6 VALUES (1, 2)'), searches);
		assert.throws(() => alasql('INSERT INTO e6 VALUES (3, 4)'), /Foreign key/);
		assert.throws(() => alasql('INSERT INTO e6 VALUES (2, 1)'), /Foreign key/);
		assert.deepStrictEqual(res, [1, 1, 2]);
	});

	it('E) Rows set directly as data are found', function () {
		alasql('CREATE TABLE p7 (id INT PRIMARY KEY, code INT UNIQUE)');
		alasql('CREATE TABLE d7 (v INT REFERENCES p7(code))');
		alasql.databases['test' + testId].tables.p7.data = [{id: 1, code: 70}];
		assert.deepStrictEqual(alasql('INSERT INTO d7 VALUES (70)'), 1);
	});
});
