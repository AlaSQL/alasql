if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3194';

describe(`Test ${testId} - REMOVE and PIVOT in a FROM subquery`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
		alasql('CREATE TABLE A (a INT, b STRING)');
		alasql('INSERT INTO A VALUES (3,"x"),(1,"y"),(2,"z")');
		alasql('CREATE TABLE U (id INT, x INT, y INT)');
		alasql('INSERT INTO U VALUES (1,10,20)');
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	it('A) REMOVE COLUMN in a FROM subquery', function () {
		var res = alasql('SELECT * FROM (SELECT * REMOVE COLUMN b FROM A LIMIT 1)');
		assert.deepStrictEqual(res, [{a: 3}]);
	});

	it('B) Plain REMOVE COLUMN still removes the column', function () {
		var res = alasql('SELECT * REMOVE COLUMN b FROM A LIMIT 1');
		assert.deepStrictEqual(res, [{a: 3}]);
	});

	it('C) REMOVE COLUMNS LIKE in a FROM subquery', function () {
		var res = alasql('SELECT * FROM (SELECT * REMOVE COLUMNS LIKE "b%" FROM A LIMIT 1)');
		assert.deepStrictEqual(res, [{a: 3}]);
	});

	it('D) PIVOT in a FROM subquery', function () {
		var res = alasql('SELECT * FROM (SELECT * FROM A PIVOT (SUM(a) FOR b)) q');
		assert.deepStrictEqual(res, [{x: 3, y: 1, z: 2}]);
	});

	it('E) UNPIVOT in a FROM subquery', function () {
		var res = alasql('SELECT * FROM (SELECT * FROM U UNPIVOT (amount FOR label IN (x,y))) q');
		assert.deepStrictEqual(res, [
			{id: 1, label: 'x', amount: 10},
			{id: 1, label: 'y', amount: 20},
		]);
	});

	it('F) PIVOT in a joined subquery', function () {
		var res = alasql(
			'SELECT * FROM (SELECT 1 AS id) k JOIN ' +
				'(SELECT * FROM A PIVOT (SUM(a) FOR b)) q ON k.id = 1'
		);
		assert.deepStrictEqual(res, [{id: 1, x: 3, y: 1, z: 2}]);
	});
});
