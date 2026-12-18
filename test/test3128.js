if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

// Columns named like properties of Object.prototype (constructor, toString,
// valueOf, hasOwnProperty) must behave like ordinary columns in SELECT *,
// missing/unknown reads, and ORDER BY (#3128).
describe('Test 3128 - Object.prototype property names as columns', function () {
	const test = '3128';

	before(function () {
		alasql('CREATE DATABASE test' + test);
		alasql('USE test' + test);
		alasql(
			'CREATE TABLE pr (k INT, constructor INT, toString STRING, valueOf INT, hasOwnProperty INT)'
		);
		alasql('CREATE TABLE p2 (k INT, constructor INT)');
		alasql('CREATE TABLE t0 (k INT, x INT)');
		alasql('CREATE TABLE nc');
		alasql('INSERT INTO pr VALUES (1, 2, "a", 4, 5), (2, 3, "b", 6, 7)');
		alasql('INSERT INTO pr (k, constructor) VALUES (9, 8)');
		alasql('INSERT INTO p2 VALUES (1, 20), (2, 30)');
		alasql('INSERT INTO t0 VALUES (1, 5), (2, -6), (3, 7)');
		alasql('INSERT INTO nc VALUES {k: 1, z: 10}, {k: 2, z: 20}');
	});

	after(function () {
		alasql('DROP DATABASE test' + test);
	});

	it('A) SELECT * includes columns named like built-in properties', function () {
		assert.deepStrictEqual(alasql('SELECT * FROM pr WHERE k <= 2 ORDER BY k'), [
			{k: 1, constructor: 2, toString: 'a', valueOf: 4, hasOwnProperty: 5},
			{k: 2, constructor: 3, toString: 'b', valueOf: 6, hasOwnProperty: 7},
		]);

		assert.deepStrictEqual(alasql('SELECT * FROM pr WHERE k = 9'), [
			{
				k: 9,
				constructor: 8,
				toString: undefined,
				valueOf: undefined,
				hasOwnProperty: undefined,
			},
		]);

		assert.deepStrictEqual(alasql('SELECT * FROM pr JOIN p2 ON pr.k = p2.k ORDER BY pr.k'), [
			{k: 1, constructor: 20, toString: 'a', valueOf: 4, hasOwnProperty: 5},
			{k: 2, constructor: 30, toString: 'b', valueOf: 6, hasOwnProperty: 7},
		]);
	});

	it('B) Missing values return undefined, not inherited functions', function () {
		assert.deepStrictEqual(alasql('SELECT k, valueOf FROM pr WHERE k = 9'), [
			{k: 9, valueOf: undefined},
		]);
		assert.deepStrictEqual(alasql('SELECT k FROM pr WHERE valueOf IS NULL'), [{k: 9}]);
		assert.deepStrictEqual(alasql('SELECT COUNT(valueOf) AS c, SUM(valueOf) AS s FROM pr'), [
			{c: 2, s: 10},
		]);
		assert.deepStrictEqual(
			alasql('SELECT t0.k, pr.valueOf FROM t0 LEFT JOIN pr ON t0.k = pr.k WHERE t0.k = 3'),
			[{k: 3, valueOf: undefined}]
		);
	});

	it('C) Tables without those columns, parameters, and schemaless sources', function () {
		assert.deepStrictEqual(alasql('SELECT k FROM t0 WHERE toString IS NULL ORDER BY k'), [
			{k: 1},
			{k: 2},
			{k: 3},
		]);
		assert.deepStrictEqual(alasql('SELECT toString + 0 AS c FROM t0 WHERE k = 1'), [
			{c: undefined},
		]);
		assert.throws(() => alasql('SELECT toString FROM t0'), /Column does not exist: toString/);

		const rows = [{k: 1}, {k: 2, toString: 'ok'}];
		assert.deepStrictEqual(alasql('SELECT toString FROM ?', [rows]), [
			{toString: undefined},
			{toString: 'ok'},
		]);
		assert.deepStrictEqual(alasql('SELECT valueOf FROM nc JOIN pr ON nc.k = pr.k ORDER BY nc.k'), [
			{valueOf: 4},
			{valueOf: 6},
		]);
	});

	it('D) ORDER BY sorts even when the column is not in the select list', function () {
		assert.deepStrictEqual(alasql('SELECT k FROM pr WHERE k <= 2 ORDER BY valueOf DESC'), [
			{k: 2},
			{k: 1},
		]);
		assert.deepStrictEqual(alasql('SELECT k FROM pr WHERE k <= 2 ORDER BY constructor DESC'), [
			{k: 2},
			{k: 1},
		]);
		assert.deepStrictEqual(alasql('SELECT k, valueOf FROM pr WHERE k <= 2 ORDER BY valueOf DESC'), [
			{k: 2, valueOf: 6},
			{k: 1, valueOf: 4},
		]);
		assert.deepStrictEqual(
			alasql(
				'SELECT k, COUNT(*) AS n FROM pr WHERE k <= 2 GROUP BY k, valueOf ORDER BY valueOf DESC'
			),
			[
				{k: 2, n: 1},
				{k: 1, n: 1},
			]
		);
	});
});
