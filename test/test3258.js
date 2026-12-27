if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 3258 - opening sources in FROM and JOIN', function () {
	const rows = [{id: 1}, {id: 2}];
	let originalInserted, autocommit;

	before(function () {
		originalInserted = alasql.inserted;
		autocommit = alasql.options.autocommit;
		alasql('CREATE DATABASE test3258; USE test3258');
		alasql('CREATE TABLE t (id INT); INSERT INTO t VALUES (1), (2)');
		alasql('CREATE VIEW v AS SELECT id FROM t');
		// FromData has no SQL spelling. Put it in a view so the same SQL can run via alasql.promise.
		alasql('CREATE VIEW d AS SELECT id FROM t');
		alasql.tables.d.viewSelect.from[0] = new alasql.yy.FromData({
			as: 'r',
			data: [{id: 11}, {id: 12}],
		});
		alasql('CREATE DATABASE engine3258; CREATE TABLE engine3258.t (id INT)');
		alasql.databases.engine3258.engineid = 'STORE3258';
		alasql.engines.STORE3258 = {
			fromTable(db, table, cb, idx, query) {
				assert.strictEqual(db, 'engine3258');
				assert.strictEqual(table, 't');
				return cb(rows, idx, query);
			},
		};
		alasql.options.autocommit = true;
		alasql.inserted = rows;
		alasql.vars.rows3258 = rows;
		alasql.from.ROWS3258 = function (arg, opts, cb, idx, query) {
			assert.strictEqual(opts, 10);
			assert.strictEqual(query.sources[idx].alias, 'r');
			return cb([{id: arg + opts}], idx, query);
		};
		alasql.from.LATER3258 = function (arg, opts, cb, idx, query) {
			setTimeout(() => cb([{id: arg}], idx, query), opts);
			return null;
		};
		alasql.from.VOID3258 = function (arg, opts, cb, idx, query) {
			cb([{id: arg}], idx, query);
		};
	});

	after(function () {
		delete alasql.from.ROWS3258;
		delete alasql.from.LATER3258;
		delete alasql.from.VOID3258;
		delete alasql.vars.rows3258;
		alasql.inserted = originalInserted;
		alasql.options.autocommit = autocommit;
		alasql.databases.engine3258.engineid = undefined;
		delete alasql.engines.STORE3258;
		alasql('DROP DATABASE engine3258; DROP DATABASE test3258');
	});

	// Each statement is cached. The second run must pick up the new parameter.
	async function twice(sql, params = n => [n], result = n => [n]) {
		for (const n of [1, 2]) {
			assert.deepStrictEqual(alasql(sql, params(n)), result(n));
			assert.deepStrictEqual(await alasql.promise(sql, params(n)), result(n));
		}
	}

	for (const join of [false, true]) {
		const clause = join ? 'FROM (SELECT 1 AS k) l CROSS JOIN' : 'FROM';
		const select = source => 'SELECT COLUMN r.id ' + clause + ' ' + source + ' r';

		for (const source of ['t', 'v', 'engine3258.t', '@rows3258']) {
			it(clause + ' ' + source, () => twice(select(source) + ' WHERE r.id = ?'));
		}

		for (const source of ['?', '(SELECT * FROM ?)', '(SEARCH / FROM ?)']) {
			it(clause + ' ' + source, () => twice(select(source), n => [[{id: n}]]));
		}

		it(clause + ' JSON literal', () => twice(select('@[{id:?}]')));
		it(clause + ' user function', () => twice(select('ROWS3258(?, 10)'), undefined, n => [n + 10]));

		it(clause + ' INSERTED', () => {
			// INSERTED is a FROM item. In a join it is read through a derived table.
			return twice(
				join
					? select('(SELECT id FROM inserted)') + ' WHERE r.id = ?'
					: 'SELECT COLUMN id FROM inserted WHERE id = ?'
			);
		});

		it(clause + ' FromData', () =>
			twice(
				select('d') + ' WHERE r.id = ?',
				n => [n + 10],
				n => [n + 10]
			)
		);

		it(clause + ' row getter', () =>
			twice(select('?'), n => [i => (i === 0 ? {id: n} : undefined)])
		);

		it(clause + ' delayed callbacks keep overlapping runs apart', async function () {
			const sql = select('LATER3258(?, ?)');
			assert.deepStrictEqual(
				await Promise.all([alasql.promise(sql, [1, 20]), alasql.promise(sql, [2, 1])]),
				[[1], [2]]
			);
		});
	}

	it('shares the adapter while opening each input independently', function () {
		const statement = alasql.compile('SELECT * FROM ? a JOIN ? b ON a.id = b.id');
		const [a, b] = statement.query.sources;
		assert.strictEqual(a.datafn, b.datafn);
		assert.deepStrictEqual(a.open(['a\r\nb', []]), ['a', 'b']);
		assert.deepStrictEqual(b.open([[], {x: 1}]), [['x', 1]]);
	});

	it('keeps the array form of a parameter', async function () {
		await twice('SELECT COLUMN [0] FROM [?]', n => [[n]]);
	});

	it('opens the underlying rows before projection, including a delayed function', async function () {
		function open(source, params, async) {
			const query = alasql.compile('SELECT r.id + 1 FROM ' + source + ' r').query;
			return query.sources[0].open(params, async, query, 0);
		}
		for (const source of [
			't',
			'v',
			'engine3258.t',
			'@rows3258',
			'(SELECT * FROM ?)',
			'(SEARCH / FROM ?)',
		]) {
			assert.deepStrictEqual(open(source, [rows], false), rows);
		}
		assert.deepStrictEqual(open('ROWS3258(?, 10)', [1], false), [{id: 11}]);
		assert.deepStrictEqual(await open('LATER3258(?, 1)', [2], true), [{id: 2}]);
		const missing = ['test3258-missing.json'];
		assert.throws(() => open('JSON(?)', missing, false), {code: 'ENOENT'});
		await assert.rejects(open('JSON(?)', missing, true), {code: 'ENOENT'});
		assert.throws(() => open('JSONL(?)', missing, false), {code: 'ENOENT'});
		await assert.rejects(open('JSONL(?)', missing, true), {code: 'ENOENT'});
	});

	it('opens the source of a file function, and calls the function in a query', async function () {
		const path = __dirname + '/test1919.jsonl';
		const original = alasql.from.JSONL;
		const statement = alasql.compile('SELECT COLUMN r.id FROM JSONL(?) r');
		const {query} = statement;
		const open = (params, async) => query.sources[0].open(params, async, query, 0);
		const expected = [
			{a: 'foo', b: 5, c: true, d: null},
			{a: 'bar', b: 8, c: false, d: null},
		];

		// A callback makes the function read later, so rows at once show that its source was opened
		assert.deepStrictEqual(open([path], false), expected);
		const later = open([path], true);
		assert.ok(later instanceof Promise);
		assert.deepStrictEqual(await later, expected);

		// The options of the function reach the source
		const csv = alasql.compile('SELECT * FROM CSV(?, {headers:false}) r').query;
		assert.deepStrictEqual(csv.sources[0].open(['a,b\n1,2'], false, csv, 0), [
			{0: 'a', 1: 'b'},
			{0: 1, 1: 2},
		]);

		// A function that replaces it is found by the compiled query, and has no source
		let calls = 0;
		alasql.from.JSONL = function (arg, opts, cb, idx, query) {
			calls++;
			return cb([{id: arg}], idx, query);
		};
		try {
			assert.deepStrictEqual(open([1], false), [{id: 1}]);
			assert.deepStrictEqual(statement([2]), [2]);
			assert.strictEqual(calls, 2);
		} finally {
			alasql.from.JSONL = original;
		}
		assert.deepStrictEqual(open([path], false), expected);
	});

	it('names the input when a variable in FROM or JOIN is not set', async function () {
		const joined = 'SELECT * FROM t l JOIN @nothing3258 r ON l.id = r.id';
		for (const [sql, message] of [
			['SELECT * FROM @nothing3258 r', 'Data source number 0 in undefined'],
			[joined, 'Data source number 1 in undefined'],
			[joined.replace('JOIN', 'LEFT JOIN'), 'Data source number 1 in undefined'],
			[joined.replace('JOIN', 'RIGHT JOIN'), 'Data source number 1 in undefined'],
			['SELECT * FROM t l JOIN @nothing3258 r USING id', 'Data source number 1 in undefined'],
			['SELECT * FROM t l CROSS JOIN @nothing3258 r', 'Data source number 1 in undefined'],
			[
				'SELECT * FROM t l CROSS JOIN @nothing3258 r WHERE r.id = 1',
				'Data source number 1 in undefined',
			],
		]) {
			assert.throws(() => alasql(sql), {name: 'Error', message}, sql);
			await assert.rejects(alasql.promise(sql), {name: 'Error', message}, sql);
		}
		// The same statement reads the variable once it is set
		alasql.vars.nothing3258 = [{id: 2}];
		try {
			assert.deepStrictEqual(alasql(joined), [{id: 2}]);
		} finally {
			delete alasql.vars.nothing3258;
		}
	});

	it('returns the result and keeps the timing of a registered function’s callback', async function () {
		const answers = [];
		const done = rows => answers.push(rows);
		assert.deepStrictEqual(alasql('SELECT COLUMN id FROM VOID3258(1)', [], done), [1]);
		assert.deepStrictEqual(answers, [[1]]);
		await new Promise(resolve => {
			const result = alasql('SELECT COLUMN id FROM LATER3258(2, 1)', [], rows => {
				done(rows);
				resolve();
			});
			assert.strictEqual(result, undefined);
			assert.deepStrictEqual(answers, [[1]]);
		});
		assert.deepStrictEqual(answers, [[1], [2]]);
	});
});
