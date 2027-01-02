if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '2647'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - GROUP BY keys and the values of a group`, function () {
	const data = {
		rows3148: [{a: 1}, {a: 2}],
		rows3149: [{g: 1}, {g: 2}, {g: 2}],
		rows3150: [
			{g: 1, b: 5},
			{g: 1, b: 6},
			{g: 2, b: 7},
		],
		rows3151: [
			{a: 1, b: 2},
			{a: 1, b: 3},
		],
	};

	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
		alasql('CREATE TABLE t (a INT, b INT, c STRING)');
		alasql("INSERT INTO t VALUES (1, 10, 'x'), (1, 20, 'X'), (2, 30, 'y'), (3, NULL, 'y')");
		alasql('CREATE TABLE u (a INT, k INT)');
		alasql('INSERT INTO u VALUES (10, 1), (20, 2), (20, 3)');
		alasql('CREATE TABLE e (a INT, b INT, c STRING)');
		alasql.aggr.TEST2647 = function (value, state, stage) {
			if (stage === 1) return [value];
			if (stage === 2) return state.concat([value]);
			return state.join('-');
		};
	});

	after(function () {
		delete alasql.aggr.TEST2647;
		alasql('drop database test' + testId);
	});

	// The rows and, as the order of the columns is part of a result, the keys of each row
	function same(sql, expected, params) {
		const res = alasql(sql, params);
		assert.deepStrictEqual(res, expected, sql);
		if (Array.isArray(res) && res.every(row => row && typeof row === 'object')) {
			assert.deepStrictEqual(res.map(Object.keys), expected.map(Object.keys), sql);
		}
	}

	// Sections M to S hold the results of the issues that #3267 corrects. They are the
	// results of today, not the right ones

	it('A) A column as GROUP BY item', function () {
		same('SELECT a, COUNT(*) AS n FROM t GROUP BY a', [
			{a: 1, n: 2},
			{a: 2, n: 1},
			{a: 3, n: 1},
		]);
		same('SELECT a, COUNT(*) AS n FROM t GROUP BY a HAVING a > 1', [
			{a: 2, n: 1},
			{a: 3, n: 1},
		]);
		same('SELECT a, COUNT(*) AS n FROM t GROUP BY a ORDER BY a DESC', [
			{a: 3, n: 1},
			{a: 2, n: 1},
			{a: 1, n: 2},
		]);
		same('SELECT a, SUM(b) AS s FROM t GROUP BY a HAVING SUM(b) > 10 ORDER BY s DESC', [
			{a: 1, s: 30},
			{a: 2, s: 30},
		]);
		same('SELECT COUNT(*) AS n FROM t GROUP BY a HAVING a < 3 ORDER BY a DESC', [{n: 1}, {n: 2}]);
		same('SELECT a, a, COUNT(*) AS n FROM t GROUP BY a', [
			{a: 1, n: 2, 'a:1': 1},
			{a: 2, n: 1, 'a:1': 2},
			{a: 3, n: 1, 'a:1': 3},
		]);
	});

	it('B) A column with its table as GROUP BY item', function () {
		same('SELECT t.a, COUNT(*) AS n FROM t GROUP BY t.a', [
			{a: 1, n: 2},
			{a: 2, n: 1},
			{a: 3, n: 1},
		]);
		same('SELECT t.a, COUNT(*) AS n FROM t GROUP BY t.a HAVING t.a > 1 ORDER BY t.a DESC', [
			{a: 3, n: 1},
			{a: 2, n: 1},
		]);
		same('SELECT a, COUNT(*) AS n FROM t GROUP BY t.a HAVING a > 1 ORDER BY a DESC', [
			{a: 3, n: 1},
			{a: 2, n: 1},
		]);
		same('SELECT t.a, COUNT(*) AS n FROM t GROUP BY a HAVING t.a > 1 ORDER BY t.a DESC', [
			{a: 3, n: 1},
			{a: 2, n: 1},
		]);
	});

	it('C) The same column name from two tables as GROUP BY items', function () {
		same('SELECT t.a, u.a AS ua, COUNT(*) AS n FROM t JOIN u ON t.a = u.k GROUP BY t.a, u.a', [
			{a: 1, ua: 10, n: 2},
			{a: 2, ua: 20, n: 1},
			{a: 3, ua: 20, n: 1},
		]);
		same(
			'SELECT t.a, u.a AS ua, COUNT(*) AS n FROM t JOIN u ON t.a = u.k GROUP BY t.a, u.a ORDER BY u.a DESC, t.a DESC',
			[
				{a: 3, ua: 20, n: 1},
				{a: 2, ua: 20, n: 1},
				{a: 1, ua: 10, n: 2},
			]
		);
		same(
			'SELECT u.a AS ua, SUM(t.b) AS s FROM t JOIN u ON t.a = u.k GROUP BY u.a ORDER BY ua DESC',
			[
				{ua: 20, s: 30},
				{ua: 10, s: 30},
			]
		);
	});

	it('D) An alias as GROUP BY item', function () {
		same('SELECT a + 1 AS x, COUNT(*) AS n FROM t GROUP BY x', [
			{x: 2, n: 2},
			{x: 3, n: 1},
			{x: 4, n: 1},
		]);
		same('SELECT a + 1 AS x, COUNT(*) AS n FROM t GROUP BY x HAVING x > 2', [
			{x: 3, n: 1},
			{x: 4, n: 1},
		]);
		same('SELECT a + 1 AS x, COUNT(*) AS n FROM t GROUP BY x ORDER BY x DESC', [
			{x: 4, n: 1},
			{x: 3, n: 1},
			{x: 2, n: 2},
		]);
		same('SELECT a AS k, SUM(b) AS s FROM t GROUP BY k HAVING k < 3 ORDER BY k DESC', [
			{k: 2, s: 30},
			{k: 1, s: 30},
		]);
		same('SELECT LOWER(c) AS l, COUNT(*) AS n FROM t GROUP BY l ORDER BY l DESC', [
			{l: 'y', n: 2},
			{l: 'x', n: 2},
		]);
	});

	it('E) An expression as GROUP BY item', function () {
		same('SELECT a + 1, COUNT(*) AS n FROM t GROUP BY a + 1', [
			{'a + 1': 2, n: 2},
			{'a + 1': 3, n: 1},
			{'a + 1': 4, n: 1},
		]);
		same('SELECT a + 1 AS x, COUNT(*) AS n FROM t GROUP BY a + 1 ORDER BY x DESC', [
			{x: 4, n: 1},
			{x: 3, n: 1},
			{x: 2, n: 2},
		]);
		same('SELECT a + 1 AS x, COUNT(*) AS n FROM t GROUP BY a + 1 HAVING COUNT(*) > 1', [
			{x: 2, n: 2},
		]);
		same('SELECT LOWER(c) AS l, COUNT(*) AS n FROM t GROUP BY LOWER(c)', [
			{l: 'x', n: 2},
			{l: 'y', n: 2},
		]);
		same('SELECT LOWER(c) AS l, COUNT(*) AS n FROM t GROUP BY LOWER(c) HAVING n > 1 ORDER BY l', [
			{l: 'x', n: 2},
			{l: 'y', n: 2},
		]);
		same('SELECT a, a + 1 AS x, COUNT(*) AS n FROM t GROUP BY a, a + 1 ORDER BY a DESC', [
			{a: 3, x: 4, n: 1},
			{a: 2, x: 3, n: 1},
			{a: 1, x: 2, n: 2},
		]);
	});

	it('F) An expression in parentheses as GROUP BY item', function () {
		same('SELECT (a + 1) AS x, COUNT(*) AS n FROM t GROUP BY (a + 1)', [
			{x: 2, n: 2},
			{x: 3, n: 1},
			{x: 4, n: 1},
		]);
		same('SELECT a + 1 AS x, COUNT(*) AS n FROM t GROUP BY (a + 1) ORDER BY x DESC', [
			{x: 4, n: 1},
			{x: 3, n: 1},
			{x: 2, n: 2},
		]);
		same('SELECT (a + 1), COUNT(*) AS n FROM t GROUP BY a + 1', [
			{'(a + 1)': 2, n: 2},
			{'(a + 1)': 3, n: 1},
			{'(a + 1)': 4, n: 1},
		]);
		same(
			'SELECT (a + 1) AS x, COUNT(*) AS n FROM t GROUP BY (a + 1) HAVING COUNT(*) = 1 ORDER BY x DESC',
			[
				{x: 4, n: 1},
				{x: 3, n: 1},
			]
		);
	});

	it('G) No rows', function () {
		same('SELECT COUNT(*) AS n, SUM(b) AS s, MIN(b) AS lo, AVG(b) AS m FROM e', [
			{n: 0, s: 0, lo: undefined, m: undefined},
		]);
		same('SELECT a, COUNT(*) AS n FROM e GROUP BY a', []);
		same('SELECT COUNT(*) AS n FROM t WHERE a > 5', [{n: 0}]);
		same('SELECT a + 1, COUNT(*) FROM t WHERE a > 5', [{'a + 1': undefined, 'COUNT(*)': 0}]);
		same('SELECT COUNT(*) AS n FROM t WHERE a > 5 GROUP BY a', []);
		same('SELECT a, COUNT(*) AS n FROM t WHERE a > 5 GROUP BY ROLLUP(a)', []);
		same('SELECT a, COUNT(*) AS n FROM t GROUP BY a HAVING a > 5', []);
	});

	it('H) One group', function () {
		same('SELECT COUNT(*) AS n, SUM(b) AS s, MIN(b) AS lo, MAX(b) AS hi, AVG(b) AS m FROM t', [
			{n: 4, s: 60, lo: 10, hi: 30, m: 15},
		]);
		same('SELECT COUNT(*) AS n, COUNT(b) AS nb, COUNT(DISTINCT a) AS na FROM t', [
			{n: 4, nb: 4, na: 3},
		]);
		same('SELECT a, COUNT(*) AS n FROM t WHERE a = 1 GROUP BY a', [{a: 1, n: 2}]);
		same('SELECT SUM(b) + 1 AS s, COUNT(*) * 2 AS n FROM t', [{s: 61, n: 8}]);
	});

	it('I) Many groups and each kind of aggregate', function () {
		same('SELECT a, SUM(b) AS s, AVG(b) AS m, MIN(c) AS lo, MAX(c) AS hi FROM t GROUP BY a', [
			{a: 1, s: 30, m: 15, lo: undefined, hi: undefined},
			{a: 2, s: 30, m: 30, lo: undefined, hi: undefined},
			{a: 3, s: undefined, m: undefined, lo: undefined, hi: undefined},
		]);
		same('SELECT a, COUNT(DISTINCT LOWER(c)) AS n, ARRAY(b) AS list FROM t GROUP BY a', [
			{a: 1, n: 1, list: [10, 20]},
			{a: 2, n: 1, list: [30]},
			{a: 3, n: 1, list: [NaN]},
		]);
		same('SELECT a, FIRST(c) AS f, LAST(c) AS l, GROUP_CONCAT(c) AS cs FROM t GROUP BY a', [
			{a: 1, f: 'x', l: 'X', cs: 'x,X'},
			{a: 2, f: 'y', l: 'y', cs: 'y'},
			{a: 3, f: 'y', l: 'y', cs: 'y'},
		]);
		same('SELECT a, TEST2647(b) AS joined FROM t GROUP BY a', [
			{a: 1, joined: '10-20'},
			{a: 2, joined: '30'},
			{a: 3, joined: 'NaN'},
		]);
		same('SELECT a, SUM(b) AS s, SUM(b) AS s2, SUM(b) + COUNT(*) AS sn FROM t GROUP BY a', [
			{a: 1, s: 30, s2: 30, sn: 32},
			{a: 2, s: 30, s2: 30, sn: 31},
			{a: 3, s: undefined, s2: undefined, sn: undefined},
		]);
		same('SELECT a, c, COUNT(*) AS n FROM t GROUP BY a, c ORDER BY c DESC, a', [
			{a: 2, c: 'y', n: 1},
			{a: 3, c: 'y', n: 1},
			{a: 1, c: 'x', n: 1},
			{a: 1, c: 'X', n: 1},
		]);
		same('SELECT a, COUNT(*) AS n FROM t GROUP BY 1', [{a: 1, n: 4}]);
		same('SELECT VALUE COUNT(*) FROM t', 4);
		same('SELECT COLUMN SUM(b) FROM t GROUP BY a', [30, 30, undefined]);
	});

	it('J) ROLLUP', function () {
		same('SELECT a, COUNT(*) AS n FROM t GROUP BY ROLLUP(a)', [
			{a: null, n: 4},
			{a: 1, n: 2},
			{a: 2, n: 1},
			{a: 3, n: 1},
		]);
		same('SELECT a, c, SUM(b) AS s FROM t GROUP BY ROLLUP(a, c)', [
			{a: null, c: null, s: 60},
			{a: 1, c: null, s: 30},
			{a: 1, c: 'x', s: 10},
			{a: 1, c: 'X', s: 20},
			{a: 2, c: null, s: 30},
			{a: 2, c: 'y', s: 30},
			{a: 3, c: null, s: undefined},
			{a: 3, c: 'y', s: undefined},
		]);
		same('SELECT a + 1 AS x, COUNT(*) AS n FROM t GROUP BY ROLLUP(a + 1)', [
			{x: null, n: 4},
			{x: 2, n: 2},
			{x: 3, n: 1},
			{x: 4, n: 1},
		]);
		same('SELECT a, COUNT(*) AS n FROM t GROUP BY ROLLUP(a) HAVING COUNT(*) > 1 ORDER BY n DESC', [
			{a: null, n: 4},
			{a: 1, n: 2},
		]);
		same('SELECT c, a, COUNT(*) AS n FROM t GROUP BY c, ROLLUP(a)', [
			{c: 'x', a: null, n: 1},
			{c: 'x', a: 1, n: 1},
			{c: 'X', a: null, n: 1},
			{c: 'X', a: 1, n: 1},
			{c: 'y', a: null, n: 2},
			{c: 'y', a: 2, n: 1},
			{c: 'y', a: 3, n: 1},
		]);
	});

	it('K) CUBE', function () {
		same('SELECT a, c, COUNT(*) AS n FROM t GROUP BY CUBE(a, c)', [
			{a: null, c: null, n: 4},
			{a: 1, c: null, n: 2},
			{a: null, c: 'x', n: 1},
			{a: 1, c: 'x', n: 1},
			{a: null, c: 'X', n: 1},
			{a: 1, c: 'X', n: 1},
			{a: 2, c: null, n: 1},
			{a: null, c: 'y', n: 2},
			{a: 2, c: 'y', n: 1},
			{a: 3, c: null, n: 1},
			{a: 3, c: 'y', n: 1},
		]);
		same('SELECT a, LOWER(c) AS l, SUM(b) AS s FROM t GROUP BY CUBE(a, LOWER(c))', [
			{a: null, l: null, s: 60},
			{a: 1, l: null, s: 30},
			{a: null, l: 'x', s: 30},
			{a: 1, l: 'x', s: 30},
			{a: 2, l: null, s: 30},
			{a: null, l: 'y', s: 30},
			{a: 2, l: 'y', s: 30},
			{a: 3, l: null, s: undefined},
			{a: 3, l: 'y', s: undefined},
		]);
		same('SELECT a, COUNT(*) AS n FROM t GROUP BY CUBE(a) ORDER BY a DESC', [
			{a: 3, n: 1},
			{a: 2, n: 1},
			{a: 1, n: 2},
			{a: null, n: 4},
		]);
	});

	it('L) GROUPING SETS', function () {
		same('SELECT a, c, COUNT(*) AS n FROM t GROUP BY GROUPING SETS(a, c)', [
			{a: 1, c: null, n: 2},
			{a: null, c: 'x', n: 1},
			{a: null, c: 'X', n: 1},
			{a: 2, c: null, n: 1},
			{a: null, c: 'y', n: 2},
			{a: 3, c: null, n: 1},
		]);
		same('SELECT a, c, SUM(b) AS s FROM t GROUP BY GROUPING SETS(a, c) HAVING SUM(b) > 10', [
			{a: 1, c: null, s: 30},
			{a: null, c: 'X', s: 20},
			{a: 2, c: null, s: 30},
			{a: null, c: 'y', s: 30},
		]);
		same('SELECT a, c, COUNT(*) AS n FROM t GROUP BY GROUPING SETS(a, ROLLUP(c))', [
			{a: 1, c: null, n: 2},
			{a: null, c: null, n: 4},
			{a: null, c: 'x', n: 1},
			{a: null, c: 'X', n: 1},
			{a: 2, c: null, n: 1},
			{a: null, c: 'y', n: 2},
			{a: 3, c: null, n: 1},
		]);
	});

	it('M) SELECT * with GROUP BY (#3151)', function () {
		same('SELECT * FROM t GROUP BY a', [{a: 1}, {a: 2}, {a: 3}]);
		same('SELECT *, COUNT(*) AS n FROM t GROUP BY a', [
			{a: 1, n: 2},
			{a: 2, n: 1},
			{a: 3, n: 1},
		]);
		same('SELECT t.*, SUM(b) AS s FROM t GROUP BY a ORDER BY a DESC', [
			{a: 3, 'SUM(b)': NaN, b: NaN, c: 'y', s: undefined},
			{a: 2, b: 30, c: 'y', s: 30},
			{a: 1, b: 10, c: 'x', s: 30},
		]);
		same('SELECT t.*, COUNT(*) AS n FROM t GROUP BY ROLLUP(a)', [
			{a: 1, b: 10, c: 'x', n: 4},
			{a: 1, b: 10, c: 'x', n: 2},
			{a: 2, b: 30, c: 'y', n: 1},
			{a: 3, b: NaN, c: 'y', n: 1},
		]);
		same('SELECT *, COUNT(*) AS n FROM t GROUP BY a, c', [
			{a: 1, c: 'x', n: 1},
			{a: 1, c: 'X', n: 1},
			{a: 2, c: 'y', n: 1},
			{a: 3, c: 'y', n: 1},
		]);
		same('SELECT * FROM t GROUP BY LOWER(c)', [{'LOWER(c)': 'x'}, {'LOWER(c)': 'y'}]);
	});

	it('N) #2637 - a column of an expression reads the key that has its name', function () {
		same('SELECT t.a + 1 AS x, u.a + 1 AS y FROM t JOIN u ON t.a = u.k GROUP BY t.a, u.a', [
			{x: 11, y: 11},
			{x: 21, y: 21},
			{x: 21, y: 21},
		]);
		same('SELECT t.a AS x, u.a AS y FROM t JOIN u ON t.a = u.k GROUP BY t.a, u.a', [
			{x: 1, y: 10},
			{x: 2, y: 20},
			{x: 3, y: 20},
		]);
		same(
			'SELECT t.a + 1 AS x, u.a AS y FROM t JOIN u ON t.a = u.k GROUP BY t.a, u.a HAVING t.a > 10',
			[
				{x: 21, y: 20},
				{x: 21, y: 20},
			]
		);
		same(
			'SELECT t.a, u.a AS ua, COUNT(*) AS n FROM t JOIN u ON t.a = u.k GROUP BY t.a, u.a HAVING u.a > 10',
			[]
		);
	});

	it('O) #2817 - ORDER BY an expression that is a GROUP BY item does not sort', function () {
		same('SELECT LOWER(c) AS l, COUNT(*) AS n FROM t GROUP BY LOWER(c) ORDER BY LOWER(c) DESC', [
			{l: 'x', n: 2},
			{l: 'y', n: 2},
		]);
		same('SELECT LOWER(c) AS l, COUNT(*) AS n FROM t GROUP BY LOWER(c) ORDER BY l DESC', [
			{l: 'y', n: 2},
			{l: 'x', n: 2},
		]);
		same('SELECT a + 1 AS x FROM t GROUP BY a + 1 ORDER BY a + 1 DESC', [{x: 2}, {x: 3}, {x: 4}]);
	});

	it('P) #3148 - an expression that is a GROUP BY item is no key inside HAVING or another expression', function () {
		same('SELECT a + 1 AS x FROM ? GROUP BY a + 1 HAVING a + 1 > 2', [], [data.rows3148]);
		same('SELECT a + 1 AS x FROM ? GROUP BY a + 1', [{x: 2}, {x: 3}], [data.rows3148]);
		same('SELECT a + 1 AS x, COUNT(*) AS n FROM t GROUP BY a + 1 HAVING a + 1 > 0', []);
		same('SELECT (a + 1) * 2 AS x, COUNT(*) AS n FROM t GROUP BY a + 1', [
			{x: undefined, n: 2},
			{x: undefined, n: 1},
			{x: undefined, n: 1},
		]);
	});

	it('Q) #3149 - ORDER BY an aggregate that is not in the SELECT list does not sort', function () {
		same('SELECT g FROM ? GROUP BY g ORDER BY COUNT(*) DESC', [{g: 1}, {g: 2}], [data.rows3149]);
		same(
			'SELECT g, COUNT(*) AS n FROM ? GROUP BY g ORDER BY COUNT(*) DESC',
			[
				{g: 2, n: 2},
				{g: 1, n: 1},
			],
			[data.rows3149]
		);
		same('SELECT a FROM t GROUP BY a ORDER BY SUM(b) DESC', [{a: 1}, {a: 2}, {a: 3}]);
	});

	it('R) #3150 - a column that is no key reads the first row only as a bare item', function () {
		same(
			'SELECT g, b FROM ? GROUP BY g',
			[
				{g: 1, b: 5},
				{g: 2, b: 7},
			],
			[data.rows3150]
		);
		same(
			'SELECT g, b + 1 AS c FROM ? GROUP BY g',
			[
				{g: 1, c: undefined},
				{g: 2, c: undefined},
			],
			[data.rows3150]
		);
		same('SELECT g FROM ? GROUP BY g HAVING b > 6', [], [data.rows3150]);
		same('SELECT g FROM ? GROUP BY g ORDER BY b DESC', [{g: 1}, {g: 2}], [data.rows3150]);
		same('SELECT a, c, b + 1 AS x FROM t GROUP BY a', [
			{a: 1, c: 'x', x: undefined},
			{a: 2, c: 'y', x: undefined},
			{a: 3, c: 'y', x: undefined},
		]);
	});

	it('S) #3151 - SELECT * shows the names the group keeps its values under', function () {
		same('SELECT * FROM ? GROUP BY a + 1', [{'a + 1': 2, a: 1, b: 2}], [data.rows3151]);
		same(
			'SELECT *, COUNT(DISTINCT b) AS m FROM ? GROUP BY a',
			[{a: 1, '$$_VALUES_COUNT(DISTINCT b)': {2: true, 3: true}, b: 2, m: 2}],
			[data.rows3151]
		);
		same('SELECT *, AVG(b) AS m FROM t GROUP BY a', [
			{a: 1, m: 15},
			{a: 2, m: 30},
			{a: 3, 'AVG(b)': NaN, m: undefined},
		]);
		same('SELECT *, COUNT(DISTINCT c) AS n, SUM(b) AS s FROM t GROUP BY ROLLUP(a)', [
			{a: null, '$$_VALUES_COUNT(DISTINCT c)': {x: true, X: true, y: true}, n: 3, s: 60},
			{a: 1, '$$_VALUES_COUNT(DISTINCT c)': {x: true, X: true}, n: 2, s: 30},
			{a: 2, '$$_VALUES_COUNT(DISTINCT c)': {y: true}, n: 1, s: 30},
			{a: 3, 'SUM(b)': NaN, '$$_VALUES_COUNT(DISTINCT c)': {y: true}, n: 1, s: undefined},
		]);
		same('SELECT b AS a, * FROM t GROUP BY a + 1, c', [
			{a: 10, 'a + 1': 2, c: 'x'},
			{a: 20, 'a + 1': 2, c: 'X'},
			{a: 30, 'a + 1': 3, c: 'y'},
			{a: undefined, 'a + 1': 4, c: 'y'},
		]);
	});

	it('T) A compiled statement gives the same groups on every run', function () {
		const grouped = alasql.compile(
			'SELECT a, SUM(b) AS s, COUNT(DISTINCT c) AS n FROM t GROUP BY ROLLUP(a)'
		);
		const expected = [
			{a: null, s: 60, n: 3},
			{a: 1, s: 30, n: 2},
			{a: 2, s: 30, n: 1},
			{a: 3, s: undefined, n: 1},
		];
		assert.deepStrictEqual(grouped(), expected);
		assert.deepStrictEqual(grouped(), expected);
	});
});
