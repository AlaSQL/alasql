if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 3244 - uncorrelated volatile subqueries run once per statement', function () {
	let dateAsString;

	before(function () {
		alasql('CREATE DATABASE test3244; USE test3244');
		alasql('CREATE TABLE t (a INT); INSERT INTO t VALUES (1),(2),(3)');
		dateAsString = alasql.options.dateAsString;
	});

	after(function () {
		alasql.options.dateAsString = dateAsString;
		alasql('DROP DATABASE test3244');
	});

	function countRandom(fn) {
		const original = Math.random;
		let calls = 0;
		Math.random = function () {
			calls++;
			return original();
		};
		try {
			return [fn(), calls];
		} finally {
			Math.random = original;
		}
	}

	it('1. A scalar subquery that calls RANDOM runs once per statement run', function () {
		const original = Math.random;
		const values = [0.11, 0.22, 0.33, 0.44];
		let calls = 0;
		Math.random = function () {
			return values[calls++ % values.length];
		};
		try {
			const statement = alasql.compile('SELECT COLUMN (SELECT RANDOM()) FROM t');
			assert.deepStrictEqual(statement(), [0.11, 0.11, 0.11]);
			assert.deepStrictEqual(statement(), [0.22, 0.22, 0.22]);
			assert.strictEqual(calls, 2);
		} finally {
			Math.random = original;
		}
	});

	it('2. An EXISTS subquery that calls RANDOM gives either every row or none', function () {
		const original = Math.random;
		const values = [0.1, 0.9];
		let calls = 0;
		Math.random = function () {
			return values[calls++ % values.length];
		};
		try {
			const statement = alasql.compile(
				'SELECT COLUMN a FROM t WHERE EXISTS (SELECT 1 WHERE RANDOM() < 0.5)'
			);
			assert.deepStrictEqual(statement(), [1, 2, 3]);
			assert.deepStrictEqual(statement(), []);
			assert.strictEqual(calls, 2);
		} finally {
			Math.random = original;
		}
	});

	it('3. EXISTS, ALL, ANY and SOME subqueries that call RANDOM run once', function () {
		const cases = [
			'SELECT COLUMN a FROM t WHERE EXISTS (SELECT 1 WHERE RANDOM() < 2)',
			'SELECT COLUMN a FROM t WHERE a < ALL (SELECT RANDOM() + 10)',
			'SELECT COLUMN a FROM t WHERE a < ANY (SELECT RANDOM() + 10)',
			'SELECT COLUMN a FROM t WHERE a < SOME (SELECT RANDOM() + 10)',
		];
		for (const sql of cases) {
			const [res, calls] = countRandom(() => alasql(sql));
			assert.deepStrictEqual(res, [1, 2, 3]);
			assert.strictEqual(calls, 1, sql);
		}
	});

	it('4. NEWID, UUID and GEN_RANDOM_UUID subqueries run once', function () {
		for (const funcid of ['NEWID', 'UUID', 'GEN_RANDOM_UUID']) {
			const [res, calls] = countRandom(() => alasql(`SELECT COLUMN (SELECT ${funcid}()) FROM t`));
			assert.strictEqual(res[0], res[1], funcid);
			assert.strictEqual(res[0], res[2], funcid);
			assert.strictEqual(calls, 4, funcid);
		}
	});

	it('5. NOW, GETDATE and CURRENT_TIMESTAMP subqueries run once', function () {
		alasql.options.dateAsString = false;
		try {
			for (const funcid of ['NOW()', 'GETDATE()', 'CURRENT_TIMESTAMP']) {
				const res = alasql(`SELECT COLUMN (SELECT ${funcid}) FROM t`);
				assert.strictEqual(res[0], res[1], funcid);
				assert.strictEqual(res[0], res[2], funcid);
			}
		} finally {
			alasql.options.dateAsString = dateAsString;
		}
	});

	it('6. A correlated subquery that calls RANDOM still runs once per outer row', function () {
		const [res, calls] = countRandom(() => alasql('SELECT COLUMN (SELECT RANDOM() + t.a) FROM t'));
		assert.strictEqual(res.length, 3);
		assert.strictEqual(calls, 3);
	});
});
