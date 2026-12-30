if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '2653'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - INSERT ... SET is the VALUES form from the parser on`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	const insertOf = sql => alasql.parse(sql).statements[0];

	it('A) The parser gives the columns and the one row of values', function () {
		const set = insertOf('INSERT INTO t SET a = 1, b = 2 + 3');
		const values = insertOf('INSERT INTO t (a, b) VALUES (1, 2 + 3)');
		let res = {
			columns: JSON.stringify(set.columns) === JSON.stringify(values.columns),
			values: JSON.stringify(set.values) === JSON.stringify(values.values),
			names: set.columns.map(column => column.columnid),
			rows: set.values.length,
		};
		assert.deepStrictEqual(res, {columns: true, values: true, names: ['a', 'b'], rows: 1});
	});

	it('B) toString() prints the SET form, and it parses to the same statement', function () {
		let res = [
			'INSERT INTO t SET a = 1, b = 2 + 3',
			'insert into t set a = 1',
			'INSERT INTO t SET a = 4 OUTPUT INSERTED.a',
		].map(function (sql) {
			const first = insertOf(sql);
			const again = insertOf(first.toString());
			return [first.toString(), JSON.stringify(again) === JSON.stringify(first)];
		});
		assert.deepStrictEqual(res, [
			['INSERT INTO t SET a=1, b=2 + 3', true],
			['INSERT INTO t SET a=1', true],
			['INSERT INTO t SET a=4 OUTPUT INSERTED.a', true],
		]);
	});

	it('C) Compiling leaves the parsed statement as it was', function () {
		alasql('CREATE TABLE c1 (a INT, b INT)');
		const statement = insertOf('INSERT INTO c1 SET a = 1, b = 2');
		const before = JSON.stringify(statement);
		const columns = statement.columns;
		const values = statement.values;
		const insert = statement.compile('test' + testId);
		let res = [
			JSON.stringify(statement) === before,
			statement.columns === columns,
			statement.values === values,
			insert([]),
			insert([]),
			alasql('SELECT * FROM c1'),
		];
		assert.deepStrictEqual(res, [
			true,
			true,
			true,
			1,
			1,
			[
				{a: 1, b: 2},
				{a: 1, b: 2},
			],
		]);
	});

	it('D) SET and VALUES write the same rows', function () {
		let res = alasql(
			'CREATE TABLE d1 (id INT IDENTITY(1,1) PRIMARY KEY, a INT, b STRING DEFAULT "none", c INT);' +
				'CREATE TABLE d2 (id INT IDENTITY(1,1) PRIMARY KEY, a INT, b STRING DEFAULT "none", c INT);' +
				'INSERT INTO d1 SET a = ?, c = ? + 1;' +
				'INSERT INTO d2 (a, c) VALUES (?, ? + 1);' +
				'INSERT INTO d1 SET b = "x", a = 4 OUTPUT INSERTED.id, INSERTED.b;' +
				'INSERT INTO d2 (b, a) VALUES ("x", 4) OUTPUT INSERTED.id, INSERTED.b;' +
				'SELECT * FROM d1 ORDER BY id; SELECT * FROM d2 ORDER BY id',
			[7, 7, 7, 7]
		);
		let rows = [
			{id: 1, a: 7, b: 'none', c: 8},
			{id: 2, a: 4, b: 'x', c: undefined},
		];
		assert.deepStrictEqual(res, [1, 1, 1, 1, [{id: 2, b: 'x'}], [{id: 2, b: 'x'}], rows, rows]);
	});

	it('E) The errors of SET are the errors of VALUES', function () {
		alasql('CREATE TABLE e1 (a INT PRIMARY KEY, b INT NOT NULL)');
		let res = ['INSERT INTO e1 SET a = 1, b = 2', 'INSERT INTO e1 SET a = 1, b = 3'].map(
			function (sql) {
				try {
					return alasql(sql);
				} catch (err) {
					return 'ERR ' + err.message;
				}
			}
		);
		assert.deepStrictEqual(res, [
			1,
			'ERR Cannot insert record, because it already exists in primary key index',
		]);
	});
});
