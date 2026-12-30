if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 2598', function () {
	it('SUBSTRING follows SQLite behavior', function () {
		assert.strictEqual(alasql('SELECT VALUE SUBSTRING("abcdef", 1, 3)'), 'abc');
		assert.strictEqual(alasql('SELECT VALUE SUBSTRING("abcdef", 0, 3)'), 'ab');
		assert.strictEqual(alasql('SELECT VALUE SUBSTRING("abcdef", -1, 3)'), 'f');
		assert.strictEqual(alasql('SELECT VALUE SUBSTRING("abcdef", -2)'), 'ef');
		assert.strictEqual(alasql('SELECT VALUE SUBSTRING("abcdef", -2, 1)'), 'e');
		assert.strictEqual(alasql('SELECT VALUE SUBSTRING("abcdef", -7, 3)'), 'ab');
		assert.strictEqual(alasql('SELECT VALUE SUBSTRING(12345, 2, 2)'), '23');
		assert.strictEqual(alasql('SELECT VALUE SUBSTRING("abcdef", 3, -2)'), 'ab');
		assert.strictEqual(alasql('SELECT VALUE SUBSTRING("abcdef", 1, -2)'), '');
		assert.strictEqual(alasql('SELECT VALUE SUBSTRING("abcdef", 0, -2)'), '');
		assert.strictEqual(alasql('SELECT VALUE SUBSTRING("abcdef", -1, -2)'), 'de');
		assert.strictEqual(alasql('SELECT VALUE SUBSTRING("abcdef", -7, -2)'), '');
		assert.strictEqual(alasql('SELECT VALUE SUBSTRING("abcdef", 8, -2)'), 'f');
	});

	it('SUBSTRING supports SQL-standard syntax', function () {
		assert.strictEqual(alasql('SELECT VALUE SUBSTRING("abcdef" FROM 2 FOR 3)'), 'bcd');
		assert.strictEqual(alasql('SELECT VALUE SUBSTRING("abcdef" FROM 2)'), 'bcdef');
		assert.strictEqual(alasql('SELECT VALUE SUBSTRING("abcdef" FROM 0 FOR 3)'), 'ab');
		assert.strictEqual(alasql('SELECT VALUE SUBSTRING("abcdef" FROM -1 FOR 3)'), 'f');
	});

	it('SUBSTRING can be used as a column alias', function () {
		assert.strictEqual(alasql('SELECT 1 AS substring')[0].substring, 1);
	});

	it('SUBSTR and MID use the same behavior', function () {
		assert.strictEqual(alasql('SELECT VALUE SUBSTR("abcdef", 0, 3)'), 'ab');
		assert.strictEqual(alasql('SELECT VALUE MID("abcdef", -2, 1)'), 'e');
	});

	it('SUBSTRING handles NULL parameters', function () {
		assert.strictEqual(alasql('SELECT VALUE SUBSTRING(?, 1, 3)', [null]), undefined);
		assert.strictEqual(alasql('SELECT VALUE SUBSTRING("abcdef", ?, 3)', [null]), undefined);
		assert.strictEqual(alasql('SELECT VALUE SUBSTRING("abcdef", 1, ?)', [null]), undefined);
	});

	it('SUBSTRING preserves MySQL behavior', function () {
		var originalMysql = alasql.options.mysql;
		var originalSqlite = alasql.options.sqlite;

		alasql.options.mysql = true;
		alasql.options.sqlite = false;

		try {
			assert.strictEqual(alasql('SELECT VALUE SUBSTRING("abcdef", 1, 3)'), 'abc');
			assert.strictEqual(alasql('SELECT VALUE SUBSTRING("abcdef", 0, 3)'), '');
			assert.strictEqual(alasql('SELECT VALUE SUBSTRING("abcdef", -1, 3)'), 'f');
			assert.strictEqual(alasql('SELECT VALUE SUBSTRING("abcdef", -2)'), 'ef');
			assert.strictEqual(alasql('SELECT VALUE SUBSTRING("abcdef", -2, 1)'), 'e');
			assert.strictEqual(alasql('SELECT VALUE SUBSTRING("abcdef", -7, 3)'), '');
			assert.strictEqual(alasql('SELECT VALUE SUBSTRING("abcdef", 3, -2)'), '');
		} finally {
			alasql.options.mysql = originalMysql;
			alasql.options.sqlite = originalSqlite;
		}
	});
});
