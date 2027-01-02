if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 2802 - adjacent string literals', function () {
	before(function () {
		alasql('CREATE DATABASE test2802');
		alasql('USE test2802');
	});

	after(function () {
		alasql('DROP DATABASE test2802');
	});

	it('A) Join parts before AS, including empty strings and escaped quotes', function () {
		assert.deepStrictEqual(alasql("SELECT 'abc'\n  'def' AS s, 'can''t' '' ' wait' AS t"), [
			{s: 'abcdef', t: "can't wait"},
		]);
	});

	it('B) Insert several parts as one value', function () {
		alasql('CREATE TABLE t (s VARCHAR(10))');
		alasql("INSERT INTO t VALUES ('abc' 'def'), ('x'\r\n'y'\n'z')");
		assert.deepStrictEqual(alasql('SELECT * FROM t'), [{s: 'abcdef'}, {s: 'xyz'}]);
	});

	it('C) Join literals on either side of a comparison', function () {
		assert.deepStrictEqual(alasql("SELECT 1 AS n WHERE 'a' 'bc' = 'ab' 'c'"), [{n: 1}]);
		assert.deepStrictEqual(alasql("SELECT 1 AS n WHERE 'a' 'bc' = 'ab' 'x'"), []);
	});

	it('D) Keep a quoted column alias when the query already accepts it', function () {
		assert.deepStrictEqual(alasql("SELECT 'abc' 'def'"), [{def: 'abc'}]);
		assert.deepStrictEqual(alasql("SELECT 'a' || 'b' 'label', 'c' 'd' AS combined"), [
			{label: 'ab', combined: 'cd'},
		]);
	});

	it('E) Reject an incomplete string or an extra part after an alias', function () {
		assert.throws(() => alasql.parse("SELECT 'abc' 'unfinished"));
		assert.throws(() => alasql.parse("SELECT 'abc' AS 'name' 'extra'"));
	});

	it('F) Keep escapes within their own part', function () {
		assert.deepStrictEqual(alasql("SELECT '\\\\' '''abc' AS s"), [{s: "\\\\'abc"}]);
	});
});
