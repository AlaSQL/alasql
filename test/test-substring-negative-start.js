if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('SUBSTRING with a start of zero or below', function () {
	it('keeps the 4.x result by default', function () {
		assert.strictEqual(alasql("SELECT VALUE SUBSTRING('abcdef', 0, 3)"), 'f');
		assert.strictEqual(alasql("SELECT VALUE SUBSTRING('abcdef', -1, 3)"), 'ef');
		assert.strictEqual(alasql("SELECT VALUE SUBSTRING('abcdef', -2)"), 'def');
		assert.strictEqual(alasql("SELECT VALUE SUBSTRING('abcdef', 2, 3)"), 'bcd');
	});

	// The rules can only be set on the source, which a browser does not load
	if (typeof exports !== 'object') return;
	const {withRules} = require('./lib/rules');
	const mysql = expression =>
		withRules({substring: 'mysql'}, source => source('SELECT VALUE ' + expression));

	it('mysql: a start of 0 gives an empty string', function () {
		assert.strictEqual(mysql("SUBSTRING('abcdef', 0, 3)"), '');
		assert.strictEqual(mysql("SUBSTRING('abcdef', 0)"), '');
		assert.strictEqual(mysql("SUBSTRING('abcdef', '0', 3)"), '');
	});

	it('mysql: a negative start counts from the end', function () {
		assert.strictEqual(mysql("SUBSTRING('abcdef', -1, 3)"), 'f');
		assert.strictEqual(mysql("SUBSTRING('abcdef', -2, 3)"), 'ef');
		assert.strictEqual(mysql("SUBSTRING('abcdef', -2)"), 'ef');
		assert.strictEqual(mysql("SUBSTRING('abcdef', -6)"), 'abcdef');
		assert.strictEqual(mysql("SUBSTRING('abcdef', '-2', 1)"), 'e');
	});

	it('mysql: a negative start past the beginning gives an empty string', function () {
		assert.strictEqual(mysql("SUBSTRING('abcdef', -7, 3)"), '');
		assert.strictEqual(mysql("SUBSTRING('abcdef', -10, 3)"), '');
		assert.strictEqual(mysql("SUBSTRING('abcdef', -7)"), '');
	});

	it('mysql: a positive start does not change', function () {
		assert.strictEqual(mysql("SUBSTRING('abcdef', 1, 3)"), 'abc');
		assert.strictEqual(mysql("SUBSTRING('abcdef', 2, 3)"), 'bcd');
		assert.strictEqual(mysql("SUBSTRING('abcdef', 4)"), 'def');
	});

	it('mysql: the start and the length can be expressions on columns', function () {
		const rows = [
			{s: 'abcdef', p: -1, l: 1},
			{s: 'abcdef', p: 1, l: 2},
			{s: 'abcdef', p: 3, l: 2},
		];
		const sql = 'SELECT COLUMN SUBSTRING(s, p - 1, l + 1) FROM ?';
		const res = withRules({substring: 'mysql'}, source => source(sql, [rows]));
		assert.deepStrictEqual(res, ['ef', '', 'bcd']);
	});

	it('mysql: SUBSTR and MID follow the same rule', function () {
		assert.strictEqual(mysql("SUBSTR('abcdef', 0, 3)"), '');
		assert.strictEqual(mysql("MID('abcdef', -2, 3)"), 'ef');
	});
});
