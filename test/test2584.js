if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '2584'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - any iterable as a data source`, function () {
	const rows = [{a: 1}, {a: 2}, {a: 3}];

	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
	});

	after(function () {
		delete alasql.vars.rows2584;
		alasql('drop database test' + testId);
	});

	it('A) A Set gives its items as rows', function () {
		const res = alasql('SELECT COLUMN a FROM ?', [new Set(rows)]);
		assert.deepStrictEqual(res, [1, 2, 3]);
	});

	it('B) A generator gives its items as rows', function () {
		const gen = (function* () {
			yield* rows;
		})();
		const res = alasql('SELECT COLUMN a FROM ? WHERE a > 1 ORDER BY a DESC', [gen]);
		assert.deepStrictEqual(res, [3, 2]);
	});

	it('C) An iterator from an array gives its items as rows', function () {
		const res = alasql('SELECT COUNT(*) AS n FROM ?', [rows.values()]);
		assert.deepStrictEqual(res, [{n: 3}]);
	});

	it('D) A Map gives [key, value] rows, as a plain object does', function () {
		const map = new Map([
			['x', 1],
			['y', 2],
		]);
		const res = alasql('SELECT * FROM ?', [map]);
		assert.deepStrictEqual(res, alasql('SELECT * FROM ?', [{x: 1, y: 2}]));
		assert.deepStrictEqual(res, [
			{0: 'x', 1: 1},
			{0: 'y', 1: 2},
		]);
	});

	it('E) An object with its own Symbol.iterator gives its items as rows', function () {
		const source = {
			*[Symbol.iterator]() {
				yield {a: 10};
				yield {a: 20};
			},
		};
		const res = alasql('SELECT COLUMN a FROM ?', [source]);
		assert.deepStrictEqual(res, [10, 20]);
	});

	it('F) A Set in a JOIN', function () {
		const res = alasql('SELECT t.a, s.b FROM ? t JOIN ? s ON t.a = s.a ORDER BY t.a', [
			rows,
			new Set([
				{a: 1, b: 'one'},
				{a: 3, b: 'three'},
			]),
		]);
		assert.deepStrictEqual(res, [
			{a: 1, b: 'one'},
			{a: 3, b: 'three'},
		]);
	});

	it('G) A Set in a variable', function () {
		alasql.vars.rows2584 = new Set(rows);
		const res = alasql('SELECT VALUE SUM(a) FROM @rows2584');
		assert.deepStrictEqual(res, 6);
	});

	it('H) INSERT INTO a table from a Set', function () {
		alasql('CREATE TABLE one (a INT)');
		alasql('INSERT INTO one SELECT * FROM ?', [new Set(rows)]);
		const res = alasql('SELECT COLUMN a FROM one');
		assert.deepStrictEqual(res, [1, 2, 3]);
	});

	it('I) Arrays, array-likes and plain objects give the same rows as before', function () {
		const res = [
			alasql('SELECT COLUMN a FROM ?', [rows]),
			alasql('SELECT * FROM ?', [new Uint8Array([5, 6])]),
			alasql('SELECT * FROM ?', [
				(function () {
					return arguments;
				})(7, 8),
			]),
			alasql('SELECT * FROM ?', [{x: 1}]),
		];
		assert.deepStrictEqual(res, [
			[1, 2, 3],
			[
				{0: '0', 1: 5},
				{0: '1', 1: 6},
			],
			[
				{0: '0', 1: 7},
				{0: '1', 1: 8},
			],
			[{0: 'x', 1: 1}],
		]);
	});
});
