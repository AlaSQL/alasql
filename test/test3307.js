if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3307'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - INSERT keeps the table it started with`, function () {
	let first;

	// Drops t and creates it again the first time it runs
	function swap() {
		if (first) return;
		first = alasql.tables.t;
		alasql('DROP TABLE t; CREATE TABLE t (a INT)');
	}

	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
		alasql.fn.SWAP3307 = swap;
	});

	beforeEach(function () {
		first = undefined;
		alasql('DROP TABLE IF EXISTS t');
		alasql('CREATE TABLE t (a INT)');
	});

	after(function () {
		delete alasql.fn.SWAP3307;
		alasql('use alasql');
		alasql('drop database test' + testId);
	});

	function check(rows) {
		assert.deepEqual(first.data, rows);
		assert.deepEqual(alasql('SELECT * FROM t'), []);
	}

	it('A) INSERT VALUES', function () {
		alasql('CREATE TRIGGER tr AFTER INSERT ON t CALL SWAP3307()');
		assert.equal(alasql('INSERT INTO t VALUES (1), (2), (3)'), 3);
		check([{a: 1}, {a: 2}, {a: 3}]);
		assert.equal(alasql('INSERT INTO t VALUES (4)'), 1);
		assert.deepEqual(alasql('SELECT * FROM t'), [{a: 4}]);
	});

	it('B) INSERT SELECT', function () {
		alasql('CREATE TRIGGER tr AFTER INSERT ON t CALL SWAP3307()');
		assert.equal(alasql('INSERT INTO t SELECT * FROM ?', [[{a: 1}, {a: 2}, {a: 3}]]), 3);
		check([{a: 1}, {a: 2}, {a: 3}]);
	});

	it('C) INSERT VALUES with an array of records', function () {
		alasql('CREATE TRIGGER tr BEFORE INSERT ON t CALL SWAP3307()');
		assert.equal(alasql('INSERT INTO t VALUES ?', [[{a: 1}, {a: 2}]]), 2);
		check([{a: 1}, {a: 2}]);
	});

	it('D) The triggers and OUTPUT of the first table run for every row', function () {
		const seen = [];
		alasql.fn.SEEN3307 = r => {
			seen.push(r.a);
			swap();
		};
		alasql('CREATE TRIGGER tr AFTER INSERT ON t SEEN3307');
		assert.deepEqual(alasql('INSERT INTO t VALUES (1), (2) OUTPUT *'), [{a: 1}, {a: 2}]);
		delete alasql.fn.SEEN3307;
		assert.deepEqual(seen, [1, 2]);
		check([{a: 1}, {a: 2}]);
	});

	it('E) A trigger that drops the table without a new one', function () {
		const t = alasql.tables.t;
		alasql.fn.DROP3307 = () => alasql('DROP TABLE IF EXISTS t');
		alasql('CREATE TRIGGER tr AFTER INSERT ON t CALL DROP3307()');
		assert.equal(alasql('INSERT INTO t VALUES (1), (2)'), 2);
		delete alasql.fn.DROP3307;
		assert.deepEqual(t.data, [{a: 1}, {a: 2}]);
		assert.equal(alasql.tables.t, undefined);
	});

	it('F) A value that replaces the table', function () {
		assert.equal(alasql('INSERT INTO t VALUES (1), (IFNULL(SWAP3307(), 2)), (3)'), 3);
		check([{a: 1}, {a: 2}, {a: 3}]);
	});
});
