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
});
