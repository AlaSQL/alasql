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
		'a statement after a file that also misses a file':
			'SELECT a FROM ' +
			file +
			'; SELECT 1 FROM ' +
			missing('late') +
			' x, (SELECT boom2652(a) FROM t) y',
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
		const opening = 'SELECT * FROM JSON2652() x CROSS JOIN (SELECT 1 AS a) y; SELECT 1 AS a';
		assert.match(outcome(opening), /^thrown /);
		// A SELECT without sources, and one that reads it last, gives the error to the callback
		assert.deepStrictEqual(outcome('SELECT boom2652(1)'), [null, 'boom']);
		assert.deepStrictEqual(outcome('SELECT boom2652(a) FROM (SELECT 1 AS a) q'), [null, 'boom']);
		assert.deepStrictEqual(outcome('SELECT 1 AS a; SELECT boom2652(a) FROM t'), [null, 'boom']);
		// INSERT throws a text, and only the SELECT with a source makes an Error of it
		const insert = '; INSERT INTO nothing2652 VALUES (1)';
		assert.deepStrictEqual(outcome('SELECT 1 AS a' + insert), [null, undefined]);
		assert.match(outcome('SELECT * FROM (SELECT 1 AS a) q' + insert)[1], /nothing2652/);
	});

	describe('4.x: the query runs inside the callback of a table function or a storage engine', function () {
		// What each function does when it gives its rows. answer is cb with idx and query filled in
		const order = [];
		let autocommit;
		const inside = {
			TWICE2652(answer) {
				answer([{a: 1}]);
				return answer([{a: 2}]);
			},
			EMPTIES2652(answer) {
				const own = [{a: 1}, {a: 2}];
				const result = answer(own);
				own.length = 0;
				return result;
			},
			ADDS2652(answer) {
				const own = [{a: 1}, {a: 2}];
				const result = answer(own);
				own.push({a: 3});
				return result;
			},
			CHANGES2652(answer) {
				const own = [{a: 1}, {a: 2}];
				const result = answer(own);
				own[0].a = 9;
				return result;
			},
			READS2652(answer) {
				const result = answer(rows);
				order.push(result);
				return result && result.length;
			},
			CATCHES2652(answer) {
				try {
					return answer(rows);
				} catch (err) {
					order.push(err.message);
					return 'caught';
				}
			},
			REMOVES2652(answer) {
				alasql.fn.plus2652 = x => x + 1;
				const result = answer(rows);
				delete alasql.fn.plus2652;
				return result;
			},
			GOESON2652(answer) {
				const result = answer(rows);
				order.push('function');
				return result;
			},
		};

		before(function () {
			// Without it a table is not read from its engine
			autocommit = alasql.options.autocommit;
			alasql.options.autocommit = true;
			alasql.engines.E2652 = {
				fromTable: (databaseid, tableid, cb, idx, query) =>
					alasql.from[tableid](null, null, cb, idx, query),
			};
			alasql('CREATE DATABASE engine2652');
			for (const name in inside) {
				alasql.from[name] = (arg, opts, cb, idx, query) =>
					inside[name](data => cb(data, idx, query));
				alasql.from['LATE' + name] = (arg, opts, cb, idx, query) => {
					setTimeout(() => inside[name](data => cb(data, idx, query)), 1);
					return null;
				};
				alasql('CREATE TABLE engine2652.' + name + ' (a INT)');
				alasql('CREATE TABLE engine2652.LATE' + name + ' (a INT)');
			}
			alasql.databases.engine2652.engineid = 'E2652';
		});

		beforeEach(function () {
			order.length = 0;
		});

		after(function () {
			alasql.options.autocommit = autocommit;
			delete alasql.databases.engine2652.engineid;
			alasql('DROP DATABASE engine2652');
			delete alasql.engines.E2652;
			for (const name in inside) {
				delete alasql.from[name];
				delete alasql.from['LATE' + name];
			}
		});

		const kinds = {
			'a table function': name => name + '()',
			'a table function that answers later': name => 'LATE' + name + '()',
			'a storage engine': name => 'engine2652.' + name,
			'a storage engine that answers later': name => 'engine2652.LATE' + name,
		};
		for (const kind in kinds) {
			const from = kinds[kind];
			const later = kind.endsWith('later');

			it(kind + ' that calls back twice runs the query twice', async function () {
				const twice = from('TWICE2652');
				const both = [[[1]], [[2]]];
				assert.deepStrictEqual(await calls('SELECT COLUMN a FROM ' + twice), both);
				const derived = 'SELECT COLUMN a FROM (SELECT a FROM ' + twice + ') q';
				assert.deepStrictEqual(await calls(derived), both);
			});

			it(kind + ' can change its array and its rows after it has called back', async function () {
				for (const name of ['EMPTIES2652', 'ADDS2652', 'CHANGES2652']) {
					const sql = 'SELECT COLUMN a FROM ' + from(name);
					assert.deepStrictEqual(await calls(sql), [[[1, 2]]], name);
				}
			});

			it(kind + ' can remove what the query needs after it has called back', async function () {
				const sql = 'SELECT COLUMN plus2652(a) FROM ' + from('REMOVES2652');
				assert.deepStrictEqual(await calls(sql), [[[2, 3]]]);
			});

			it(kind + ' can read the result from its callback', async function () {
				const sql = 'SELECT COLUMN a FROM ' + from('READS2652') + ' WHERE a = 1';
				assert.deepStrictEqual(await calls(sql), [[[1]]]);
				assert.deepStrictEqual(order, [[1]]);
			});

			it(kind + ' goes on after the callback of the statement', async function () {
				await settle(
					new Promise(resolve => {
						alasql('SELECT * FROM ' + from('GOESON2652'), [], () => {
							order.push('statement');
							setTimeout(resolve, 5);
						});
					})
				);
				assert.deepStrictEqual(order, ['statement', 'function']);
			});

			it(kind + ' can catch an error of the query only at once', async function () {
				const sql = 'SELECT boom2652(a) FROM ' + from('CATCHES2652');
				if (later) {
					assert.deepStrictEqual(await calls(sql), [[null, 'boom']]);
					assert.deepStrictEqual(order, []);
				} else {
					assert.strictEqual(alasql(sql), 'caught');
					assert.deepStrictEqual(order, ['boom']);
				}
			});
		}

		it('an async function whose query fails rejects at once and answers the callback later', async function () {
			alasql.from.ATONCE2652 = async (arg, opts, cb, idx, query) => cb(rows, idx, query);
			try {
				const failing = 'SELECT boom2652(a) FROM ';
				await assert.rejects(alasql(failing + 'ATONCE2652()'), {message: 'boom'});
				assert.deepStrictEqual(await calls(failing + 'ASYNC2652()'), [[null, 'boom']]);
			} finally {
				delete alasql.from.ATONCE2652;
			}
		});

		it('a function that calls back twice under APPLY adds its rows twice', async function () {
			const sql = 'SELECT COLUMN b FROM t CROSS APPLY (SELECT a AS b FROM TWICE2652()) q';
			assert.deepStrictEqual(await calls(sql), [[[1, 2, 1, 2]]]);
		});
	});

	it('the statement returns its result, whatever the function behind a source returned', async function () {
		const run = from => alasql('SELECT COLUMN a FROM ' + from);
		assert.strictEqual(run(file), undefined);
		assert.strictEqual(run(lines), undefined);
		assert.deepStrictEqual(run('VOID2652()'), [1, 2]);
		assert.deepStrictEqual(run('ROWS2652()'), [1, 2]);
		assert.strictEqual(run('LATER2652()'), undefined);
		assert.strictEqual(run('ASYNC2652()'), undefined);
		assert.deepStrictEqual(alasql('SELECT COLUMN t.a FROM VOID2652() v JOIN t USING a'), [1, 2]);
		for (const from of [file, lines, 'VOID2652()', 'ROWS2652()', 'LATER2652()', 'ASYNC2652()']) {
			assert.deepStrictEqual(await calls('SELECT COLUMN a FROM ' + from), [[[1, 2]]], from);
		}
	});
});
