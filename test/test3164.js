if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
	var fs = require('fs');
}

describe('Test 3164 - Subqueries compiled to one form with a kind and correlation from the binding', function () {
	let calls = 0;

	before(function () {
		alasql('CREATE DATABASE test3164; USE test3164');
		alasql('CREATE TABLE t (a INT); INSERT INTO t VALUES (1),(2),(3)');
		alasql('CREATE TABLE u (x INT); INSERT INTO u VALUES (1),(2),(3),(4)');
		alasql('CREATE TABLE v (k INT); INSERT INTO v VALUES (2),(3)');
		alasql.fn.cnt = function (x) {
			calls++;
			return x;
		};
	});

	after(function () {
		delete alasql.fn.cnt;
		alasql('DROP DATABASE test3164');
	});

	function count(sql) {
		calls = 0;
		const res = alasql(sql);
		return [res, calls];
	}

	// SELECT a FROM t WHERE ..., with each kind of subquery uncorrelated and reading t.a in its
	// WHERE, JOIN ON, select list, nested subquery and FROM function. The results are SQLite's,
	// with generate_series for RANGE. SQLite has no ALL and ANY: theirs are SQLite's for the same
	// test written with EXISTS.
	const cases = [
		['scalar, uncorrelated', '(SELECT MIN(x) FROM u WHERE x > 2) = a + 1', [2]],
		['scalar, WHERE', '(SELECT MIN(x) FROM u WHERE x > t.a) = a + 1', [1, 2, 3]],
		['scalar, ON', '(SELECT MIN(u.x) FROM u JOIN v ON v.k = u.x AND v.k > t.a) = a + 1', [1, 2]],
		['scalar, select list', '(SELECT MIN(x + t.a) FROM u) = a + 1', [1, 2, 3]],
		[
			'scalar, nested',
			'(SELECT MIN(x) FROM u WHERE x IN (SELECT k FROM v WHERE k > t.a)) = a + 1',
			[1, 2],
		],
		['scalar, FROM function', '(SELECT MIN(value) FROM RANGE(1, t.a)) = a + 1', []],
		['IN, uncorrelated', 'a IN (SELECT x FROM u WHERE x > 2)', [3]],
		['IN, WHERE', 'a IN (SELECT x FROM u WHERE x > t.a)', []],
		['IN, ON', 'a IN (SELECT u.x FROM u JOIN v ON v.k = u.x AND v.k > t.a)', []],
		['IN, select list', 'a IN (SELECT x + t.a FROM u)', []],
		['IN, nested', 'a IN (SELECT x FROM u WHERE x IN (SELECT k FROM v WHERE k > t.a))', []],
		['IN, FROM function', 'a IN (SELECT value FROM RANGE(1, t.a))', [1, 2, 3]],
		['NOT IN, uncorrelated', 'a NOT IN (SELECT x FROM u WHERE x > 2)', [1, 2]],
		['NOT IN, WHERE', 'a NOT IN (SELECT x FROM u WHERE x > t.a)', [1, 2, 3]],
		['NOT IN, ON', 'a NOT IN (SELECT u.x FROM u JOIN v ON v.k = u.x AND v.k > t.a)', [1, 2, 3]],
		['NOT IN, select list', 'a NOT IN (SELECT x + t.a FROM u)', [1, 2, 3]],
		[
			'NOT IN, nested',
			'a NOT IN (SELECT x FROM u WHERE x IN (SELECT k FROM v WHERE k > t.a))',
			[1, 2, 3],
		],
		['NOT IN, FROM function', 'a NOT IN (SELECT value FROM RANGE(1, t.a))', []],
		['ALL, uncorrelated', 'a < ALL (SELECT x FROM u WHERE x > 2)', [1, 2]],
		['ALL, WHERE', 'a < ALL (SELECT x FROM u WHERE x > t.a)', [1, 2, 3]],
		['ALL, ON', 'a < ALL (SELECT u.x FROM u JOIN v ON v.k = u.x AND v.k > t.a)', [1, 2, 3]],
		['ALL, select list', 'a < ALL (SELECT x + t.a FROM u)', [1, 2, 3]],
		[
			'ALL, nested',
			'a < ALL (SELECT x FROM u WHERE x IN (SELECT k FROM v WHERE k > t.a))',
			[1, 2, 3],
		],
		['ALL, FROM function', 'a < ALL (SELECT value FROM RANGE(1, t.a))', []],
		['ANY, uncorrelated', 'a + 1 = ANY (SELECT x FROM u WHERE x > 2)', [2, 3]],
		['ANY, WHERE', 'a + 1 = ANY (SELECT x FROM u WHERE x > t.a)', [1, 2, 3]],
		['ANY, ON', 'a + 1 = ANY (SELECT u.x FROM u JOIN v ON v.k = u.x AND v.k > t.a)', [1, 2]],
		['ANY, select list', 'a + 1 = ANY (SELECT x + t.a FROM u)', [1, 2, 3]],
		[
			'ANY, nested',
			'a + 1 = ANY (SELECT x FROM u WHERE x IN (SELECT k FROM v WHERE k > t.a))',
			[1, 2],
		],
		['ANY, FROM function', 'a + 1 = ANY (SELECT value FROM RANGE(1, t.a))', []],
		['EXISTS, uncorrelated', 'EXISTS (SELECT x FROM u WHERE x > 2)', [1, 2, 3]],
		['EXISTS, WHERE', 'EXISTS (SELECT x FROM u WHERE x > t.a)', [1, 2, 3]],
		['EXISTS, ON', 'EXISTS (SELECT u.x FROM u JOIN v ON v.k = u.x AND v.k > t.a)', [1, 2]],
		['EXISTS, select list', 'EXISTS (SELECT x + t.a FROM u)', [1, 2, 3]],
		[
			'EXISTS, nested',
			'EXISTS (SELECT x FROM u WHERE x IN (SELECT k FROM v WHERE k > t.a))',
			[1, 2],
		],
		['EXISTS, FROM function', 'EXISTS (SELECT value FROM RANGE(1, t.a))', [1, 2, 3]],
	];

	cases.forEach(function ([name, condition, expected], i) {
		it(`${i + 1}. ${name}`, function () {
			assert.deepStrictEqual(alasql('SELECT COLUMN a FROM t WHERE ' + condition), expected);
		});
	});

	it('37. An uncorrelated subquery runs once per run', function () {
		assert.deepStrictEqual(count('SELECT COLUMN a FROM t WHERE a = (SELECT cnt(2))'), [[2], 1]);
		assert.deepStrictEqual(
			count('SELECT COLUMN a FROM t WHERE a IN (SELECT cnt(x) FROM u WHERE x > 2)'),
			[[3], 2]
		);
		assert.deepStrictEqual(
			count('SELECT COLUMN a FROM t WHERE a < ALL (SELECT cnt(x) FROM u WHERE x > 2)'),
			[[1, 2], 2]
		);
		assert.deepStrictEqual(count('SELECT COLUMN a FROM t WHERE EXISTS (SELECT cnt(x) FROM u)'), [
			[1, 2, 3],
			1,
		]);
	});

	it('38. A correlated subquery runs once per outer row', function () {
		assert.deepStrictEqual(count('SELECT COLUMN (SELECT cnt(t.a)) FROM t'), [[1, 2, 3], 3]);
		assert.deepStrictEqual(count('SELECT COLUMN a FROM t WHERE a IN (SELECT cnt(t.a))'), [
			[1, 2, 3],
			3,
		]);
	});

	it('39. EXISTS stops at the first row', function () {
		assert.deepStrictEqual(
			count('SELECT COLUMN a FROM t WHERE EXISTS (SELECT 1 FROM u WHERE cnt(x) > 0)'),
			[[1, 2, 3], 1]
		);
		assert.deepStrictEqual(
			count('SELECT COLUMN a FROM t WHERE EXISTS (SELECT 1 FROM u WHERE cnt(x) = t.a)'),
			[[1, 2, 3], 6]
		);
	});

	it('40. EXISTS reads every row when OFFSET can leave none', function () {
		assert.deepStrictEqual(
			count(
				'SELECT COLUMN a FROM t WHERE EXISTS (SELECT x FROM u WHERE cnt(x) > 0 LIMIT 1 OFFSET 3)'
			),
			[[1, 2, 3], 4]
		);
		assert.deepStrictEqual(
			count(
				'SELECT COLUMN a FROM t WHERE EXISTS (SELECT x FROM u WHERE cnt(x) > 0 LIMIT 1 OFFSET 4)'
			),
			[[], 4]
		);
	});

	it('41. An uncorrelated subquery that calls RANDOM runs once per run', function () {
		assert.strictEqual(new Set(alasql('SELECT COLUMN (SELECT RANDOM()) FROM u')).size, 1);
	});

	it('41a. An uncorrelated IN or NOT IN subquery that calls RANDOM or NOW runs once per run', function () {
		assert.deepStrictEqual(
			count('SELECT COLUMN a FROM t WHERE a IN (SELECT cnt(x) FROM u WHERE RANDOM() < 2)'),
			[[1, 2, 3], 4]
		);
		assert.deepStrictEqual(
			count(
				'SELECT COLUMN a FROM t WHERE a NOT IN (SELECT cnt(x) FROM u WHERE x > 2 AND RANDOM() < 2)'
			),
			[[1, 2], 2]
		);
		assert.deepStrictEqual(
			count('SELECT COLUMN a FROM t WHERE a IN (SELECT cnt(x) FROM u WHERE NOW() IS NOT NULL)'),
			[[1, 2, 3], 4]
		);
	});

	it('42. Correlation comes from the binding', function () {
		const correlated = sql => alasql.compile(sql).query.queriesfn[0].correlated;
		assert.strictEqual(
			correlated(
				'SELECT a FROM t WHERE a IN (SELECT u.x FROM u JOIN v ON v.k = u.x AND v.k = t.a)'
			),
			true
		);
		assert.strictEqual(
			correlated(
				'SELECT a FROM t WHERE EXISTS (SELECT 1 FROM u WHERE x IN (SELECT k FROM v WHERE k = t.a))'
			),
			true
		);
		// 4.x reads a bare outer name from the inner table (#2644)
		assert.strictEqual(
			correlated('SELECT a FROM t WHERE a IN (SELECT x FROM u WHERE x = a)'),
			false
		);
	});

	it('43. UPDATE still runs a scalar and an EXISTS subquery per row (#3145)', function () {
		alasql('CREATE TABLE s (b INT); INSERT INTO s VALUES (1),(2),(3),(4)');
		alasql('UPDATE s SET b = 10 WHERE b >= (SELECT MAX(b) FROM s) - 2');
		alasql('CREATE TABLE e (b INT); INSERT INTO e VALUES (1),(2),(3)');
		alasql('UPDATE e SET b = 0 WHERE EXISTS (SELECT 1 FROM e WHERE b = 1)');
		assert.deepStrictEqual(
			[alasql('SELECT COLUMN b FROM s'), alasql('SELECT COLUMN b FROM e')],
			[
				[1, 10, 3, 4],
				[0, 2, 3],
			]
		);
	});
});

