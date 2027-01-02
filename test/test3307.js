if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3307'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - INSERT when a trigger replaces the table`, function () {
	// Runs an INSERT into t while SWAP3307 drops t and creates it again the first time it is called.
	// Gives the result, the rows of the first t and the rows of the new one
	function run(db, trigger, sql, params) {
		db('CREATE DATABASE test3307; USE test3307');
		try {
			db('CREATE TABLE t (a INT)');
			const first = db.tables.t;
			db.fn.SWAP3307 = function () {
				if (db.tables.t === first) db('DROP TABLE t; CREATE TABLE t (a INT)');
			};
			if (trigger) db(`CREATE TRIGGER tr ${trigger} INSERT ON t CALL SWAP3307()`);
			const res = db(sql, params);
			return [res, first.data.map(r => r.a), db('SELECT COLUMN a FROM t')];
		} finally {
			delete db.fn.SWAP3307;
			db('USE alasql; DROP DATABASE test3307');
		}
	}

	const VALUES = 'INSERT INTO t VALUES (1), (2), (3)';
	const SELECT = 'INSERT INTO t SELECT * FROM ?';
	const ROWS = [[{a: 1}, {a: 2}, {a: 3}]];

	it('A) Every row goes to the first table', function () {
		for (const [trigger, sql, params] of [
			['AFTER', VALUES],
			['BEFORE', VALUES],
			['AFTER', SELECT, ROWS],
			['AFTER', 'INSERT INTO t VALUES ?', ROWS],
			['AFTER', 'INSERT OR REPLACE INTO t VALUES (1), (2), (3)'],
		]) {
			assert.deepStrictEqual(run(alasql, trigger, sql, params), [3, [1, 2, 3], []]);
		}
	});

	const IN_VALUE = 'INSERT INTO t VALUES (1), (IFNULL(SWAP3307(), 2)), (3)';

	it('B) A value that replaces the table', function () {
		assert.deepStrictEqual(run(alasql, '', IN_VALUE), [3, [1, 2, 3], []]);
	});

	it('C) OUTPUT gives every row', function () {
		const output = [{a: 1}, {a: 2}, {a: 3}];
		assert.deepStrictEqual(run(alasql, 'AFTER', VALUES + ' OUTPUT *'), [output, [1, 2, 3], []]);
	});

	// A trigger that drops the table without a new one
	function drop(db) {
		db('CREATE DATABASE test3307; USE test3307; CREATE TABLE t (a INT)');
		const first = db.tables.t;
		db.fn.DROP3307 = () => db('DROP TABLE IF EXISTS t');
		db('CREATE TRIGGER tr AFTER INSERT ON t CALL DROP3307()');
		try {
			return [db(VALUES), first.data.map(r => r.a)];
		} finally {
			delete db.fn.DROP3307;
			db('USE alasql; DROP DATABASE test3307');
		}
	}

	it('D) A trigger that drops the table', function () {
		assert.deepStrictEqual(drop(alasql), [3, [1, 2, 3]]);
	});

	it('E) INSERT into an array parameter', function () {
		const rows = [{a: 1}];
		assert.strictEqual(alasql('INSERT INTO ? (a) VALUES (2), (3)', [rows]), 2);
		assert.deepStrictEqual(rows, [{a: 1}, {a: 2}, {a: 3}]);
	});

	// The rules can only be set on the source, which a browser does not load
	if (typeof exports !== 'object') return;
	const {withRules} = require('./lib/rules');

	it('F) The rule v4 finds the table again for each row', function () {
		withRules({insertTable: 'v4'}, db => {
			assert.deepStrictEqual(run(db, 'AFTER', VALUES), [3, [1], [2, 3]]);
			assert.deepStrictEqual(run(db, 'AFTER', SELECT, ROWS), [3, [1], [2, 3]]);
			assert.deepStrictEqual(run(db, '', IN_VALUE), [3, [1], [2, 3]]);
			assert.throws(() => drop(db), TypeError);
		});
	});
});
