if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 3170 - feature flags chosen when a statement is compiled', function () {
	const ROWS = [{a: 2}, {a: null}, {a: -1}, {a: 1}, {a: '1'}, {a: 0}];
	const NUMBERS = [{a: 3}, {a: 1}, {a: 2}, {a: 1}];

	it('A) The defaults give the results of 4.x', function () {
		const order = 'SELECT COLUMN a FROM ? ORDER BY a';
		assert.deepStrictEqual(alasql(order, [ROWS]), [-1, null, 0, 1, '1', 2]);
		assert.deepStrictEqual(alasql('SELECT DISTINCT a FROM ?', [[{a: 1}, {a: '1'}]]), [{a: '1'}]);
		assert.deepStrictEqual(
			alasql('SELECT a, COUNT(*) AS n FROM ? GROUP BY a', [[{a: 1}, {a: '1'}]]),
			[{a: 1, n: 2}]
		);
		const two = [[{a: 1}], [{a: '1'}, {a: 2}]];
		const set = op => alasql('SELECT a FROM ? ' + op + ' SELECT a FROM ?', two);
		assert.deepStrictEqual(set('UNION'), [{a: '1'}, {a: 2}, {a: 1}]);
		assert.deepStrictEqual(set('EXCEPT'), [{a: 1}]);
		assert.deepStrictEqual(set('INTERSECT'), []);
	});

	it('B) The feature flags cannot be reached from the build', function () {
		assert.strictEqual(typeof alasql, 'function');
		['internal', 'featureFlags', 'setFeatureFlag'].forEach(function (name) {
			assert.strictEqual(name in alasql, false);
			assert.strictEqual(name in alasql.options, false);
			assert.strictEqual(name in alasql.private, false);
		});
	});

	// The flags can only be set on the source, which a browser does not load
	if (typeof exports !== 'object') return;
	const {alasql: source, internal, featureFlag} = require('./lib/featureflags');

	// A comparison that differs from v4 in every function a statement takes from it
	before(function () {
		const v4 = internal.compare.v4;
		internal.compare.test3170 = Object.assign({}, v4, {
			orderJS: (items, key) => 'return ' + key('b', 0) + '-' + key('a', 0),
			distinctKey: (row, keys) => typeof row[keys[0]] + v4.distinctKey(row, keys),
			groupKeyJS: (set, values) => "'one group'",
			union: () => ['union'],
			except: () => ['except'],
			intersect: () => ['intersect'],
		});
	});

	after(function () {
		delete internal.compare.test3170;
	});

	const flag = {compare: 'test3170'};

	it('C) The defaults of the feature flags', function () {
		assert.deepStrictEqual(internal.featureFlags, {
			compare: 'v4',
			nullValue: 'v4',
			nullOrder: 'v4',
			setOperationOrder: 'v4',
			replaceColumns: 'row',
		});
	});

	it('D) The same text is compiled again with the flag, and again without it', function () {
		const cases = [
			['SELECT COLUMN a FROM ? ORDER BY a', [NUMBERS], [1, 1, 2, 3], [3, 2, 1, 1]],
			['SELECT DISTINCT a FROM ?', [[{a: 1}, {a: '1'}]], [{a: '1'}], [{a: 1}, {a: '1'}]],
			['SELECT COUNT(*) AS n FROM ? GROUP BY a', [NUMBERS], [{n: 1}, {n: 2}, {n: 1}], [{n: 4}]],
			['SELECT a FROM ? UNION SELECT a FROM ?', [[{a: 1}], [{a: 1}]], [{a: 1}], ['union']],
			['SELECT a FROM ? EXCEPT SELECT a FROM ?', [[{a: 1}], []], [{a: 1}], ['except']],
			['SELECT a FROM ? INTERSECT SELECT a FROM ?', [[{a: 1}], [{a: 1}]], [{a: 1}], ['intersect']],
		];
		cases.forEach(function ([sql, params, v4, flagged]) {
			assert.deepStrictEqual(source(sql, params), v4, sql);
			featureFlag(flag, () => assert.deepStrictEqual(source(sql, params), flagged, sql));
			assert.deepStrictEqual(source(sql, params), v4, sql);
		});
	});

	it('E) A compiled statement and a view follow the flag too', function () {
		source('CREATE DATABASE test3170; USE test3170');
		source('CREATE TABLE t (a INT); INSERT INTO t VALUES (3), (1), (2)');
		source('CREATE VIEW v AS SELECT a FROM t ORDER BY a');
		const compiled = source.compile('SELECT COLUMN a FROM t ORDER BY a');
		const view = () => source('SELECT COLUMN a FROM v');
		assert.deepStrictEqual(
			[compiled(), view()],
			[
				[1, 2, 3],
				[1, 2, 3],
			]
		);
		featureFlag(flag, function () {
			assert.deepStrictEqual(
				[compiled(), view()],
				[
					[3, 2, 1],
					[3, 2, 1],
				]
			);
		});
		assert.deepStrictEqual(
			[compiled(), view()],
			[
				[1, 2, 3],
				[1, 2, 3],
			]
		);
		source('DROP DATABASE test3170');
	});

	it('F) A statement is compiled once while no flag changes', function () {
		const sql = 'SELECT a + 3170 AS b FROM ?';
		const db = source.databases[source.useid];
		const compiledFor = () => Object.keys(db.sqlCache).filter(key => key.startsWith(sql));
		source(sql, [NUMBERS]);
		source(sql, [NUMBERS]);
		const [first, ...others] = compiledFor();
		assert.deepStrictEqual(others, []);
		const statement = db.sqlCache[first];
		source(sql, [NUMBERS]);
		assert.strictEqual(db.sqlCache[first], statement);
		featureFlag(flag, () => source(sql, [NUMBERS]));
		assert.strictEqual(compiledFor().length, 2);
	});

	it('G) The feature flags are set back after an error and after a promise', async function () {
		assert.throws(() => featureFlag(flag, () => source('SELECT * FROM missing3170')));
		assert.strictEqual(internal.featureFlags.compare, 'v4');
		const run = featureFlag(flag, () =>
			source.promise('SELECT COLUMN a FROM ? ORDER BY a', [NUMBERS])
		);
		assert.strictEqual(internal.featureFlags.compare, 'test3170');
		assert.deepStrictEqual(await run, [3, 2, 1, 1]);
		assert.strictEqual(internal.featureFlags.compare, 'v4');
	});

	it('H) A feature flag that does not exist is an error', function () {
		assert.throws(() => featureFlag({compair: 'v4'}, () => {}), /Unknown feature flag: compair/);
	});
});
