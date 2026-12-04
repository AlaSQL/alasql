if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '696'; // INSERT INTO t VALUES ? with an array of records inserts each record

describe(`Test ${testId} - INSERT VALUES ? with an array of records`, function () {
	before(function () {
		alasql(`CREATE DATABASE test${testId}; USE test${testId}`);
	});

	after(function () {
		alasql(`DROP DATABASE test${testId}`);
	});

	it('A) Inserts each record of the array', function () {
		alasql('CREATE TABLE one (a INT, b STRING)');
		var rows = [];
		for (var i = 0; i < 50; i++) rows.push({a: i, b: 'x' + i});
		var res = alasql('INSERT INTO one VALUES ?', [rows]);
		assert.strictEqual(res, 50);
		assert.strictEqual(alasql('SELECT VALUE COUNT(*) FROM one'), 50);
		assert.deepStrictEqual(alasql('SELECT * FROM one WHERE a = 7'), [{a: 7, b: 'x7'}]);
	});

	it('B) Works on a table without columns and with a primary key', function () {
		alasql('CREATE TABLE two');
		assert.strictEqual(alasql('INSERT INTO two VALUES ?', [[{a: 1}, {a: 2}, {a: 3}]]), 3);
		assert.deepStrictEqual(alasql('SELECT * FROM two'), [{a: 1}, {a: 2}, {a: 3}]);

		alasql('CREATE TABLE three (a INT PRIMARY KEY)');
		assert.strictEqual(alasql('INSERT INTO three VALUES ?', [[{a: 1}, {a: 2}]]), 2);
		assert.deepStrictEqual(alasql('SELECT * FROM three'), [{a: 1}, {a: 2}]);
	});

	it('C) A single record and mixed lists still work', function () {
		alasql('CREATE TABLE four (a INT)');
		assert.strictEqual(alasql('INSERT INTO four VALUES ?', [{a: 1}]), 1);
		assert.strictEqual(alasql('INSERT INTO four VALUES ?,?', [[{a: 2}, {a: 3}], {a: 4}]), 3);
		assert.strictEqual(alasql('INSERT INTO four VALUES ?', [[]]), 0);
		assert.deepStrictEqual(alasql('SELECT COLUMN a FROM four'), [1, 2, 3, 4]);
	});

	it('D) OUTPUT returns every inserted record', function () {
		alasql('CREATE TABLE five (a INT)');
		var res = alasql('INSERT INTO five VALUES ? OUTPUT INSERTED.*', [[{a: 1}, {a: 2}]]);
		assert.deepStrictEqual(res, [{a: 1}, {a: 2}]);
	});
});
