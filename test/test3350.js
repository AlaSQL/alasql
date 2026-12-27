if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3350'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - a foreign key text does not find an empty key column`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	it('A) The text undefined and a parent row without a value in the UNIQUE column', function () {
		let res = [];
		res.push(alasql('CREATE TABLE p (id INT PRIMARY KEY, u STRING UNIQUE)'));
		res.push(alasql('INSERT INTO p (id) VALUES (1)'));
		res.push(alasql('CREATE TABLE c (v STRING REFERENCES p(u))'));
		assert.throws(
			() => alasql("INSERT INTO c VALUES ('undefined')"),
			/Foreign key "undefined" not found in table "p"/
		);
		res.push(alasql('SELECT * FROM c'));
		assert.deepStrictEqual(res, [1, 1, 1, []]);
	});

	it('B) The text null and a parent row with NULL in the UNIQUE column', function () {
		let res = [];
		res.push(alasql('CREATE TABLE pb (id INT PRIMARY KEY, u STRING UNIQUE)'));
		res.push(alasql('INSERT INTO pb SELECT * FROM ?', [[{id: 2, u: null}]]));
		res.push(alasql('CREATE TABLE cb (v STRING REFERENCES pb(u))'));
		for (const text of ['null', 'undefined']) {
			assert.throws(
				() => alasql('INSERT INTO cb VALUES (?)', [text]),
				new RegExp('Foreign key "' + text + '" not found in table "pb"')
			);
		}
		res.push(alasql('SELECT * FROM cb'));
		assert.deepStrictEqual(res, [1, 1, 1, []]);
	});

	it('C) A key of two columns with an empty column', function () {
		let res = [];
		res.push(alasql('CREATE TABLE pc (id INT PRIMARY KEY, a STRING, b STRING, UNIQUE (a, b))'));
		res.push(alasql('INSERT INTO pc (id, a) VALUES (1, "k")'));
		res.push(alasql('INSERT INTO pc SELECT * FROM ?', [[{id: 2, a: 'n', b: null}]]));
		res.push(
			alasql('CREATE TABLE cc (x STRING, y STRING, FOREIGN KEY (x, y) REFERENCES pc (a, b))')
		);
		assert.throws(
			() => alasql('INSERT INTO cc VALUES ("k", "undefined")'),
			/Foreign key "k, undefined" not found in table "pc"/
		);
		assert.throws(
			() => alasql('INSERT INTO cc VALUES ("n", "null")'),
			/Foreign key "n, null" not found in table "pc"/
		);
		res.push(alasql('SELECT * FROM cc'));
		assert.deepStrictEqual(res, [1, 1, 1, 1, []]);
	});

	it('D) A parent row that holds the text itself is found', function () {
		let res = [];
		res.push(alasql('CREATE TABLE pd (id INT PRIMARY KEY, u STRING UNIQUE)'));
		res.push(alasql('INSERT INTO pd VALUES (1, "undefined"), (2, "null"), (3, "x")'));
		res.push(alasql('CREATE TABLE cd (v STRING REFERENCES pd(u))'));
		res.push(alasql('INSERT INTO cd VALUES ("undefined"), ("null"), ("x")'));
		assert.throws(
			() => alasql('INSERT INTO cd VALUES ("y")'),
			/Foreign key "y" not found in table "pd"/
		);
		res.push(alasql('SELECT * FROM cd'));
		assert.deepStrictEqual(res, [1, 3, 1, 3, [{v: 'undefined'}, {v: 'null'}, {v: 'x'}]]);
	});

	it('E) A foreign key without a value is not looked up', function () {
		let res = [];
		res.push(alasql('CREATE TABLE pe (id INT PRIMARY KEY, u STRING UNIQUE)'));
		res.push(alasql('INSERT INTO pe (id) VALUES (1)'));
		res.push(alasql('CREATE TABLE ce (n INT, v STRING REFERENCES pe(u))'));
		res.push(alasql('INSERT INTO ce (n) VALUES (1)'));
		res.push(alasql('INSERT INTO ce VALUES (2, NULL)'));
		res.push(alasql('SELECT * FROM ce'));
		assert.deepStrictEqual(res, [
			1,
			1,
			1,
			1,
			1,
			[
				{n: 1, v: undefined},
				{n: 2, v: undefined},
			],
		]);
	});

	it('F) An empty PRIMARY KEY column is not found either', function () {
		let res = [];
		res.push(alasql('CREATE TABLE pf (id STRING PRIMARY KEY, a INT)'));
		res.push(alasql('INSERT INTO pf (a) VALUES (1)'));
		res.push(alasql('CREATE TABLE cf (v STRING REFERENCES pf(id))'));
		assert.throws(
			() => alasql("INSERT INTO cf VALUES ('undefined')"),
			/Foreign key "undefined" not found in table "pf"/
		);
		res.push(alasql('CREATE TABLE pf2 (a STRING, b STRING, PRIMARY KEY (a, b))'));
		res.push(alasql('INSERT INTO pf2 (a) VALUES ("k")'));
		res.push(alasql('INSERT INTO pf2 VALUES ("k", "undefined2")'));
		res.push(
			alasql('CREATE TABLE cf2 (x STRING, y STRING, FOREIGN KEY (x, y) REFERENCES pf2 (a, b))')
		);
		assert.throws(
			() => alasql('INSERT INTO cf2 VALUES ("k", "undefined")'),
			/Foreign key "k, undefined" not found in table "pf2"/
		);
		res.push(alasql('INSERT INTO cf2 VALUES ("k", "undefined2")'));
		res.push(alasql('SELECT * FROM cf2'));
		assert.deepStrictEqual(res, [1, 1, 1, 1, 1, 1, 1, 1, [{x: 'k', y: 'undefined2'}]]);
	});
});
