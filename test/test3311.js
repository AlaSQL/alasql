if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3311'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - AFTER DELETE triggers run after each row`, function () {
	const seen = [];

	before(function () {
		alasql('CREATE DATABASE test3311');
		alasql('USE test3311');
		alasql.fn.count3311 = () => seen.push(alasql('SELECT COUNT(*) AS n FROM t')[0].n);
	});

	after(function () {
		alasql('DROP DATABASE test3311');
		alasql.use('alasql');
		delete alasql.fn.count3311;
	});

	beforeEach(function () {
		seen.length = 0;
		alasql('DROP TABLE IF EXISTS t');
		alasql('CREATE TABLE t (a INT PRIMARY KEY)');
		alasql('INSERT INTO t VALUES (1), (2), (3)');
		alasql('CREATE TRIGGER tr3311 AFTER DELETE ON t CALL count3311()');
	});

	it('A) Each trigger sees the table without the rows deleted so far', function () {
		assert.strictEqual(alasql('DELETE FROM t WHERE a > 1'), 2);
		assert.deepStrictEqual(seen, [2, 1]);
		assert.deepStrictEqual(alasql('SELECT * FROM t'), [{a: 1}]);
	});

	it('B) WHERE is read before the first row is deleted', function () {
		assert.strictEqual(alasql('DELETE FROM t WHERE a = (SELECT MAX(a) FROM t)'), 1);
		assert.deepStrictEqual(alasql('SELECT * FROM t ORDER BY a'), [{a: 1}, {a: 2}]);
	});

	it('C) A row that a trigger inserts stays', function () {
		let done = false;
		alasql.fn.count3311 = function () {
			if (done) return;
			done = true;
			alasql('INSERT INTO t VALUES (4)');
		};
		assert.strictEqual(alasql('DELETE FROM t WHERE a > 1'), 2);
		assert.deepStrictEqual(alasql('SELECT * FROM t ORDER BY a'), [{a: 1}, {a: 4}]);
		alasql.fn.count3311 = () => seen.push(alasql('SELECT COUNT(*) AS n FROM t')[0].n);
	});

	it('D) The keys of deleted rows are free again', function () {
		alasql('DELETE FROM t WHERE a > 1');
		assert.strictEqual(alasql('INSERT INTO t VALUES (2), (3)'), 2);
	});
});
