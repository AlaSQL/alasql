if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 3199 - ALL, ANY and SOME with a subquery in UPDATE and DELETE', function () {
	beforeEach(function () {
		alasql('CREATE DATABASE test3199; USE test3199');
		alasql('CREATE TABLE u (x INT); INSERT INTO u VALUES (1),(2)');
		alasql('CREATE TABLE t (a INT, b INT); INSERT INTO t VALUES (1,0),(2,0),(3,0)');
	});

	afterEach(function () {
		alasql('DROP DATABASE test3199');
	});

	it('1. UPDATE WHERE > ALL', function () {
		assert.strictEqual(alasql('UPDATE t SET b = 1 WHERE a > ALL (SELECT x FROM u)'), 1);
		assert.deepStrictEqual(alasql('SELECT COLUMN b FROM t'), [0, 0, 1]);
	});

	it('2. DELETE WHERE = ANY and = SOME', function () {
		assert.strictEqual(alasql('DELETE FROM t WHERE a = ANY (SELECT x FROM u)'), 2);
		assert.strictEqual(alasql('DELETE FROM t WHERE a > SOME (SELECT x FROM u)'), 1);
		assert.deepStrictEqual(alasql('SELECT COLUMN a FROM t'), []);
	});

	it('3. UPDATE SET with ALL', function () {
		alasql('UPDATE t SET b = a > ALL (SELECT x FROM u)');
		assert.deepStrictEqual(alasql('SELECT COLUMN b FROM t'), [false, false, true]);
	});

	it('4. ALL, ANY and SOME in an argument of a table function', function () {
		assert.deepStrictEqual(
			alasql('SELECT COLUMN _ FROM RANGE(1, 2 + (3 > ALL (SELECT x FROM u)))'),
			[1, 2, 3]
		);
		assert.deepStrictEqual(
			alasql(
				'SELECT COLUMN t.a FROM t JOIN RANGE(1, 1 + (2 = ANY (SELECT x FROM u))) AS r ON t.a = r._'
			),
			[1, 2]
		);
		assert.deepStrictEqual(
			alasql('SELECT COLUMN _ FROM RANGE(1, 2 + (3 = SOME (SELECT x FROM u)))'),
			[1, 2]
		);
	});

	it('5. IN, EXISTS and a scalar subquery in an argument of a table function', function () {
		assert.deepStrictEqual(
			alasql('SELECT COLUMN _ FROM RANGE(1, 2 + (2 IN (SELECT x FROM u)))'),
			[1, 2, 3]
		);
		assert.deepStrictEqual(
			alasql('SELECT COLUMN _ FROM RANGE(1, 2 + (EXISTS (SELECT x FROM u)))'),
			[1, 2, 3]
		);
		assert.deepStrictEqual(alasql('SELECT COLUMN _ FROM RANGE(1, (SELECT MAX(x) FROM u))'), [1, 2]);
	});
});
