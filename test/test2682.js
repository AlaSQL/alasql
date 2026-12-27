if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 2682 - UPDATE, DELETE and INSERT on an array given as a parameter', function () {
	const test = '2682';

	before(function () {
		alasql('CREATE DATABASE test' + test + '; USE test' + test);
		alasql('CREATE TABLE src (a INT, b INT)');
		alasql('INSERT INTO src VALUES (1, 10), (2, 20)');
	});

	after(function () {
		alasql('DROP DATABASE test' + test);
		delete alasql.fn.TABLES2682;
		delete alasql.fn.NESTED2682;
		delete alasql.from.LATER2682;
		delete alasql.engines.ENGINE2682;
	});

	// Runs a statement on two arrays, from one SQL text and from one alasql.compile(). The array
	// passed in has to be the one that changed
	function twice(sql, first, second) {
		const compiled = alasql.compile(sql);
		[params => alasql(sql, params), params => compiled(params)].forEach(function (run) {
			[first, second].forEach(function ({array, params = [], result, after}) {
				const rows = array.map(row => ({...row}));
				assert.deepStrictEqual(run([rows, ...params]), result);
				assert.deepStrictEqual(rows, after);
			});
		});
	}

	it('A) UPDATE', function () {
		twice(
			'UPDATE ? SET a = a + ? WHERE b = 1',
			{
				array: [
					{a: 1, b: 1},
					{a: 2, b: 2},
				],
				params: [10],
				result: 1,
				after: [
					{a: 11, b: 1},
					{a: 2, b: 2},
				],
			},
			{array: [{a: 5, b: 1, c: 'x'}], params: [1], result: 1, after: [{a: 6, b: 1, c: 'x'}]}
		);
		twice(
			'UPDATE ? SET a = 0 OUTPUT deleted.a AS was, inserted.a AS now',
			{
				array: [{a: 1}, {a: 2}],
				result: [
					{was: 1, now: 0},
					{was: 2, now: 0},
				],
				after: [{a: 0}, {a: 0}],
			},
			{array: [], result: [], after: []}
		);
	});

	it('B) UPDATE changes the row objects of the array', function () {
		const row = {a: 1};
		const rows = [row];
		alasql('UPDATE ? SET a = 2', [rows]);
		assert.strictEqual(rows[0], row);
		assert.deepStrictEqual(row, {a: 2});
	});

	it('C) DELETE', function () {
		twice(
			'DELETE FROM ? WHERE a > ?',
			{array: [{a: 1}, {a: 2}, {a: 3}], params: [1], result: 2, after: [{a: 1}]},
			{array: [{a: 1}, {a: 2}], params: [5], result: 0, after: [{a: 1}, {a: 2}]}
		);
		twice(
			'DELETE FROM ? WHERE a = 1 OUTPUT *',
			{array: [{a: 1, b: 2}, {a: 3}], result: [{a: 1, b: 2}], after: [{a: 3}]},
			{array: [{a: 3}], result: [], after: [{a: 3}]}
		);
		twice(
			'DELETE FROM ?',
			{array: [{a: 1}, {a: 2}], result: 2, after: []},
			{array: [], result: 0, after: []}
		);
	});

	it('D) INSERT VALUES', function () {
		twice(
			'INSERT INTO ? VALUES (3, 3)',
			{array: [{a: 1}], result: 1, after: [{a: 1}, [3, 3]]},
			{array: [], result: 1, after: [[3, 3]]}
		);
		twice(
			'INSERT INTO ? (a, b) VALUES (?, 1), (2, DEFAULT) OUTPUT a',
			{
				array: [{a: 1}],
				params: [7],
				result: [{a: 7}, {a: 2}],
				after: [{a: 1}, {a: 7, b: 1}, {a: 2}],
			},
			{array: [], params: ['x'], result: [{a: 'x'}, {a: 2}], after: [{a: 'x', b: 1}, {a: 2}]}
		);
		twice(
			'INSERT INTO ? VALUES ?',
			{array: [{a: 1}], params: [[{a: 2}, {b: 3}]], result: 2, after: [{a: 1}, {a: 2}, {b: 3}]},
			{array: [], params: [{a: 2}], result: 1, after: [{a: 2}]}
		);
		twice(
			'INSERT INTO ? SET a = 4',
			{array: [{a: 1}], result: 1, after: [{a: 1}, {a: 4}]},
			{array: [], result: 1, after: [{a: 4}]}
		);
	});

	// 4.x: every row of the array is written again (#3367)
	it('D) INSERT turns an empty slot of the array into undefined', function () {
		[
			['INSERT INTO ? VALUES (3)', [3]],
			['INSERT INTO ? SET a = 3', {a: 3}],
			['INSERT INTO ? SELECT 3 AS a', {a: 3}],
		].forEach(function ([sql, added]) {
			const rows = [{a: 1}, , {a: 2}];
			assert.strictEqual(alasql(sql, [rows]), 1);
			assert.ok(1 in rows);
			assert.deepStrictEqual(rows, [{a: 1}, undefined, {a: 2}, added]);
		});
	});

	it('E) INSERT SELECT', function () {
		twice(
			'INSERT INTO ? SELECT a, b FROM ? WHERE b > 1',
			{
				array: [{a: 0}],
				params: [
					[
						{a: 1, b: 1},
						{a: 2, b: 2},
					],
				],
				result: 1,
				after: [{a: 0}, {a: 2, b: 2}],
			},
			{array: [], params: [[{a: 5, b: 5}]], result: 1, after: [{a: 5, b: 5}]}
		);
		twice(
			'INSERT INTO ? SELECT * FROM src OUTPUT b',
			{
				array: [],
				result: [{b: 10}, {b: 20}],
				after: [
					{a: 1, b: 10},
					{a: 2, b: 20},
				],
			},
			{
				array: [{z: 1}],
				result: [{b: 10}, {b: 20}],
				after: [{z: 1}, {a: 1, b: 10}, {a: 2, b: 20}],
			}
		);
	});

	it('F) a subquery sees the array as it was before the statement', function () {
		const updated = [{a: 1}, {a: 2}];
		alasql('UPDATE ? SET a = (SELECT SUM(a) FROM ?)', [updated, updated]);
		assert.deepStrictEqual(updated, [{a: 3}, {a: 3}]);

		const left = [{a: 1}, {a: 2}, {a: 3}];
		alasql('DELETE FROM ? WHERE a < (SELECT MAX(a) FROM ?)', [left, left]);
		assert.deepStrictEqual(left, [{a: 3}]);

		const doubled = [{a: 1}];
		alasql('INSERT INTO ? SELECT * FROM ?', [doubled, doubled]);
		assert.deepStrictEqual(doubled, [{a: 1}, {a: 1}]);
	});

	it('G) a parameter that is not an array', function () {
		[
			['UPDATE ? SET a = 1', 'UPDATE requires an array for parameter 0'],
			['DELETE FROM ?', 'DELETE requires an array for parameter 0'],
			['INSERT INTO ? VALUES (1)', 'INSERT requires an array for parameter 0'],
		].forEach(function ([sql, message]) {
			assert.throws(() => alasql(sql, [{a: 1}]), {message});
			assert.throws(() => alasql(sql, []), {message});

			const calls = [];
			alasql(sql, ['x'], (res, err) => calls.push([res, err.message]));
			assert.deepStrictEqual(calls, [[null, message]]);
		});
	});

	it('H) an error leaves the array of INSERT and DELETE as it was, and goes to the callback', function () {
		const rows = [{a: 1}, null];
		assert.throws(() => alasql('DELETE FROM ? WHERE a = 1', [rows]));
		assert.deepStrictEqual(rows, [{a: 1}, null]);

		const calls = [];
		alasql('INSERT INTO ? SELECT * FROM missing', [rows], (res, err) =>
			calls.push([res, err.message])
		);
		assert.deepStrictEqual(calls, [[null, 'Table does not exist: missing']]);
		assert.deepStrictEqual(rows, [{a: 1}, null]);
	});

	it('I) a compiled statement follows the schema', function () {
		const insert = alasql.compile('INSERT INTO ? SELECT * FROM later');
		alasql('CREATE TABLE later (a INT); INSERT INTO later VALUES (1)');
		const first = [];
		insert([first]);
		assert.deepStrictEqual(first, [{a: 1}]);

		alasql('DROP TABLE later; CREATE TABLE later (b INT); INSERT INTO later VALUES (2)');
		const second = [];
		insert([second]);
		assert.deepStrictEqual(second, [{b: 2}]);
	});

	// 4.x: the statement is compiled on every run (#3366)
	[
		{
			change: 'replaced',
			how() {
				const table = new alasql.Table({columns: [{columnid: 'c'}]});
				table.data = [{c: 7}];
				alasql.tables.js2682 = table;
			},
			rows: [{c: 7}],
		},
		{
			change: 'gave a column',
			how() {
				alasql.tables.js2682.columns.push({columnid: 'c'});
				alasql.tables.js2682.data[0].c = 9;
			},
			rows: [{a: 1, b: 2, c: 9}],
		},
		{
			change: 'deleted',
			how() {
				delete alasql.tables.js2682;
			},
			error: 'Table does not exist: js2682',
		},
	].forEach(function ({change, how, rows, error}) {
		it('I) the next run sees a table that JavaScript ' + change, function () {
			const sql = 'INSERT INTO ? SELECT * FROM js2682';
			[() => params => alasql(sql, params), () => alasql.compile(sql)].forEach(function (make) {
				alasql('DROP TABLE IF EXISTS js2682; CREATE TABLE js2682 (a INT, b INT)');
				alasql('INSERT INTO js2682 VALUES (1, 2)');
				const run = make();
				const first = [];
				run([first]);
				assert.deepStrictEqual(first, [{a: 1, b: 2}]);

				how();
				const second = [];
				if (error) assert.throws(() => run([second]), {message: error});
				else run([second]);
				assert.deepStrictEqual(second, rows || []);
			});
		});
	});

	it('J) runs of one statement inside each other', function () {
		const sql = 'UPDATE ? SET a = NESTED2682(a)';
		const inner = [{a: 1}];
		alasql.fn.NESTED2682 = function (a) {
			if (a === 5) alasql(sql, [inner]);
			return a * 2;
		};
		const outer = [{a: 5}, {a: 6}];
		assert.strictEqual(alasql(sql, [outer]), 2);
		assert.deepStrictEqual(outer, [{a: 10}, {a: 12}]);
		assert.deepStrictEqual(inner, [{a: 2}]);
	});

	it('K) INSERT SELECT from a source that answers later (#3154)', async function () {
		alasql.from.LATER2682 = function (a, opts, cb, idx, query) {
			setTimeout(() => cb([{a}, {a: a + 1}], idx, query), 1);
			return null;
		};
		const sql = 'INSERT INTO ? SELECT * FROM LATER2682(?)';
		const first = [{a: 0}];
		const second = [];
		assert.deepStrictEqual(
			await Promise.all([alasql.promise(sql, [first, 1]), alasql.promise(sql, [second, 5])]),
			[2, 2]
		);
		assert.deepStrictEqual(first, [{a: 0}, {a: 1}, {a: 2}]);
		assert.deepStrictEqual(second, [{a: 5}, {a: 6}]);

		const third = [];
		assert.strictEqual(await alasql.compile(sql).promise([third, 8]), 2);
		assert.deepStrictEqual(third, [{a: 8}, {a: 9}]);
	});

	it('K) a compiled statement works after its database is dropped', function () {
		[
			['UPDATE ? SET a = 5', [{a: 5}]],
			['DELETE FROM ?', []],
			['INSERT INTO ? VALUES (2)', [{a: 1}, [2]]],
			['INSERT INTO ? SELECT 2 AS a', [{a: 1}, {a: 2}]],
		].forEach(function ([sql, after]) {
			alasql('CREATE DATABASE gone2682; USE gone2682');
			const compiled = alasql.compile(sql);
			alasql('USE test' + test + '; DROP DATABASE gone2682');
			const rows = [{a: 1}];
			assert.strictEqual(compiled([rows]), 1);
			assert.deepStrictEqual(rows, after);
		});
	});

	it('L) no table is made for the array', function () {
		alasql.fn.TABLES2682 = () => Object.keys(alasql.tables).join();
		const tables = alasql.fn.TABLES2682();
		const rows = [{a: 1}];
		alasql('UPDATE ? SET a = TABLES2682()', [rows]);
		assert.deepStrictEqual(rows, [{a: tables}]);
		alasql('INSERT INTO ? VALUES (TABLES2682())', [rows]);
		assert.deepStrictEqual(rows, [{a: tables}, [tables]]);
		alasql('DELETE FROM ? WHERE a = TABLES2682()', [rows]);
		assert.deepStrictEqual(rows, [[tables]]);
	});

	it('M) the storage engine of the database is not asked', function () {
		const used = () => {
			throw new Error('the engine was used');
		};
		alasql.engines.ENGINE2682 = {
			intoTable: used,
			updateTable: used,
			deleteFromTable: used,
			loadTableData: used,
			saveTableData: used,
		};
		const db = alasql.databases['test' + test];
		db.engineid = 'ENGINE2682';
		try {
			const rows = [{a: 1}, {a: 2}];
			assert.strictEqual(alasql('INSERT INTO ? VALUES (3)', [rows]), 1);
			assert.strictEqual(alasql('INSERT INTO ? SELECT * FROM ?', [rows, [{a: 4}]]), 1);
			assert.strictEqual(alasql('UPDATE ? SET a = 5 WHERE a = 2', [rows]), 1);
			assert.strictEqual(alasql('DELETE FROM ? WHERE a = 1', [rows]), 1);
			assert.deepStrictEqual(rows, [{a: 5}, [3], {a: 4}]);
			assert.strictEqual(alasql('DELETE FROM ?', [rows]), 3);
			assert.deepStrictEqual(rows, []);
		} finally {
			delete db.engineid;
		}
	});
});
