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
});
