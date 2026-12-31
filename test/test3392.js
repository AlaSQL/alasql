if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

const testId = '3392';

describe(`Test ${testId} - INSERT VALUES row evaluation`, function () {
	before(function () {
		alasql('CREATE DATABASE test' + testId);
		alasql('USE test' + testId);
	});

	after(function () {
		alasql('USE alasql');
		alasql('DROP DATABASE test' + testId);
	});

	it('builds a fresh row each time a single tuple runs', function () {
		alasql('CREATE TABLE t (id INT, a INT, b STRING)');
		const sql = 'INSERT INTO t VALUES (?, ?, ?)';
		for (let i = 0; i < 3; i++) {
			assert.strictEqual(alasql(sql, [i, i % 2, 'x' + i]), 1);
		}
		assert.deepStrictEqual(alasql('SELECT * FROM t ORDER BY id'), [
			{id: 0, a: 0, b: 'x0'},
			{id: 1, a: 1, b: 'x1'},
			{id: 2, a: 0, b: 'x2'},
		]);
	});

	it('lets each tuple read the rows already inserted by the same statement', function () {
		alasql('CREATE TABLE counts (n INT)');
		assert.deepStrictEqual(
			alasql('INSERT INTO counts VALUES (0), ((SELECT COUNT(*) FROM counts)) OUTPUT *'),
			[{n: 0}, {n: 1}]
		);
	});

	it('allows a single VALUES parameter to supply more than one row', function () {
		alasql('CREATE TABLE records (n INT)');
		const rows = [{n: 1}, {n: 2}];
		assert.strictEqual(alasql('INSERT INTO records VALUES ?', [rows]), 2);
		assert.deepStrictEqual(alasql('SELECT * FROM records ORDER BY n'), rows);
	});
});