describe('Test 3164 - A SELECT read as a table: a view, a FROM or JOIN subquery and a CTE', function () {
	const filename = __dirname + '/test3164.csv';
	const csv = `CSV("${filename}", {headers: true})`;
	const rows = [
		{a: 1, b: 2},
		{a: 3, b: 4},
	];

	before(function () {
		fs.writeFileSync(filename, 'a,b\n1,2\n3,4\n');
		alasql('CREATE DATABASE test3164b; USE test3164b');
		alasql('CREATE TABLE t (a INT); INSERT INTO t VALUES (1),(3)');
		alasql(`CREATE VIEW vf AS SELECT * FROM ${csv}`);
	});

	after(function () {
		alasql('DROP DATABASE test3164b');
		if (fs.existsSync(filename)) fs.unlinkSync(filename);
	});

	// Fail instead of hanging when the promise never settles
	function settle(promise) {
		return Promise.race([
			promise,
			new Promise((resolve, reject) =>
				setTimeout(() => reject(new Error('promise did not settle')), 1000)
			),
		]);
	}

	it('44. A view over a CSV file gives its rows (#3144)', async function () {
		assert.deepStrictEqual(await settle(alasql.promise('SELECT * FROM vf')), rows);
		assert.deepStrictEqual(
			await settle(alasql.promise('SELECT t.a, vf.b FROM t JOIN vf ON t.a = vf.a')),
			rows
		);
	});

	it('45. A FROM subquery, a JOIN subquery and a CTE over a CSV file give its rows', async function () {
		assert.deepStrictEqual(
			await settle(alasql.promise(`SELECT * FROM (SELECT * FROM ${csv}) s`)),
			rows
		);
		assert.deepStrictEqual(
			await settle(
				alasql.promise(`SELECT t.a, s.b FROM t JOIN (SELECT * FROM ${csv}) s ON t.a = s.a`)
			),
			rows
		);
		assert.deepStrictEqual(
			await settle(alasql.promise(`WITH c AS (SELECT * FROM ${csv}) SELECT * FROM c`)),
			rows
		);
		assert.deepStrictEqual(
			await settle(alasql.promise('WITH c AS (SELECT * FROM vf) SELECT * FROM c')),
			rows
		);
	});

	it('46. A view over a missing file rejects', async function () {
		alasql(`CREATE VIEW vmissing AS SELECT * FROM CSV("${__dirname}/test3164-missing.csv")`);
		await assert.rejects(
			settle(alasql.promise('SELECT * FROM vmissing')),
			error => error instanceof Error && error.code === 'ENOENT'
		);
	});

	it('47. A SELECT with a modifier of its own gives its rows when read as a table', function () {
		alasql('CREATE VIEW vc AS SELECT COLUMN a FROM t');
		assert.deepStrictEqual(alasql('SELECT * FROM vc'), [{a: 1}, {a: 3}]);
		assert.deepStrictEqual(alasql('SELECT * FROM (SELECT VALUE a FROM t) s'), [{a: 1}, {a: 3}]);
	});
});
