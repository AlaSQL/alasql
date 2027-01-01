if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 3162 - the DISTINCT ON key stays beside the rows', function () {
	before(function () {
		alasql('create database test3162');
		alasql('use test3162');
		alasql('CREATE TABLE tests (id INT, dt INT, score INT)');
		alasql('INSERT INTO tests VALUES (1,1,50),(1,3,70),(1,2,60),(2,2,80),(2,1,90),(3,1,40)');
		alasql('CREATE TABLE names (id INT, name STRING)');
		alasql("INSERT INTO names VALUES (1,'one'),(2,'two'),(3,'three')");
		alasql('CREATE TABLE empty (id INT, score INT)');
	});

	after(function () {
		delete alasql.fn.seen3162;
		alasql('drop database test3162');
	});

	it('A) A name, without ORDER BY, keeps the first row met', function () {
		assert.deepStrictEqual(alasql('SELECT DISTINCT ON (id) id, dt FROM tests'), [
			{id: 1, dt: 1},
			{id: 2, dt: 2},
			{id: 3, dt: 1},
		]);
	});

	it('B) A name, with ORDER BY on a column that is not selected', function () {
		assert.deepStrictEqual(
			alasql('SELECT DISTINCT ON (id) id, score FROM tests ORDER BY id, dt DESC'),
			[
				{id: 1, score: 70},
				{id: 2, score: 80},
				{id: 3, score: 40},
			]
		);
	});

	it('C) A position and an alias refer to the output column', function () {
		var expected = [
			{k: 3, score: 40},
			{k: 2, score: 80},
			{k: 1, score: 70},
		];
		assert.deepStrictEqual(
			alasql('SELECT DISTINCT ON (1) id AS k, score FROM tests ORDER BY k DESC, dt DESC'),
			expected
		);
		assert.deepStrictEqual(
			alasql('SELECT DISTINCT ON (k) id AS k, score FROM tests ORDER BY k DESC, dt DESC'),
			expected
		);
	});

	it('D) An expression, and several items in the key', function () {
		assert.deepStrictEqual(
			alasql('SELECT DISTINCT ON (score > 60) id, score FROM tests ORDER BY score'),
			[
				{id: 3, score: 40},
				{id: 1, score: 70},
			]
		);
		assert.deepStrictEqual(
			alasql(
				'SELECT DISTINCT ON (id, score > 60) id, score FROM tests ORDER BY id, score > 60, dt'
			),
			[
				{id: 1, score: 50},
				{id: 1, score: 70},
				{id: 2, score: 90},
				{id: 3, score: 40},
			]
		);
	});

	it('E) LIMIT and OFFSET count the rows that are kept', function () {
		assert.deepStrictEqual(alasql('SELECT DISTINCT ON (id) id, dt FROM tests LIMIT 2'), [
			{id: 1, dt: 1},
			{id: 2, dt: 2},
		]);
		assert.deepStrictEqual(
			alasql('SELECT DISTINCT ON (id) id, score FROM tests ORDER BY id, dt DESC LIMIT 1 OFFSET 1'),
			[{id: 2, score: 80}]
		);
		assert.deepStrictEqual(
			alasql('SELECT DISTINCT ON (id) TOP 2 id, score FROM tests ORDER BY id DESC, score'),
			alasql('SELECT DISTINCT ON (id) id, score FROM tests ORDER BY id DESC, score LIMIT 2')
		);
	});

	it('F) No rows give no rows', function () {
		assert.deepStrictEqual(alasql('SELECT DISTINCT ON (id) id, score FROM empty'), []);
		assert.deepStrictEqual(
			alasql('SELECT DISTINCT ON (id) id, score FROM empty ORDER BY score'),
			[]
		);
		assert.deepStrictEqual(
			alasql('SELECT DISTINCT ON (id) id, score FROM tests WHERE score > 100 ORDER BY score'),
			[]
		);
		assert.deepStrictEqual(alasql('SELECT DISTINCT ON (id) id FROM ?', [[]]), []);
	});

	it('G) A column named $$distinctOn is returned', function () {
		var data = [
			{id: 1, $$distinctOn: 'a', v: 2},
			{id: 1, $$distinctOn: 'b', v: 1},
			{id: 2, $$distinctOn: 'c', v: 3},
		];
		assert.deepStrictEqual(
			alasql('SELECT DISTINCT ON (id) id, [$$distinctOn] FROM ? ORDER BY v', [data]),
			[
				{id: 1, $$distinctOn: 'b'},
				{id: 2, $$distinctOn: 'c'},
			]
		);
		assert.deepStrictEqual(alasql('SELECT DISTINCT ON (id) * FROM ?', [data]), [
			{id: 1, $$distinctOn: 'a', v: 2},
			{id: 2, $$distinctOn: 'c', v: 3},
		]);
		assert.deepStrictEqual(
			alasql('SELECT DISTINCT ON ([$$distinctOn]) [$$distinctOn] FROM ?', [data]),
			[{$$distinctOn: 'a'}, {$$distinctOn: 'b'}, {$$distinctOn: 'c'}]
		);
		var res = alasql('SELECT RECORDSET DISTINCT ON (id) id, [$$distinctOn] FROM ?', [data]);
		assert.deepStrictEqual(
			res.columns.map(column => column.columnid),
			['id', '$$distinctOn']
		);
	});

	it('H) A join, in FROM order and in another order', function () {
		var expected = [
			{name: 'one', score: 70},
			{name: 'two', score: 80},
			{name: 'three', score: 40},
		];
		assert.deepStrictEqual(
			alasql(
				'SELECT DISTINCT ON (tests.id) name, score FROM tests JOIN names ON tests.id = names.id ORDER BY tests.id, dt DESC'
			),
			expected
		);
		assert.deepStrictEqual(
			alasql(
				'SELECT DISTINCT ON (tests.id) name, score FROM tests, names WHERE tests.id = names.id ORDER BY tests.id, dt DESC'
			),
			expected
		);
		assert.deepStrictEqual(
			alasql('SELECT DISTINCT ON (names.id) name, dt FROM names, tests WHERE tests.id = names.id'),
			[
				{name: 'one', dt: 1},
				{name: 'two', dt: 2},
				{name: 'three', dt: 1},
			]
		);
	});

	it('I) A compiled statement computes new keys on each run', function () {
		var statement = alasql.compile('SELECT DISTINCT ON (a) a, b FROM ? ORDER BY b');
		var first = [
			{a: 1, b: 2},
			{a: 1, b: 1},
			{a: 2, b: 3},
		];
		var second = [
			{a: 1, b: 5},
			{a: 2, b: 4},
			{a: 2, b: 6},
		];
		assert.deepStrictEqual(statement([first]), [
			{a: 1, b: 1},
			{a: 2, b: 3},
		]);
		assert.deepStrictEqual(statement([second]), [
			{a: 2, b: 4},
			{a: 1, b: 5},
		]);
		assert.deepStrictEqual(statement([[]]), []);
	});

	it('J) No row has a key that starts with $$ while a user function reads it', function () {
		var data = [
			{a: 1, b: 2},
			{a: 1, b: 1},
			{a: 2, b: 3},
		];
		var keys = [];
		var note = function (row) {
			Object.keys(row).forEach(function (key) {
				if (key.startsWith('$$')) keys.push(key);
			});
		};

		// A function in the key and in ORDER BY, with the row the statement has made so far
		var rows = [];
		var statement = alasql.compile(
			'SELECT DISTINCT ON (seen3162(a)) a, b FROM ? ORDER BY seen3162(b)'
		);
		var selectfn = statement.query.selectfn;
		statement.query.selectfn = function () {
			var row = selectfn.apply(this, arguments);
			rows.push(row);
			return row;
		};
		alasql.fn.seen3162 = function (value) {
			rows.forEach(note);
			return value;
		};
		assert.deepStrictEqual(statement([data]), [
			{a: 1, b: 1},
			{a: 2, b: 3},
		]);
		assert.strictEqual(rows.length, 3);
		rows.forEach(note);

		// A function passed to OrderBy() compares the rows themselves
		var select = alasql.parse('SELECT DISTINCT ON (a) a, b FROM ?').statements[0];
		var run = select
			.OrderBy(function (row) {
				note(row);
				return row.b;
			})
			.compile('test3162');
		assert.deepStrictEqual(run([data]), [
			{a: 1, b: 1},
			{a: 2, b: 3},
		]);

		assert.deepStrictEqual(keys, []);
	});
});
