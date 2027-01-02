if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 2588 - null for NULL, behind the feature flag nullValue', function () {
	it('The build gives undefined, as in 4.x', function () {
		assert.strictEqual(alasql('SELECT VALUE NULL'), undefined);
		assert.deepStrictEqual(alasql('SELECT a, b FROM ?', [[{a: 1}]]), [{a: 1, b: undefined}]);
	});

	// The flag can only be set on the source, which a browser does not load
	if (typeof exports !== 'object') return;
	const {alasql: source, internal, featureFlag} = require('./lib/featureflags');

	const flag = {nullValue: 'null'};
	// The value of an expression with the flag, and both with and without it
	const withFlag = (expression, params) =>
		featureFlag(flag, alasql => alasql('SELECT VALUE ' + expression, params));
	const value = (expression, params) => [
		withFlag(expression, params),
		source('SELECT VALUE ' + expression, params),
	];

	describe('1. One function that tests for NULL and one that makes it', function () {
		it('A) isNull reads null and undefined alike, and nothing else as NULL', async function () {
			const {isNull} = await import('../src/engine/nullvalue.js');
			[null, undefined, {}.a].forEach(value => assert.strictEqual(isNull(value), true));
			[0, '', false, NaN, 'null', 'undefined', [], {}].forEach(value =>
				assert.strictEqual(isNull(value), false)
			);
		});

		it('B) makeNull gives undefined, and null with the flag', function () {
			assert.strictEqual(internal.makeNull(), undefined);
			featureFlag({nullValue: 'null'}, () => assert.strictEqual(internal.makeNull(), null));
			assert.strictEqual(internal.makeNull(), undefined);
		});
	});

	describe('2. Functions, CAST and unary operators', function () {
		// Calls that are not NULL. With any one argument as NULL they are
		const strict = [
			'ABS(-1)',
			'CEIL(1.5)',
			'CEILING(1.5)',
			'FLOOR(1.5)',
			'ROUND(1.5)',
			'ROUND(1.55, 1)',
			'EXP(1)',
			'SQRT(4)',
			'POWER(2, 3)',
			'MAX(1, 2)',
			'GREATEST(1, 2, 3)',
			'MIN(1, 2)',
			'LEAST(1, 2, 3)',
			"LEN('a')",
			"LENGTH('a')",
			"LOWER('A')",
			"LCASE('A')",
			"UPPER('a')",
			"UCASE('a')",
			"TRIM(' a ')",
			"LTRIM(' a ')",
			"RTRIM(' a ')",
			"SUBSTRING('abc', 2)",
			"SUBSTRING('abc', 2, 1)",
			"SUBSTR('abc', 2, 1)",
			"MID('abc', 2, 1)",
			"INSTR('abc', 'b')",
			"REPLACE('abc', 'b', 'x')",
			"REGEXP_LIKE('abc', 'b')",
			"ASCII('a')",
			'CHAR(65)',
			"DATE('2024-01-02')",
			"YEAR('2024-01-02')",
			"MONTH('2024-01-02')",
			"DAY('2024-01-02')",
			"DAYOFWEEK('2024-01-02')",
			"HOUR('2024-01-02 03:04:05')",
			"MINUTE('2024-01-02 03:04:05')",
			"SECOND('2024-01-02 03:04:05')",
			"DATE_ADD('2024-01-02', 1000)",
			"DATE_SUB('2024-01-02', 1000)",
			"DATEADD(day, 1, '2024-01-02')",
			"DATEDIFF(day, '2024-01-01', '2024-01-02')",
			"TIMESTAMPDIFF(day, '2024-01-01', '2024-01-02')",
			"Number('1')",
			'String(1)',
			'Boolean(1)',
		];
		// Each literal of a call, in turn, as the given text
		const withEach = (call, text) => {
			const literal = /'[^']*'|-?\b\d+(\.\d+)?/g;
			return call.match(literal).map((_, at) => {
				let i = 0;
				return call.replace(literal, old => (i++ === at ? text : old));
			});
		};

		it('A) A function of NULL is NULL, for null, undefined and NULL', function () {
			strict.forEach(function (call) {
				const [now, before] = value(call);
				assert.notStrictEqual(now, null, call);
				assert.deepStrictEqual(now, before, call);
				withEach(call, '?').forEach(text => {
					assert.strictEqual(withFlag(text, [null]), null, text + ' of null');
					assert.strictEqual(withFlag(text, [undefined]), null, text + ' of undefined');
				});
				withEach(call, 'NULL').forEach(text => assert.strictEqual(withFlag(text), null, text));
			});
		});

		it('B) The functions that handle NULL still do', function () {
			[
				['COALESCE(NULL, ?, 2)', 2],
				['COALESCE(NULL, ?)', null],
				['IFNULL(?, 2)', 2],
				['IFNULL(NULL, ?)', null],
				['NULLIF(1, 1)', null],
				['NULLIF(1, ?)', 1],
				['IIF(?, 1, 2)', 2],
				['IIF(1 = 1, ?, 2)', null],
				["CONCAT('a', ?, 'b')", 'ab'],
				["CONCAT_WS(',', 'a', ?, 'b')", 'a,b'],
				["CONCAT_WS(?, 'a', 'b')", null],
			].forEach(([call, expected]) => assert.strictEqual(withFlag(call, [null]), expected, call));
		});

		it('C) A result without a value is NULL, also for a function of the user', function () {
			source.fn.nothing2588 = () => undefined;
			source.fn.nan2588 = () => NaN;
			source.fn.same2588 = x => x;
			try {
				['SQRT(-1)', "ABS('a')", 'nothing2588()', 'nan2588()', 'same2588(NULL)'].forEach(call =>
					assert.strictEqual(withFlag('COALESCE(' + call + ", 'NULL')"), 'NULL', call)
				);
				assert.strictEqual(withFlag('nothing2588()'), null);
				assert.strictEqual(withFlag('same2588(0)'), 0);
			} finally {
				delete source.fn.nothing2588;
				delete source.fn.nan2588;
				delete source.fn.same2588;
			}
		});

		it('D) Calls in calls work out each argument once', function () {
			let calls = 0;
			source.fn.count2588 = x => (calls++, x);
			try {
				assert.strictEqual(withFlag("SUBSTRING(UPPER('abcd'), ABS(-2), LEN('ab'))"), 'BC');
				assert.strictEqual(withFlag('POWER(count2588(2), count2588(ABS(-3)))'), 8);
				assert.strictEqual(calls, 2);
			} finally {
				delete source.fn.count2588;
			}
		});

		it('E) CAST of NULL is NULL for every type', function () {
			[
				'INT',
				'INTEGER',
				'BIGINT',
				'FLOAT',
				'NUMBER',
				'DECIMAL(5,2)',
				'MONEY',
				'BOOLEAN',
				'STRING',
				'VARCHAR(3)',
				'CHAR(3)',
				'DATE',
				'DATETIME',
				'JSON',
			].forEach(function (type) {
				assert.strictEqual(withFlag('CAST(NULL AS ' + type + ')'), null, type);
				assert.strictEqual(withFlag('CAST(? AS ' + type + ')', [null]), null, type);
				assert.strictEqual(withFlag('CONVERT(' + type + ', ?)', [undefined]), null, type);
			});
			assert.deepStrictEqual(value('CAST(NULL AS INT)'), [null, 0]);
			assert.deepStrictEqual(value("CAST('12' AS INT)"), [12, 12]);
		});

		it('F) The unary operators give NULL for NULL', function () {
			['-', '+', '~'].forEach(function (op) {
				assert.strictEqual(withFlag(op + '?', [null]), null, op);
				assert.strictEqual(withFlag(op + '?', [undefined]), null, op);
			});
			assert.deepStrictEqual(value('-?', [3]), [-3, -3]);
			assert.deepStrictEqual(value("- -3 + +'4' - ABS(-(-5))"), [2, 2]);
			assert.strictEqual(withFlag("-'a'"), null);
		});
	});

	describe('3. Stored values', function () {
		beforeEach(function () {
			source('CREATE DATABASE test2588; USE test2588');
		});
		afterEach(function () {
			source('DROP DATABASE test2588');
		});
		// Runs the statements with the flag and gives the rows of the table t as they are stored
		const stored = (...statements) =>
			featureFlag(flag, function (alasql) {
				statements.forEach(s => (Array.isArray(s) ? alasql(...s) : alasql(s)));
				return alasql.tables.t.data;
			});

		it('A) INSERT stores null in every type, and never NaN or 0', function () {
			const types = 'INT FLOAT NUMBER MONEY INTEGER DECIMAL STRING DATE Date String BOOLEAN JSON';
			types.split(' ').forEach(function (type) {
				[
					['INSERT INTO t VALUES (1, NULL)'],
					['INSERT INTO t VALUES (1, ?)', [null]],
					['INSERT INTO t VALUES (1, ?)', [undefined]],
					['INSERT INTO t (a, b) VALUES (1, NULL)'],
					['INSERT INTO t (a, b) VALUES (1, ?)', [null]],
					['INSERT INTO t (a) VALUES (1)'],
					['INSERT INTO t SET a = 1, b = NULL'],
					['INSERT INTO t VALUES (1, DEFAULT)'],
					['INSERT INTO t VALUES ?', [[{a: 1}]]],
					['INSERT INTO t VALUES ?', [[{a: 1, b: undefined}]]],
					['INSERT INTO t VALUES {a: 1}'],
					['INSERT INTO t SELECT a FROM ?', [[{a: 1}]]],
					['INSERT INTO t SELECT a, b FROM ?', [[{a: 1}]]],
					['SELECT a, b INTO t FROM ?', [[{a: 1}]]],
					['SELECT a INTO t FROM ?', [[{a: 1}]]],
				].forEach(function (insert) {
					const rows = stored('CREATE TABLE t (a INT, b ' + type + ')', insert, ['SELECT 1']);
					assert.deepStrictEqual(rows, [{a: 1, b: null}], type + ' ' + insert[0]);
					assert.deepStrictEqual(Object.keys(rows[0]), ['a', 'b'], type + ' ' + insert[0]);
					source('DROP TABLE t');
				});
			});
		});

		it('B) Values that are not NULL are converted as before', function () {
			const rows = stored(
				'CREATE TABLE t (a INT, b STRING, c Date)',
				"INSERT INTO t VALUES ('5', 'x', '2024-01-02'), ('', '', '2024-01-02')",
				"INSERT INTO t (a) VALUES ('x')"
			);
			const c = new Date('2024-01-02');
			assert.deepStrictEqual(rows, [
				{a: 5, b: 'x', c},
				{a: 0, b: '', c},
				{a: null, b: null, c: null},
			]);
		});

		it('C) A default is used where no value is given, and not for NULL', function () {
			const create = 'CREATE TABLE t (a INT, b INT DEFAULT 7, c INT)';
			const rows = stored(
				create,
				'INSERT INTO t (a) VALUES (1)',
				'INSERT INTO t (a, b) VALUES (2, NULL)',
				'INSERT INTO t (a, b) VALUES (3, DEFAULT)',
				'INSERT INTO t SELECT 4 AS a',
				['INSERT INTO t VALUES ?', [[{a: 5}, {a: 6, b: null}]]],
				'INSERT INTO t DEFAULT VALUES'
			);
			assert.deepStrictEqual(rows, [
				{a: 1, b: 7, c: null},
				{a: 2, b: null, c: null},
				{a: 3, b: 7, c: null},
				{a: 4, b: 7, c: null},
				{a: 5, b: 7, c: null},
				{a: 6, b: null, c: null},
				{a: null, b: 7, c: null},
			]);
		});

		it('D) The rows of the caller stay as they are', function () {
			const given = [{a: 1}];
			const rows = stored('CREATE TABLE t (a INT, b INT)', ['INSERT INTO t VALUES ?', [given]]);
			assert.deepStrictEqual(rows, [{a: 1, b: null}]);
			assert.deepStrictEqual(given, [{a: 1}]);
			featureFlag(flag, function (alasql) {
				alasql('INSERT INTO ? (a, b) VALUES (2, NULL)', [given]);
				alasql('UPDATE ? SET c = NULL WHERE a = 1', [given]);
			});
			assert.deepStrictEqual(given, [
				{a: 1, c: null},
				{a: 2, b: null},
			]);
		});

		it('D2) INSERT SELECT stores its own copy of a value, for columns in any order', function () {
			const day = new Date('2024-01-02');
			const given = [
				{a: 1, b: {x: [1]}, c: day},
				{c: day, b: {x: [1]}, a: 1},
				{a: 1, b: new Number(NaN), c: new String('x')},
				{a: NaN, b: undefined, c: null, d: 4},
			];
			const rows = stored('CREATE TABLE t (a INT, b JSON, c JSON)', [
				'INSERT INTO t SELECT * FROM ?',
				[given],
			]);
			assert.deepStrictEqual(rows, [
				{a: 1, b: {x: [1]}, c: day},
				{a: 1, b: {x: [1]}, c: day},
				{a: 1, b: null, c: 'x'},
				{a: null, b: null, c: null, d: 4},
			]);
			rows.slice(0, 2).forEach(function (row, i) {
				assert.deepStrictEqual(Object.keys(row), ['a', 'b', 'c']);
				assert.notStrictEqual(row.b, given[i].b);
				assert.notStrictEqual(row.c, day);
			});
		});

		it('E) A table without declared columns keeps the keys it is given', function () {
			const rows = stored('CREATE TABLE t', 'INSERT INTO t VALUES {a: 1}', [
				'INSERT INTO t VALUES ?',
				[[{b: 2}]],
			]);
			assert.deepStrictEqual(rows, [{a: 1}, {b: 2}]);
		});

		it('F) UPDATE and ALTER TABLE ADD COLUMN store null', function () {
			const rows = stored(
				'CREATE TABLE t (a INT, b INT)',
				'INSERT INTO t VALUES (1, 2)',
				"UPDATE t SET b = ABS('x')",
				'ALTER TABLE t ADD COLUMN c INT',
				'INSERT INTO t (a) VALUES (2)',
				'UPDATE t SET a = NULL WHERE a = 2'
			);
			assert.deepStrictEqual(rows, [
				{a: 1, b: null, c: null},
				{a: null, b: null, c: null},
			]);
		});

		it('G) NOT NULL refuses a NULL in every type', function () {
			featureFlag(flag, function (alasql) {
				['INT', 'FLOAT', 'INTEGER', 'STRING', 'Date'].forEach(function (type) {
					alasql('CREATE TABLE t (a INT, b ' + type + ' NOT NULL)');
					[
						['INSERT INTO t VALUES (1, NULL)'],
						['INSERT INTO t VALUES (1, ?)', [null]],
						['INSERT INTO t (a) VALUES (1)'],
						['INSERT INTO t VALUES ?', [[{a: 1}]]],
						['INSERT INTO t SELECT 1 AS a'],
					].forEach(insert =>
						assert.throws(
							() => alasql(...insert),
							/Wrong NULL value in NOT NULL column b/,
							insert[0]
						)
					);
					alasql("INSERT INTO t VALUES (1, '1')");
					assert.throws(() => alasql('UPDATE t SET b = NULL'), /Wrong NULL value in NOT NULL/);
					alasql('DROP TABLE t');
				});
			});
		});

		it('H) NULL is one value for a key, an identity and a foreign key', function () {
			featureFlag(flag, function (alasql) {
				alasql('CREATE TABLE p (id INT PRIMARY KEY)');
				alasql('CREATE TABLE t (i INT IDENTITY, u INT UNIQUE, f INT REFERENCES p(id))');
				alasql('INSERT INTO p VALUES (0)');
				alasql('INSERT INTO t (u, f) VALUES (NULL, NULL)');
				assert.throws(() => alasql('INSERT INTO t (f) VALUES (0)'), /unique index/);
				assert.throws(() => alasql('INSERT INTO t (u) VALUES (?)', [undefined]), /unique index/);
				alasql('INSERT INTO t VALUES (NULL, 0, 0)');
				assert.deepStrictEqual(alasql.tables.t.data, [
					{i: 1, u: null, f: null},
					{i: 2, u: 0, f: 0},
				]);
			});
		});

		it('I) A stored NULL is found and counted as one', function () {
			featureFlag(flag, function (alasql) {
				alasql('CREATE TABLE t (a INT, b INT)');
				alasql('INSERT INTO t VALUES (1, 15), (2, NULL), (3, 25)');
				assert.deepStrictEqual(alasql('SELECT COUNT(b) AS n, AVG(b) AS v FROM t'), [{n: 2, v: 20}]);
				assert.deepStrictEqual(alasql('SELECT a FROM t WHERE b IS NULL'), [{a: 2}]);
			});
		});

		it('J) REPLACE writes every column once, in the order of the table', function () {
			let defaults = 0;
			source.fn.default2588 = () => (defaults++, 7);
			try {
				[
					['REPLACE INTO t (a) VALUES (1)'],
					['REPLACE INTO t VALUES {a: 1}'],
					['REPLACE INTO t VALUES ?', [[{a: 1}]]],
					['INSERT OR REPLACE INTO t SELECT 1 AS a'],
				].forEach(function (replace) {
					const rows = stored(
						'CREATE TABLE t (a INT PRIMARY KEY, b INT, c INT DEFAULT default2588())',
						'INSERT INTO t VALUES (1, 2, 3)',
						replace
					);
					assert.deepStrictEqual(rows, [{a: 1, b: null, c: 7}], replace[0]);
					assert.deepStrictEqual(Object.keys(rows[0]), ['a', 'b', 'c'], replace[0]);
					// INSERT works the default out as well, also where a value is given
					assert.strictEqual(defaults, 2, replace[0]);
					defaults = 0;
					source('DROP TABLE t');
				});
			} finally {
				delete source.fn.default2588;
			}
		});
	});

	describe('4. The literal NULL, parameters and variables', function () {
		const run = (sql, params) => featureFlag(flag, alasql => alasql(sql, params));

		it('A) The literal NULL is null', function () {
			assert.deepStrictEqual(value('NULL'), [null, undefined]);
			assert.deepStrictEqual(run('SELECT NULL AS a, ARRAY[1, NULL] AS b'), [
				{a: null, b: [1, null]},
			]);
			assert.deepStrictEqual(run('SELECT {a: NULL, b: {c: NULL}} AS a'), [
				{a: {a: null, b: {c: null}}},
			]);
			// A JSON value of one true, false or number has code that is no text
			['@true', '@false', '@5', '@{a: 1}', '@[1, NULL]'].forEach(json =>
				assert.deepStrictEqual(withFlag(json), run('SELECT ' + json + ' AS v')[0].v, json)
			);
			assert.strictEqual(withFlag('@true'), true);
		});

		it('B) A parameter that is not there or undefined is null', function () {
			assert.deepStrictEqual(value('?', [undefined]), [null, undefined]);
			assert.deepStrictEqual(value('?', [null]), [null, null]);
			assert.deepStrictEqual(value('?', []), [null, undefined]);
			assert.deepStrictEqual(value(':a', {}), [null, undefined]);
			assert.deepStrictEqual(value('$a', {a: undefined}), [null, undefined]);
			[0, '', false, 'undefined'].forEach(given =>
				assert.deepStrictEqual(value('?', [given]), [given, given])
			);
		});

		it('C) A parameter keeps its place as a list, a source and a limit', function () {
			const rows = [{a: 1}, {a: 2}, {a: 3}];
			assert.deepStrictEqual(run('SELECT a FROM ? WHERE a IN (?, ?)', [rows, 1, 2]), [
				{a: 1},
				{a: 2},
			]);
			assert.deepStrictEqual(run('SELECT a FROM ? WHERE a IN @(?)', [rows, [1, 2]]), [
				{a: 1},
				{a: 2},
			]);
			assert.deepStrictEqual(run('SELECT a FROM ? LIMIT ?', [rows, 1]), [{a: 1}]);
			assert.deepStrictEqual(run('SELECT a FROM ? WHERE ? IS NULL', [rows.slice(1, 2)]), [{a: 2}]);
		});

		it('D) A variable is null when it is not set or set to NULL, in every type', function () {
			featureFlag(flag, function (alasql) {
				const read = name => alasql('SELECT VALUE @' + name);
				try {
					assert.strictEqual(read('t2588'), null);
					alasql('SET @t2588 = NULL');
					assert.strictEqual(alasql.vars.t2588, null);
					['INT', 'FLOAT', 'STRING', 'DATE', 'BOOLEAN', 'DECIMAL(5,2)'].forEach(function (type) {
						alasql('DECLARE @t2588 ' + type + ' = NULL');
						assert.strictEqual(alasql.vars.t2588, null, type);
						alasql("SET @t2588 = '1'");
						assert.notStrictEqual(alasql.vars.t2588, null, type);
						alasql('SET @t2588 = ?', [undefined]);
						assert.strictEqual(alasql.vars.t2588, null, type);
					});
					alasql('SET @t2588 = {a: 1}');
					delete alasql.declares.t2588;
					alasql('SET @t2588 = {a: 1}');
					alasql('SET @t2588->a = NULL');
					assert.deepStrictEqual(alasql.vars.t2588, {a: null});
				} finally {
					delete alasql.vars.t2588;
					delete alasql.declares.t2588;
				}
			});
		});

		it('E) A parameter can be set', function () {
			const params = {a: 1};
			run('SET $a = NULL', params);
			assert.deepStrictEqual(params, {a: null});
		});
	});

	describe('5. Aggregates', function () {
		const run = (sql, params) => featureFlag(flag, alasql => alasql(sql, params));
		const nulls = [null, undefined, NaN];
		const skip = 'SUM TOTAL MIN MAX AVG COUNT GROUP_CONCAT MEDIAN MODE QUART QUART2 QUART3 VAR VARP'
			.concat(' STDEV STDEVP STDDEV STD')
			.split(' ');
		const rowsOf = values => values.map(v => (v === undefined ? {g: 1} : {g: 1, v}));

		it('A) A group is as it would be without its rows that are NULL', function () {
			const d1 = new Date(Date.UTC(2020, 0, 1));
			const d2 = new Date(Date.UTC(2021, 5, 5));
			const sets = [[3, 1, 2, 2], [0, 5], [7], [3n, 1n, 1n], ['10', '9', '9'], ['b', 'a', 'a']];
			sets.push([d2, d1, d1], [1, 'a', 2], ['a', 1, 2], ['a', 'b', 'c']);
			sets.forEach(function (values) {
				skip.forEach(function (name) {
					['', 'DISTINCT '].forEach(function (distinct) {
						if (distinct && !/^(SUM|TOTAL|MIN|MAX|AVG|COUNT)$/.test(name)) return;
						const sql = 'SELECT g, ' + name + '(' + distinct + 'v) AS r FROM ? GROUP BY g';
						const result = function (list) {
							try {
								return run(sql, [rowsOf(list)]);
							} catch (err) {
								return err.constructor.name;
							}
						};
						const expected = result(values);
						nulls.forEach(function (none) {
							for (let at = 0; at <= values.length; at++) {
								const list = values.slice(0, at).concat(none, none, values.slice(at));
								assert.deepStrictEqual(result(list), expected, sql + ' ' + list.map(String));
							}
						});
					});
				});
			});
		});

		it('B) Without a value the result is null, and 0 for COUNT and TOTAL', function () {
			skip.concat('FIRST', 'LAST').forEach(function (name) {
				const none = /^(COUNT|TOTAL)$/.test(name) ? 0 : null;
				nulls.forEach(function (value) {
					[[value], [value, value]].forEach(list =>
						['', ' GROUP BY g'].forEach(group =>
							assert.deepStrictEqual(
								run('SELECT ' + name + '(v) AS r FROM ?' + group, [rowsOf(list)]),
								[{r: none}],
								name + ' ' + list + group
							)
						)
					);
				});
				// SUM over no rows is 0 as in 4.x (#2696)
				const noRows = name === 'SUM' ? 0 : none;
				assert.deepStrictEqual(
					run('SELECT ' + name + '(v) AS r FROM ?', [[]]),
					[{r: noRows}],
					name
				);
			});
		});

		it('C) ARRAY, FIRST and LAST keep a NULL, as null', function () {
			const rows = rowsOf([undefined, 1, null, NaN, 1]);
			assert.deepStrictEqual(
				run('SELECT ARRAY(v) AS a, FIRST(v) AS f, LAST(v) AS l, COUNT(*) AS n FROM ?', [rows]),
				[{a: [null, 1, null, null, 1], f: null, l: 1, n: 5}]
			);
			assert.deepStrictEqual(run('SELECT ARRAY(DISTINCT v) AS a FROM ?', [rows]), [{a: [null, 1]}]);
			assert.deepStrictEqual(run('SELECT ARRAY(v) AS a FROM ?', [[]]), [{a: null}]);
		});

		it('D) The text null is not NULL', function () {
			const rows = rowsOf([null, 'null', 'undefined', undefined, 'NaN', NaN]);
			assert.deepStrictEqual(run('SELECT COUNT(DISTINCT v) AS n, COUNT(v) AS m FROM ?', [rows]), [
				{n: 3, m: 3},
			]);
		});

		it('E) HAVING, ORDER BY and an expression read the same result', function () {
			const rows = [{g: 1}, {g: 2, v: 2}, {g: 2}, {g: 3, v: null}, {g: 3, v: 1}];
			const from = ' FROM ? GROUP BY g ';
			assert.deepStrictEqual(
				run('SELECT g, SUM(v) AS s' + from + 'HAVING SUM(v) IS NULL', [rows]),
				[{g: 1, s: null}]
			);
			assert.deepStrictEqual(run('SELECT g, COALESCE(SUM(v), 0) AS s' + from, [rows]), [
				{g: 1, s: 0},
				{g: 2, s: 2},
				{g: 3, s: 1},
			]);
			assert.deepStrictEqual(
				run('SELECT g, AVG(v) AS a' + from + 'ORDER BY AVG(v) DESC', [rows])[0],
				{
					g: 2,
					a: 2,
				}
			);
		});

		it('F) The value of a function call is tested, and not its argument (#3271)', function () {
			const rows = [{n: 1}, {n: null}, {n: 2}];
			assert.deepStrictEqual(
				run('SELECT SUM(COALESCE(n, 7)) AS s, MAX(COALESCE(n, 7)) AS m FROM ?', [rows]),
				[{s: 10, m: 7}]
			);
		});

		it('G) An aggregate of the user gets null', function () {
			featureFlag(flag, function (alasql) {
				alasql.aggr.SEEN2588 = (v, s, stage) =>
					stage === 1 ? [v] : stage === 2 ? s.concat([v]) : s.length > 3 ? undefined : s;
				try {
					const sql = 'SELECT SEEN2588(v) AS r FROM ?';
					assert.deepStrictEqual(alasql(sql, [rowsOf([undefined, 1, NaN])]), [
						{r: [null, 1, null]},
					]);
					assert.deepStrictEqual(alasql(sql, [rowsOf([1, 2, 3, 4])]), [{r: null}]);
				} finally {
					delete alasql.aggr.SEEN2588;
				}
			});
		});

		it('H) A window aggregate', function () {
			const rows = [{g: 1, v: 1}, {g: 1}, {g: 2, v: null}];
			assert.deepStrictEqual(
				run('SELECT g, v, SUM(v) OVER (PARTITION BY g) AS s FROM ?', [rows]).map(row => row.s),
				[1, 1, null]
			);
		});
	});

	describe('6. Arithmetic and comparisons', function () {
		const run = (sql, params) => featureFlag(flag, alasql => alasql(sql, params));

		it('A) An operator with a NULL is null', function () {
			const binary = '= <> != < > <= >= + - * / % ^ LIKE'.split(' ').map(op => '#1 ' + op + ' #2');
			const ops = binary.concat('#1 NOT LIKE #2', '#1 BETWEEN #2 AND 5', '#1 NOT BETWEEN 1 AND #2');
			ops.push('#1 IN (#2, #2)', '#1 NOT IN (#2, 7)');
			ops.forEach(function (op) {
				[null, undefined, NaN].forEach(function (none) {
					const left = op.replace('#1', '(?)').replace(/#2/g, '1');
					assert.strictEqual(withFlag(left, [none]), null, left);
					if (/ IN /.test(op)) return;
					const right = op.replace('#1', '1').replace('#2', '(?)');
					assert.strictEqual(withFlag(right, [none]), null, right);
				});
				const both = op.replace('#1', '2').replace(/#2/g, '3');
				assert.notStrictEqual(withFlag(both), null, both);
				assert.strictEqual(withFlag(both), source('SELECT VALUE ' + both), both);
			});
		});

		it('B) A result that is no value is null', function () {
			assert.deepStrictEqual(value("'a' * 1"), [null, undefined]);
			assert.deepStrictEqual(value('5 % 0'), [null, undefined]);
			assert.deepStrictEqual(value('{a: 1}->b'), [null, undefined]);
			assert.deepStrictEqual(value('{a: 1}->a'), [1, 1]);
			assert.strictEqual(withFlag("('a' * 1) IS NULL"), true);
			assert.strictEqual(withFlag('? IS NOT NULL', [NaN]), false);
		});

		it('C) ANY and ALL over a NULL are not true', function () {
			const rows = [{b: null}, {}, {b: NaN}, {b: 9}];
			const any = op => value('5 ' + op + ' ANY (SELECT b FROM ?)', [rows]);
			assert.deepStrictEqual(any('>'), [false, true]);
			assert.strictEqual(any('<')[0], true);
			assert.strictEqual(any('<>')[0], true);
			assert.strictEqual(any('=')[0], false);
			const all = op => value('5 ' + op + ' ALL (SELECT b FROM ?)', [[{b: null}, {b: 1}]]);
			assert.deepStrictEqual(all('>'), [false, true]);
			assert.strictEqual(all('<>')[0], false);
			assert.strictEqual(withFlag('5 > ALL (SELECT b FROM ?)', [[{b: 4}, {b: 1}]]), true);
			assert.deepStrictEqual(value('5 > ANY (1, NULL)'), [true, undefined]);
			assert.strictEqual(withFlag('5 > ANY (9, NULL)'), false);
			assert.strictEqual(withFlag('5 > ALL (1, NULL)'), false);
			assert.strictEqual(withFlag('NULL > ANY (1, 2)'), null);
		});

		it('D) A value is IN a list that also has a NULL', function () {
			assert.deepStrictEqual(value('1 IN (?, ?)', [1, null]), [true, undefined]);
			assert.strictEqual(withFlag('1 IN (?, ?)', [2, null]), false);
			assert.strictEqual(withFlag('1 IN (1, NULL)'), true);
			assert.strictEqual(withFlag('1 NOT IN (?, ?)', [2, null]), null);
		});

		it('E) WHERE keeps the same rows for null, undefined and a missing key', function () {
			const rows = [{i: 1, a: 1}, {i: 2, a: null}, {i: 3, a: undefined}, {i: 4}, {i: 5, a: NaN}];
			const ids = where => run('SELECT COLUMN i FROM ? WHERE ' + where, [rows]);
			assert.deepStrictEqual(ids('a IS NULL'), [2, 3, 4, 5]);
			assert.deepStrictEqual(ids('a IS NOT NULL'), [1]);
			['a = 1', 'a < 5', 'a + 1 = 2', 'a BETWEEN 0 AND 5', 'a IN (1, 2)', 'a <> 7'].forEach(where =>
				assert.deepStrictEqual(ids(where), [1], where)
			);
			assert.deepStrictEqual(ids('a = NULL'), []);
			assert.deepStrictEqual(ids('a + 1 IS NULL'), [2, 3, 4, 5]);
		});
	});

	describe('7. CASE, the modifiers and a subquery with no result', function () {
		const run = (sql, params) => featureFlag(flag, alasql => alasql(sql, params));

		it('A) CASE without a match is null, and NULL is no match', function () {
			assert.deepStrictEqual(value('CASE WHEN 1 = 2 THEN 5 END'), [null, undefined]);
			assert.deepStrictEqual(value('CASE 1 WHEN 2 THEN 5 END'), [null, undefined]);
			assert.strictEqual(withFlag('CASE WHEN NULL THEN 1 ELSE 2 END'), 2);
			assert.strictEqual(withFlag('CASE WHEN 1 = 1 THEN NULL ELSE 2 END'), null);
			assert.strictEqual(withFlag('CASE 1 WHEN 1 THEN 5 ELSE 2 END'), 5);
			assert.strictEqual(withFlag('CASE 1 WHEN NULL THEN 5 WHEN 1 THEN 6 END'), 6);
			assert.deepStrictEqual(value('CASE NULL WHEN NULL THEN 1 ELSE 2 END'), [2, 1]);
			assert.strictEqual(withFlag('CASE ? WHEN ? THEN 1 ELSE 2 END', [null, undefined]), 2);
			assert.strictEqual(withFlag('COALESCE(CASE WHEN 1 = 2 THEN 5 END, 7)'), 7);
		});

		it('B) The modifiers give null without a row', function () {
			['VALUE', 'ROW', 'MATRIX', 'INDEX', 'TEXTSTRING'].forEach(function (modifier) {
				const sql = 'SELECT ' + modifier + ' a, b FROM ?';
				assert.strictEqual(run(sql, [[]]), null, modifier);
				assert.strictEqual(source(sql, [[]]), undefined, modifier);
			});
			assert.deepStrictEqual(run('SELECT COLUMN a FROM ?', [[]]), []);
			assert.deepStrictEqual(run('SELECT a FROM ?', [[]]), []);
		});

		it('C) The modifiers give null for a column that a row does not have', function () {
			const rows = [{a: 1}, {b: 2}];
			assert.strictEqual(run('SELECT VALUE b FROM ?', [rows]), null);
			assert.deepStrictEqual(run('SELECT ROW a, b FROM ?', [rows]), [1, null]);
			assert.deepStrictEqual(run('SELECT COLUMN a FROM ?', [rows]), [1, null]);
			assert.deepStrictEqual(run('SELECT MATRIX a, b FROM ?', [rows]), [
				[1, null],
				[null, 2],
			]);
			assert.deepStrictEqual(run('SELECT INDEX a, b FROM ?', [rows.slice(0, 1)]), {1: null});
			assert.deepStrictEqual(rows, [{a: 1}, {b: 2}]);
		});

		it('D) A scalar subquery without a row is null', function () {
			const rows = [{a: 1}, {a: 2}];
			assert.deepStrictEqual(run('SELECT (SELECT a FROM ? WHERE a > 5) AS r', [rows]), [{r: null}]);
			assert.deepStrictEqual(
				run('SELECT a, (SELECT b.a FROM ? b WHERE b.a = a.a + 1) AS r FROM ? a', [rows, rows]),
				[
					{a: 1, r: 2},
					{a: 2, r: null},
				]
			);
			assert.deepStrictEqual(
				run('SELECT a FROM ? WHERE (SELECT b FROM ?) IS NULL', [rows, []]),
				rows
			);
			assert.strictEqual(run('SELECT VALUE COALESCE((SELECT a FROM ?), 3)', [[]]), 3);
		});
	});

	describe('8. One NULL in GROUP BY, DISTINCT and the set operations', function () {
		const run = (sql, params) => featureFlag(flag, alasql => alasql(sql, params));
		const rows = [
			{i: 1, a: null},
			{i: 2, a: undefined},
			{i: 3},
			{i: 4, a: NaN},
			{i: 5, a: 'null'},
			{i: 6, a: 'undefined'},
			{i: 7, a: ''},
		];

		it('A) GROUP BY has one group for NULL, and its key is null', function () {
			assert.deepStrictEqual(run('SELECT a, COUNT(*) AS n FROM ? GROUP BY a', [rows]), [
				{a: null, n: 4},
				{a: 'null', n: 1},
				{a: 'undefined', n: 1},
				{a: '', n: 1},
			]);
			assert.deepStrictEqual(
				run('SELECT 1 AS b, a, COUNT(*) AS n FROM ? GROUP BY 1, a', [rows]).map(row => row.n),
				[4, 1, 1, 1]
			);
			assert.deepStrictEqual(
				run('SELECT a + 1 AS b, COUNT(*) AS n FROM ? GROUP BY a + 1', [[{}]]),
				[{b: null, n: 1}]
			);
			assert.deepStrictEqual(
				run('SELECT a, COUNT(*) AS n FROM ? GROUP BY ROLLUP(a)', [rows.slice(0, 3)]),
				[
					{a: null, n: 3},
					{a: null, n: 3},
				]
			);
		});

		it('B) DISTINCT has one NULL', function () {
			const distinct = run('SELECT DISTINCT a FROM ?', [rows]);
			assert.strictEqual(distinct.length, 4);
			assert.strictEqual(distinct.filter(row => row.a == null || row.a !== row.a).length, 1);
			assert.strictEqual(run('SELECT DISTINCT a FROM ? ORDER BY a', [rows]).length, 4);
			assert.deepStrictEqual(
				run('SELECT COLUMN DISTINCT a FROM ?', [[{a: null}, {a: 'x'}, {}, {a: 'null'}]]),
				[null, 'x', 'null']
			);
			assert.strictEqual(run('SELECT DISTINCT ON (a) i FROM ?', [rows]).length, 4);
		});

		it('C) DISTINCT * reads a column that the first row does not have', function () {
			const list = [{a: 1}, {a: 1, b: 2}, {a: 1, b: null}];
			assert.strictEqual(run('SELECT DISTINCT * FROM ?', [list]).length, 2);
			assert.strictEqual(source('SELECT DISTINCT * FROM ?', [list]).length, 1);
		});

		it('D) UNION, EXCEPT and INTERSECT read every NULL alike', function () {
			const date = new Date(Date.UTC(2024, 0, 1));
			[1, date, {b: 1}].forEach(function (b) {
				const nulls = [{b, a: null}, {b, a: undefined}, {b}, {b, a: NaN}];
				nulls.forEach(function (left) {
					nulls.forEach(function (right) {
						const count = op =>
							run('SELECT * FROM ? ' + op + ' SELECT * FROM ?', [[left], [right]]).length;
						assert.strictEqual(count('UNION'), 1);
						assert.strictEqual(count('EXCEPT'), 0);
						assert.strictEqual(count('INTERSECT'), 1);
						assert.strictEqual(count('UNION ALL'), 2);
					});
				});
				const count = op =>
					run('SELECT b, a FROM ? ' + op + ' SELECT b, a FROM ?', [[{b}], [{b, a: 'null'}]]).length;
				assert.strictEqual(count('UNION'), 2);
				assert.strictEqual(count('EXCEPT'), 1);
			});
		});

		it('E) The rows of the caller stay as they are', function () {
			const left = [{a: 1, b: undefined}];
			const right = [{a: 1}];
			run('SELECT * FROM ? UNION SELECT * FROM ?', [left, right]);
			assert.deepStrictEqual(left, [{a: 1, b: undefined}]);
			assert.deepStrictEqual(right, [{a: 1}]);
		});
	});

	describe('9. Outer joins', function () {
		const create = [
			'CREATE DATABASE test2588; USE test2588',
			'CREATE TABLE a (id INT, k INT, x STRING)',
			'CREATE TABLE b (k INT, y STRING)',
			"INSERT INTO a VALUES (1, 1, 'a1'), (2, 2, 'a2')",
			"INSERT INTO b VALUES (1, 'b1'), (3, 'b3')",
		];
		beforeEach(function () {
			featureFlag(flag, alasql => create.forEach(sql => alasql(sql)));
		});
		afterEach(function () {
			source('DROP DATABASE test2588');
		});
		const run = (sql, params) => featureFlag(flag, alasql => alasql(sql, params));

		it('A) A named column of the side without a match is null', function () {
			const select = 'SELECT a.x, b.y FROM a ';
			const matched = {x: 'a1', y: 'b1'};
			const left = {x: 'a2', y: null};
			const right = {x: null, y: 'b3'};
			assert.deepStrictEqual(run(select + 'LEFT JOIN b ON a.k = b.k'), [matched, left]);
			assert.deepStrictEqual(run(select + 'RIGHT JOIN b ON a.k = b.k'), [matched, right]);
			assert.deepStrictEqual(run(select + 'OUTER JOIN b ON a.k = b.k'), [matched, left, right]);
			assert.deepStrictEqual(run(select + 'LEFT JOIN b ON a.k = b.k WHERE b.y IS NULL'), [left]);
		});

		it('B) SELECT * has every declared column, and a shared one from the side that has it', function () {
			assert.deepStrictEqual(run('SELECT * FROM a OUTER JOIN b ON a.k = b.k'), [
				{id: 1, k: 1, x: 'a1', y: 'b1'},
				{id: 2, k: 2, x: 'a2', y: null},
				{id: null, k: 3, x: null, y: 'b3'},
			]);
			assert.deepStrictEqual(run('SELECT * FROM a LEFT JOIN b USING k'), [
				{id: 1, k: 1, x: 'a1', y: 'b1'},
				{id: 2, k: 2, x: 'a2', y: null},
			]);
			assert.deepStrictEqual(run('SELECT b.* FROM a LEFT JOIN b USING k'), [
				{k: 1, y: 'b1'},
				{k: null, y: null},
			]);
		});

		it('C) A subquery and OUTER APPLY', function () {
			assert.deepStrictEqual(
				run('SELECT * FROM a LEFT JOIN (SELECT k, y FROM b) s ON a.k = s.k')[1],
				{id: 2, k: 2, x: 'a2', y: null}
			);
			assert.deepStrictEqual(
				run('SELECT a.id, s.y FROM a OUTER APPLY (SELECT y FROM b WHERE b.k = a.k) s'),
				[
					{id: 1, y: 'b1'},
					{id: 2, y: null},
				]
			);
		});

		it('D) Grouping, COUNT and a chain of joins', function () {
			assert.deepStrictEqual(
				run(
					'SELECT b.y, COUNT(b.y) AS n, COUNT(*) AS m FROM a LEFT JOIN b ON a.k = b.k GROUP BY b.y'
				),
				[
					{y: 'b1', n: 1, m: 1},
					{y: null, n: 0, m: 1},
				]
			);
			assert.deepStrictEqual(
				run(
					'SELECT a.id, b.y, c.y AS z FROM a LEFT JOIN b ON a.k = b.k LEFT JOIN b c ON c.k = b.k'
				),
				[
					{id: 1, y: 'b1', z: 'b1'},
					{id: 2, y: null, z: null},
				]
			);
		});

		it('E) The row of the side without a match is a new one each time', function () {
			const rows = run('SELECT b._ AS r FROM a LEFT JOIN b ON a.k = b.k AND b.k > 5');
			assert.deepStrictEqual(rows, [{r: {k: null, y: null}}, {r: {k: null, y: null}}]);
			assert.notStrictEqual(rows[0].r, rows[1].r);
		});
	});

	describe('10. Columns that a row does not have', function () {
		const run = (sql, params) => featureFlag(flag, alasql => alasql(sql, params));
		const rows = [{i: 1, a: 5}, {i: 2}, {i: 3, a: null}, {i: 4, a: NaN}, {i: 5, a: undefined}];
		const nulls = name => rows.map((row, at) => ({[name]: at === 0 ? 5 : null}));

		it('A) A column of the select list is null', function () {
			assert.deepStrictEqual(run('SELECT a FROM ?', [rows]), nulls('a'));
			assert.deepStrictEqual(run('SELECT t.a AS b FROM ? t', [rows]), nulls('b'));
			assert.deepStrictEqual(run('SELECT a FROM (SELECT * FROM ?) t', [rows]), nulls('a'));
			assert.deepStrictEqual(run('SELECT nosuch FROM ?', [[{a: 1}]]), [{nosuch: null}]);
			assert.deepStrictEqual(run('SELECT a->b AS c FROM ?', [[{a: {}}, {}]]), [
				{c: null},
				{c: null},
			]);
			assert.deepStrictEqual(
				run('SELECT x.a, y.b FROM ? x JOIN ? y ON x.i = y.i WHERE x.i = 2', [rows, rows]),
				[{a: null, b: null}]
			);
			assert.deepStrictEqual(run('SELECT i, a FROM ? GROUP BY i ORDER BY i', [rows])[1], {
				i: 2,
				a: null,
			});
		});

		it('B) The rows of SELECT * over an array stay as they are', function () {
			assert.deepStrictEqual(run('SELECT * FROM ?', [rows]), rows);
		});

		it('C) SELECT * of a table with declared columns has every column', function () {
			featureFlag(flag, function (alasql) {
				alasql('CREATE DATABASE test2588; USE test2588');
				try {
					alasql('CREATE TABLE t (a INT, b INT)');
					// rows that the user puts into the table, or that 4.x wrote
					alasql.tables.t.data = [{a: 1}, {b: undefined}, {a: NaN, b: 2}];
					const expected = [
						{a: 1, b: null},
						{a: null, b: null},
						{a: null, b: 2},
					];
					assert.deepStrictEqual(alasql('SELECT * FROM t'), expected);
					assert.deepStrictEqual(alasql('SELECT a, b FROM t'), expected);
					assert.deepStrictEqual(alasql('SELECT t.* FROM t'), expected);
					assert.deepStrictEqual(alasql.tables.t.data[0], {a: 1});
				} finally {
					alasql('DROP DATABASE test2588');
				}
			});
		});

		it('D) A function of the user gets null, and its undefined is null', function () {
			featureFlag(flag, function (alasql) {
				alasql.fn.seen2588 = (x = 'default') => (x === null ? 'null' : typeof x);
				alasql.fn.none2588 = () => undefined;
				try {
					assert.deepStrictEqual(alasql('SELECT COLUMN seen2588(a) FROM ?', [[{a: 1}, {}]]), [
						'number',
						'null',
					]);
					assert.strictEqual(alasql('SELECT VALUE seen2588(NULL)'), 'null');
					assert.strictEqual(alasql('SELECT VALUE none2588()'), null);
				} finally {
					delete alasql.fn.seen2588;
					delete alasql.fn.none2588;
				}
			});
		});

		it('E) A list and an object made in the statement hold null', function () {
			const sql = 'SELECT ARRAY[i, a] AS l, {a: a} AS o FROM ?';
			assert.deepStrictEqual(run(sql, [[{i: 1}]]), [{l: [1, null], o: {a: null}}]);
		});
	});

	describe('11. SEARCH, PIVOT and the storage engines', function () {
		const run = (sql, params) => featureFlag(flag, alasql => alasql(sql, params));

		it('A) A selector of SEARCH gives null', function () {
			const rows = [{a: 1}, {a: null}, {}, {a: NaN}];
			assert.deepStrictEqual(run('SEARCH / EX(a) FROM ?', [rows]), [1, null, null, null]);
			assert.deepStrictEqual(run('SEARCH / RETURN(a, a + 1 AS b) FROM ?', [rows.slice(0, 3)]), [
				{a: 1, b: 2},
				{a: null, b: null},
				{a: null, b: null},
			]);
			assert.deepStrictEqual(run('SEARCH / ROW(a) FROM ?', [rows]), [[1], [null], [null], [null]]);
			assert.deepStrictEqual(run('SEARCH / WHERE(a IS NULL) FROM ?', [rows]).length, 3);
			assert.strictEqual(run('SEARCH VALUE / EX(nosuch) FROM ?', [rows]), null);
		});

		it('B) SUM, AVG, MIN and MAX of SEARCH skip NULL', function () {
			const rows = [{a: 4}, {a: null}, {}, {a: 2}];
			const values = name => run('SEARCH ' + name + '(/ EX(a)) FROM ?', [rows]);
			assert.deepStrictEqual(values('SUM'), [6]);
			assert.deepStrictEqual(values('AVG'), [3]);
			assert.deepStrictEqual(values('MIN'), [2]);
			assert.deepStrictEqual(values('MAX'), [4]);
			for (const name of ['SUM', 'AVG', 'MIN', 'MAX']) {
				assert.deepStrictEqual(run('SEARCH ' + name + '(/ EX(a)) FROM ?', [[{}, {}]]), [null]);
			}
		});

		it('C) DISTINCT, LIKE and / of SEARCH read a null', function () {
			const rows = [{a: null}, {a: 'x'}, {a: null}, {a: 'null'}];
			assert.strictEqual(run('SEARCH DISTINCT(/ a) FROM ?', [rows]).length, 3);
			assert.deepStrictEqual(run('SEARCH / a LIKE "x%" FROM ?', [rows]), ['x']);
			assert.deepStrictEqual(run('SEARCH / / FROM ?', [[null, {a: 1}]]), [1]);
		});

		it('D) An empty cell of PIVOT is null, and NULL is a group of its own', function () {
			const rows = [
				{g: 'p', d: 'mon', v: 1},
				{g: 'q', d: 'tue', v: 2},
				{g: '', d: 'mon', v: 3},
				{d: 'mon', v: 4},
				{g: null, d: 'tue', v: 5},
			];
			assert.deepStrictEqual(run('SELECT g, d, v FROM ? PIVOT (SUM(v) FOR d)', [rows]), [
				{g: 'p', mon: 1, tue: null},
				{g: 'q', tue: 2, mon: null},
				{g: '', mon: 3, tue: null},
				{g: null, mon: 4, tue: 5},
			]);
			assert.deepStrictEqual(
				run('SELECT g, d, v FROM ? PIVOT (SUM(v) FOR d IN (mon, wed))', [rows.slice(0, 1)]),
				[{g: 'p', mon: 1, wed: null}]
			);
			// As in GROUP BY, FIRST and LAST keep a NULL
			const order = [
				{g: 1, d: 'mon'},
				{g: 1, d: 'mon', v: 7},
				{g: 1, d: 'mon', v: 8},
			];
			const pivoted = name => run('SELECT g, d, v FROM ? PIVOT (' + name + '(v) FOR d)', [order]);
			assert.deepStrictEqual(pivoted('FIRST'), [{g: 1, mon: null}]);
			assert.deepStrictEqual(pivoted('LAST'), [{g: 1, mon: 8}]);
			assert.deepStrictEqual(pivoted('MIN'), [{g: 1, mon: 7}]);
		});

		it('E) UNPIVOT gives null', function () {
			assert.deepStrictEqual(
				run('SELECT g, mon, tue FROM ? UNPIVOT (v FOR d IN (mon, tue))', [[{g: 1, mon: 5}]]),
				[
					{g: 1, d: 'mon', v: 5},
					{g: 1, d: 'tue', v: null},
				]
			);
		});

		it('F) A table of localStorage has null in every column without a value', function () {
			const previous = global.localStorage;
			const DOMStorage = require('dom-storage');
			global.localStorage = new DOMStorage(null, {strict: false});
			featureFlag(flag, function (alasql) {
				const autocommit = alasql.options.autocommit;
				alasql.options.autocommit = true;
				alasql('DROP localStorage DATABASE IF EXISTS ls2588');
				alasql('CREATE localStorage DATABASE ls2588');
				alasql('ATTACH localStorage DATABASE ls2588 AS test2588');
				try {
					alasql('CREATE TABLE test2588.t (a INT, b INT, c STRING)');
					alasql('INSERT INTO test2588.t (a) VALUES (1)');
					alasql('INSERT INTO test2588.t SELECT a FROM ?', [[{a: 2}]]);
					alasql('SELECT a INTO test2588.t FROM ?', [[{a: 3}]]);
					assert.deepStrictEqual(
						alasql('SELECT * FROM test2588.t'),
						[1, 2, 3].map(a => ({a, b: null, c: null}))
					);
					assert.deepStrictEqual(
						alasql('SELECT COLUMN a FROM test2588.t WHERE b IS NULL'),
						[1, 2, 3]
					);
				} finally {
					alasql('DETACH DATABASE test2588');
					alasql('DROP localStorage DATABASE IF EXISTS ls2588');
					alasql.options.autocommit = autocommit;
					global.localStorage = previous;
				}
			});
		});

		it('G) The engine for SQL.js writes the word NULL', function () {
			featureFlag(flag, function (alasql) {
				const written = [];
				alasql.databases.test2588 = {sqldb: {exec: sql => written.push(sql)}};
				try {
					alasql.engines.SQLITE.intoTable('test2588', 't', [{a: 1, b: null}]);
				} finally {
					delete alasql.databases.test2588;
				}
				assert.deepStrictEqual(written, ['INSERT INTO t (a,b) VALUES (1,NULL)']);
			});
		});
	});
});
