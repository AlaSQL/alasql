if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 3419 - keywords used as names', function () {
	const sql = 'SELECT Action, Key AS Open FROM ?';
	const rows = [[{action: 1, key: 2, Action: 3, Key: 4}]];

	it('A) The build keeps the 4.x names', function () {
		assert.deepStrictEqual(alasql(sql, rows), [{action: 1, open: 2}]);
	});

	if (typeof exports !== 'object') return;
	const {alasql: source, withRules} = require('./lib/rules');
	const rule = {keywordNames: 'standard'};

	it('B) A keyword used as a name keeps its case', function () {
		assert.deepStrictEqual(source(sql, rows), [{action: 1, open: 2}]);
		withRules(rule, function () {
			assert.deepStrictEqual(source(sql, rows), [{Action: 3, Open: 4}]);
			assert.strictEqual(
				source.parse('SELECT Action FROM Source').toString(),
				'SELECT Action FROM Source'
			);
		});
		assert.deepStrictEqual(source(sql, rows), [{action: 1, open: 2}]);
	});

	it('C) A mistake after a name is a parse error', function () {
		withRules(rule, function () {
			for (const text of [
				'SELECT action, FROM action',
				'SELECT action FROM WHERE action',
				'SELECT a FROM t WHERE action = = action',
			]) {
				assert.throws(() => source.parse(text), /Parse error/, text);
			}
		});
	});

	it('D) A valid WHERE after a table alias keeps its column', function () {
		withRules(rule, function () {
			assert.deepStrictEqual(
				source('SELECT a FROM ? AS source WHERE to = 1', [
					[
						{a: 1, to: 0},
						{a: 2, to: 1},
					],
				]),
				[{a: 2}]
			);
		});
	});

	it('E) A compiled statement follows the rule in both directions', function () {
		const statement = source.compile(sql);
		assert.deepStrictEqual(statement(rows), [{action: 1, open: 2}]);
		withRules(rule, function () {
			assert.deepStrictEqual(statement(rows), [{Action: 3, Open: 4}]);
		});
		assert.deepStrictEqual(statement(rows), [{action: 1, open: 2}]);
	});

	it('F) INSERT writes to the same names that CREATE and SELECT read', function () {
		withRules(rule, function (db) {
			db('CREATE TABLE t3419 (Deleted INT, Inserted INT, Default INT DEFAULT 9)');
			try {
				db('INSERT INTO t3419 (Default, Deleted, Inserted) VALUES (1, 2, 3)');
				db('INSERT INTO t3419 (Deleted, Inserted, Default) VALUES (4, 5, 6), (7, 8, DEFAULT)');
				assert.deepStrictEqual(db('SELECT * FROM t3419 ORDER BY Deleted'), [
					{Default: 1, Deleted: 2, Inserted: 3},
					{Default: 6, Deleted: 4, Inserted: 5},
					{Default: 9, Deleted: 7, Inserted: 8},
				]);
				assert.deepStrictEqual(db('SELECT Inserted, Default FROM t3419 WHERE Deleted = 2'), [
					{Inserted: 3, Default: 1},
				]);
			} finally {
				db('DROP TABLE t3419');
			}
		});
	});
});
