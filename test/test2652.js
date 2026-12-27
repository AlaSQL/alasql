if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
} else {
	__dirname = '.';
}

let testId = '2652'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - every error of a statement reaches the caller once`, function () {
	const file = 'JSON("' + __dirname + '/test2677.json")'; // [{a: 1, b: 'x'}, {a: 2, b: 'y'}]
	const lines = 'JSONL("' + __dirname + '/test2677.jsonl")'; // the same rows
	const missing = name => 'JSON("' + __dirname + '/test2652-' + name + '.json")';
	const rows = [{a: 1}, {a: 2}];
	const functions = {
		VOID2652(arg, opts, cb, idx, query) {
			cb(rows, idx, query);
		},
		ROWS2652(arg, opts, cb, idx, query) {
			cb(rows, idx, query);
			return rows;
		},
		LATER2652(arg, opts, cb, idx, query) {
			setTimeout(() => cb(rows, idx, query), 1);
			return null;
		},
		async ASYNC2652(arg, opts, cb, idx, query) {
			await null;
			return cb(rows, idx, query);
		},
		FAILS2652(arg, opts, cb) {
			setTimeout(() => cb(null, new Error('no rows')), 1);
		},
	};

	before(function () {
		alasql('CREATE DATABASE test2652; USE test2652');
		alasql('CREATE TABLE t (a INT); INSERT INTO t VALUES (1), (2)');
		alasql.fn.boom2652 = function () {
			throw new Error('boom');
		};
		Object.assign(alasql.from, functions);
	});

	after(function () {
		delete alasql.fn.boom2652;
		for (const name in functions) delete alasql.from[name];
		alasql('DROP DATABASE test2652');
	});

	// Fail instead of hanging when the statement never answers
	function settle(promise) {
		return Promise.race([
			promise,
			new Promise((resolve, reject) => setTimeout(() => reject(new Error('did not settle')), 1000)),
		]);
	}

	// Every call of the callback, some time after the first one
	function calls(sql) {
		const seen = [];
		return settle(
			new Promise(resolve => {
				alasql(sql, [], (data, err) => {
					seen.push(err ? [data, err.message || err] : [data]);
					if (seen.length === 1) setTimeout(() => resolve(seen), 50);
				});
			})
		);
	}

	const failing = {
		'a user function': 'SELECT boom2652(a) FROM ' + file,
		WHERE: 'SELECT a FROM ' + file + ' WHERE boom2652(a)',
		'ORDER BY': 'SELECT a FROM ' + file + ' ORDER BY boom2652(a)',
		'a scalar subquery': 'SELECT (SELECT boom2652(a) FROM t) AS b FROM ' + file,
		'a derived table': 'SELECT * FROM (SELECT boom2652(a) AS b FROM ' + file + ') q',
		APPLY: 'SELECT * FROM t CROSS APPLY (SELECT boom2652(a) AS b FROM ' + file + ') q',
		'a statement after a file': 'SELECT a FROM ' + file + '; SELECT boom2652(a) FROM t',
		'a statement after a table': 'SELECT a FROM t; SELECT boom2652(a) FROM ' + file,
		'an UPDATE after a file': 'SELECT a FROM ' + file + '; UPDATE t SET a = boom2652(a)',
	};
	for (const place in failing) {
		it('An error in ' + place + ' reaches the promise and the callback', async function () {
			await assert.rejects(settle(alasql.promise(failing[place])), {message: 'boom'});
			assert.deepStrictEqual(await calls(failing[place]), [[null, 'boom']]);
		});
	}

	it('A statement that does not compile after a file reaches the caller', async function () {
		const sql = 'SELECT a FROM ' + file + '; SELECT * FROM nothing2652';
		await assert.rejects(settle(alasql.promise(sql)), /nothing2652/);
		assert.strictEqual((await calls(sql)).length, 1);
		assert.strictEqual(alasql.useid, 'test2652');
	});

	it('Two files that cannot be read give one error', async function () {
		const seen = await calls(
			'SELECT * FROM ' + missing('one') + ' x CROSS JOIN ' + missing('two') + ' y'
		);
		assert.strictEqual(seen.length, 1);
		assert.ok(seen[0][1].includes('ENOENT'));
	});

	it('The error of a table function is the one the caller gets', async function () {
		await assert.rejects(settle(alasql.promise('SELECT * FROM FAILS2652()')), {message: 'no rows'});
		assert.deepStrictEqual(await calls('SELECT * FROM FAILS2652()'), [[null, 'no rows']]);
	});

	it('An error that the callback throws is not sent back to it', function () {
		for (const sql of ['SELECT 1 AS a', 'SELECT a FROM t', 'SELECT 1 AS a; SELECT 2 AS a']) {
			let count = 0;
			assert.throws(
				() =>
					alasql(sql, [], () => {
						count++;
						throw new Error('mine');
					}),
				{message: 'mine'}
			);
			assert.strictEqual(count, 1, sql);
		}
	});

	it('4.x: when every source answers at once, most errors are thrown and not sent to the callback', function () {
		function outcome(sql) {
			const seen = [];
			try {
				alasql(sql, [], (data, err) => seen.push(data, err && err.message));
			} catch (err) {
				return 'thrown ' + err.message;
			}
			return seen;
		}
		assert.strictEqual(outcome('SELECT boom2652(a) FROM t'), 'thrown boom');
		assert.strictEqual(outcome('SELECT * FROM (SELECT boom2652(a) FROM t) q'), 'thrown boom');
		assert.strictEqual(outcome('SELECT a FROM t; SELECT boom2652(a) FROM t'), 'thrown boom');
		// A SELECT without sources, and one that reads it last, gives the error to the callback
		assert.deepStrictEqual(outcome('SELECT boom2652(1)'), [null, 'boom']);
		assert.deepStrictEqual(outcome('SELECT boom2652(a) FROM (SELECT 1 AS a) q'), [null, 'boom']);
		assert.deepStrictEqual(outcome('SELECT 1 AS a; SELECT boom2652(a) FROM t'), [null, 'boom']);
	});

	it('4.x: the statement returns what the function behind its last source returned', async function () {
		const run = from => alasql('SELECT COLUMN a FROM ' + from);
		assert.strictEqual(run(file), undefined);
		assert.deepStrictEqual(run(lines), []);
		assert.strictEqual(run('VOID2652()'), undefined);
		assert.deepStrictEqual(run('ROWS2652()'), rows);
		assert.strictEqual(run('LATER2652()'), null);
		assert.deepStrictEqual(await run('ASYNC2652()'), [1, 2]);
		assert.deepStrictEqual(alasql('SELECT COLUMN t.a FROM VOID2652() v JOIN t USING a'), [1, 2]);
		for (const from of [file, lines, 'VOID2652()', 'ROWS2652()', 'LATER2652()', 'ASYNC2652()']) {
			assert.deepStrictEqual(await calls('SELECT COLUMN a FROM ' + from), [[[1, 2]]], from);
		}
	});
});
