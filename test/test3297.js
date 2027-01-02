if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3297'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - a failed CREATE TABLE leaves no table`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	// The statement throws and leaves the tables and indexes of the database as they were
	function fails(sql, error) {
		const db = alasql.databases['test' + testId];
		const state = () => [Object.keys(db.tables), {...db.indices}];
		const before = state();
		assert.throws(() => alasql(sql), error);
		assert.deepStrictEqual(state(), before);
	}

	it('A) The name is free for a new table', function () {
		fails('CREATE TABLE a (a INT UNIQUE, PRIMARY KEY (a), PRIMARY KEY (a))', {
			message: 'Primary key already exists',
		});
		const res = [
			alasql('CREATE TABLE IF NOT EXISTS a (a INT UNIQUE)'),
			alasql('INSERT INTO a VALUES (1)'),
		];
		assert.throws(() => alasql('INSERT INTO a VALUES (1)'), /already exists in unique index/);
		res.push(alasql('SELECT * FROM a'));
		assert.deepStrictEqual(res, [1, 1, [{a: 1}]]);
	});

	it('B) A foreign key that cannot be made', function () {
		alasql('CREATE TABLE nokey (a INT)');
		alasql('CREATE TABLE twokeys (a INT, b INT, PRIMARY KEY (a, b))');
		const noKey = {message: 'FOREIGN KEY allowed only to tables with PRIMARY KEYs'};
		fails('CREATE TABLE b (a INT REFERENCES nokey)', noKey);
		fails('CREATE TABLE b (a INT, FOREIGN KEY (a) REFERENCES nokey)', noKey);
		fails('CREATE TABLE b (a INT, FOREIGN KEY (a) REFERENCES twokeys)', {
			message: 'Invalid foreign key on table b',
		});
		fails('CREATE TABLE b (a INT REFERENCES missing)', Error);
	});

	it('C) The indexes of the statement, also one with the name of another index', function () {
		alasql('CREATE TABLE c1 (a INT, INDEX c1a (a))');
		fails('CREATE TABLE c2 (a INT, INDEX c1a (a), INDEX c2a (a), FOREIGN KEY (a) REFERENCES c1)', {
			message: 'FOREIGN KEY allowed only to tables with PRIMARY KEYs',
		});
	});

	it('D) A foreign key to the primary key of the table itself', function () {
		const res = [
			alasql('CREATE TABLE d (id INT PRIMARY KEY, up INT, FOREIGN KEY (up) REFERENCES d)'),
			alasql('INSERT INTO d VALUES (1, NULL), (2, 1)'),
		];
		assert.throws(() => alasql('INSERT INTO d VALUES (3, 9)'), /Foreign key "9" not found/);
		assert.deepStrictEqual(res, [1, 2]);
	});
});
