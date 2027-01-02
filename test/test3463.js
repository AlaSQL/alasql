if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 3463 - REPLACE INTO and INSERT OR REPLACE with SELECT', function () {
	before(function () {
		alasql('CREATE DATABASE test3463');
		alasql('USE test3463');
	});

	after(function () {
		alasql('DROP DATABASE test3463');
		alasql('USE alasql');
	});

	function run(table, statement) {
		alasql('CREATE TABLE ' + table + ' (a INT PRIMARY KEY, b STRING)');
		alasql('INSERT INTO ' + table + " VALUES (1, 'old'), (2, 'kept')");
		alasql(statement);
		return alasql('SELECT * FROM ' + table + ' ORDER BY a');
	}

	const expected = [
		{a: 1, b: 'new'},
		{a: 2, b: 'kept'},
	];

	it('A) REPLACE INTO ... SELECT', function () {
		assert.deepStrictEqual(run('a', "REPLACE INTO a SELECT 1 AS a, 'new' AS b"), expected);
	});

	it('B) REPLACE INTO with a column list and SELECT', function () {
		assert.deepStrictEqual(run('b', "REPLACE INTO b (a, b) SELECT 1 AS a, 'new' AS b"), expected);
	});

	it('C) INSERT OR REPLACE with a column list and SELECT', function () {
		assert.deepStrictEqual(
			run('c', "INSERT OR REPLACE INTO c (b, a) SELECT 'new' AS b, 1 AS a"),
			expected
		);
	});
});
