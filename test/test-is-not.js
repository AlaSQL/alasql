if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('IS NOT with a value is the opposite of IS', function () {
	before(function () {
		alasql('CREATE DATABASE testisnot');
		alasql('USE testisnot');
		alasql('CREATE TABLE t (id INT, a INT, b STRING)');
		alasql("INSERT INTO t VALUES (1, 1, 'x'), (2, 2, 'y')");
		alasql('INSERT INTO t (id) VALUES (3)');
	});

	after(function () {
		alasql('DROP DATABASE testisnot');
	});

	function ids(where, params) {
		return alasql('SELECT COLUMN id FROM t WHERE ' + where + ' ORDER BY id', params);
	}

	it('A) finds the rows with another value and the rows with NULL', function () {
		assert.deepStrictEqual(ids('a IS NOT 1'), [2, 3]);
		assert.deepStrictEqual(ids("b IS NOT 'x'"), [2, 3]);
		assert.deepStrictEqual(ids('a IS NOT ?', [2]), [1, 3]);
		assert.deepStrictEqual(ids('a IS NOT 1 + 1'), [1, 3]);
		assert.deepStrictEqual(ids("b IS NOT 'x' AND a IS NOT NULL"), [2]);
	});

	it('B) compares two columns, where NULL is the same as NULL', function () {
		assert.deepStrictEqual(ids('a IS NOT id'), [3]);
		assert.deepStrictEqual(ids('a IS NOT b'), [1, 2]);
	});

	it('C) is the opposite of IS for every pair of values', function () {
		var values = ['NULL', 'TRUE', 'FALSE', '0', '1', '2', '-1', "'x'", "''"];
		values.forEach(function (left) {
			values.forEach(function (right) {
				var sql =
					'SELECT ' + left + ' IS ' + right + ' AS p, ' + left + ' IS NOT ' + right + ' AS n';
				var row = alasql(sql)[0];
				assert.deepStrictEqual(row, {p: row.p, n: !row.p}, sql);
			});
		});
	});

	it('D) takes each number except 0 as TRUE, and NULL as neither', function () {
		assert.deepStrictEqual(
			alasql(
				'SELECT 2 IS TRUE AS a, -1 IS TRUE AS b, 0 IS TRUE AS c, NULL IS TRUE AS d, -1 IS 1 AS e'
			),
			[{a: true, b: true, c: false, d: false, e: false}]
		);
		assert.deepStrictEqual(
			alasql('SELECT 2 IS NOT TRUE AS a, NULL IS NOT TRUE AS b, NULL IS NOT FALSE AS c'),
			[{a: false, b: true, c: true}]
		);
	});

	it('E) keeps a NOT in brackets as the value', function () {
		assert.deepStrictEqual(alasql('SELECT 0 IS (NOT 1) AS a, 1 IS (NOT 1) AS b'), [
			{a: true, b: false},
		]);
	});
});
