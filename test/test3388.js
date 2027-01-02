if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3388';

describe(`Test ${testId} - NATURAL JOIN with views`, function () {
	before(function () {
		alasql('CREATE DATABASE test' + testId);
		alasql('USE test' + testId);
		alasql('CREATE TABLE n1 (a INT, b INT)');
		alasql('INSERT INTO n1 VALUES (1, 1), (2, 2)');
		alasql('CREATE TABLE n2 (a INT, c INT)');
		alasql('INSERT INTO n2 VALUES (1, 9), (5, 5)');
		alasql('CREATE VIEW nv AS SELECT * FROM n2');
		alasql('CREATE VIEW v1 AS SELECT * FROM n1');
	});

	after(function () {
		alasql('USE alasql');
		alasql('DROP DATABASE test' + testId);
	});

	it('joins on the same columns as the underlying table', function () {
		assert.deepStrictEqual(alasql('SELECT * FROM n1 NATURAL JOIN nv'), [{a: 1, b: 1, c: 9}]);
		assert.deepStrictEqual(alasql('SELECT * FROM n1 NATURAL JOIN n2'), [{a: 1, b: 1, c: 9}]);
	});

	it('resolves the output on either side including two aliased views', function () {
		assert.deepStrictEqual(alasql('SELECT * FROM v1 NATURAL JOIN n2'), [{a: 1, b: 1, c: 9}]);
		assert.deepStrictEqual(alasql('SELECT * FROM v1 AS l NATURAL JOIN nv AS r'), [
			{a: 1, b: 1, c: 9},
		]);
	});

	it('matches a named subquery with a view on either side', function () {
		const rows = [{a: 1, b: 1, c: 9}];
		assert.deepStrictEqual(alasql('SELECT * FROM v1 l NATURAL JOIN (SELECT a, c FROM n2) r'), rows);
		assert.deepStrictEqual(alasql('SELECT * FROM (SELECT a, b FROM n1) l NATURAL JOIN nv r'), rows);
	});

	it('still requires named columns when the other side is a view', function () {
		assert.throws(
			() => alasql('SELECT * FROM v1 l NATURAL JOIN (SELECT * FROM ?) r', [[{a: 1}]]),
			/predefined columns/
		);
		assert.throws(
			() => alasql('SELECT * FROM ? l NATURAL JOIN nv r', [[{a: 1}]]),
			/predefined columns/
		);
	});

	it('matches every shared name after projection and renaming', function () {
		alasql('CREATE VIEW renamed AS SELECT a, c AS b FROM n2');
		assert.deepStrictEqual(alasql('SELECT * FROM n1 NATURAL JOIN renamed'), []);
	});

	it('follows a star through a second view', function () {
		alasql('CREATE VIEW nested3388 AS SELECT * FROM nv');
		assert.deepStrictEqual(alasql('SELECT * FROM n1 NATURAL JOIN nested3388'), [
			{a: 1, b: 1, c: 9},
		]);
	});

	it('uses the output names of unaliased expressions', function () {
		alasql("CREATE VIEW expr1 AS SELECT 'a', 1 AS n");
		alasql("CREATE VIEW expr2 AS SELECT 'a', 2 AS m");
		assert.deepStrictEqual(alasql('SELECT * FROM expr1 NATURAL JOIN expr2'), [
			{"'a'": 'a', n: 1, m: 2},
		]);
	});

	it('rejects a star with no declared columns instead of guessing from data', function () {
		alasql('CREATE VIEW dynamic3388 AS SELECT * FROM ?');
		assert.throws(
			() => alasql('SELECT * FROM n1 NATURAL JOIN dynamic3388', [[{a: 1}]]),
			/predefined columns/
		);
	});

	it('returns the product without internal keys when the lists are disjoint', function () {
		alasql('CREATE VIEW disjoint AS SELECT c FROM n2');
		assert.deepStrictEqual(alasql('SELECT * FROM n1 NATURAL JOIN disjoint ORDER BY a,c'), [
			{a: 1, b: 1, c: 5},
			{a: 1, b: 1, c: 9},
			{a: 2, b: 2, c: 5},
			{a: 2, b: 2, c: 9},
		]);
	});

	it('infers the keys again when a compiled statement sees a new view definition', function () {
		alasql('CREATE VIEW changing AS SELECT a, c FROM n2');
		const select = alasql.compile('SELECT * FROM n1 NATURAL JOIN changing');
		assert.deepStrictEqual(select(), [{a: 1, b: 1, c: 9}]);
		alasql('DROP VIEW changing');
		alasql('CREATE VIEW changing AS SELECT c AS a FROM n2');
		assert.deepStrictEqual(select(), []);
	});
});
