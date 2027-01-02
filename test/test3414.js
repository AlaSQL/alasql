if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 3414 - omitted columns of a replaced row', function () {
	function replace(sql, statement, params) {
		sql('CREATE DATABASE test3414');
		sql('USE test3414');
		try {
			sql('CREATE TABLE t (id INT PRIMARY KEY, u INT, v INT, z INT DEFAULT 42)');
			sql('INSERT INTO t VALUES (1, 1, 9, 7)');
			sql(statement, params);
			return sql('SELECT * FROM t ORDER BY id');
		} finally {
			sql('DROP DATABASE test3414');
		}
	}

	const select = 'INSERT OR REPLACE INTO t SELECT 1 AS id, 5 AS u';
	for (const statement of [
		'INSERT OR REPLACE INTO t (id, u) VALUES (1, 5)',
		'REPLACE INTO t (id, u) VALUES (1, 5)',
		select,
		'REPLACE INTO t VALUES {id: 1, u: 5}',
	]) {
		it(statement + ' drops v and restores the default for z', function () {
			assert.deepStrictEqual(replace(alasql, statement), [{id: 1, u: 5, v: undefined, z: 42}]);
		});
	}

	it('applies defaults to object rows without changing the input', function () {
		const input = [
			{id: 1, u: 5},
			{id: 2, z: 0},
		];
		const rows = replace(alasql, 'INSERT OR REPLACE INTO t VALUES ?', [input]);
		assert.deepStrictEqual(rows, [
			{id: 1, u: 5, v: undefined, z: 42},
			{id: 2, u: undefined, v: undefined, z: 0},
		]);
		assert.deepStrictEqual(input, [
			{id: 1, u: 5},
			{id: 2, z: 0},
		]);
	});

	// The feature flags can only be set on the source, which a browser does not load
	if (typeof exports !== 'object') return;
	const {featureFlag} = require('./lib/featureflags');

	it('The feature flag on v4 keeps the omitted column', function () {
		const rows = featureFlag({replaceColumns: 'v4'}, sql => replace(sql, select));
		assert.deepStrictEqual(rows, [{id: 1, u: 5, v: 9, z: 42}]);
	});
});
