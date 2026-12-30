if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '2623'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - SELECT database.table.*`, function () {
	const db = 'test' + testId;
	const other = 'other' + testId;

	before(function () {
		alasql(`CREATE DATABASE ${db}; CREATE DATABASE ${other}`);
		alasql(`CREATE TABLE ${db}.t1 (id INT, a INT); INSERT INTO ${db}.t1 VALUES (1, 10), (2, 20)`);
		alasql(`CREATE TABLE ${db}.t2 (id INT, b INT); INSERT INTO ${db}.t2 VALUES (1, 7)`);
		alasql(`CREATE TABLE ${other}.t1 (c INT); INSERT INTO ${other}.t1 VALUES (5)`);
		alasql('USE ' + db);
	});

	after(function () {
		alasql(`DROP DATABASE ${db}; DROP DATABASE ${other}`);
	});

	const t1 = [
		{id: 1, a: 10},
		{id: 2, a: 20},
	];

	it('A) Gives the columns of the table', function () {
		assert.deepStrictEqual(alasql(`SELECT ${db}.t1.* FROM ${db}.t1`), t1);
		assert.deepStrictEqual(alasql(`SELECT [${db}].[t1].* FROM ${db}.t1`), t1);
		// FROM without the database, and an alias that is the name of the table
		assert.deepStrictEqual(alasql(`SELECT ${db}.t1.* FROM t1`), t1);
		assert.deepStrictEqual(alasql(`SELECT ${db}.t1.* FROM ${db}.t1 AS t1`), t1);
	});

	it('B) Gives the columns of one table of a join', function () {
		const from = `FROM ${db}.t1 JOIN ${db}.t2 ON t1.id = t2.id`;
		assert.deepStrictEqual(alasql(`SELECT ${db}.t1.* ${from}`), [{id: 1, a: 10}]);
		assert.deepStrictEqual(alasql(`SELECT ${db}.t2.* ${from}`), [{id: 1, b: 7}]);
		assert.deepStrictEqual(alasql(`SELECT ${db}.t1.*, t2.b AS x ${from}`), [{id: 1, a: 10, x: 7}]);
		assert.deepStrictEqual(alasql(`SELECT ${db}.t1.*, ${db}.t2.* ${from}`), [{id: 1, a: 10, b: 7}]);
	});

	it('C) Tells tables of one name from two databases apart', function () {
		const from = `FROM ${db}.t1, ${other}.t1`;
		assert.deepStrictEqual(alasql(`SELECT ${db}.t1.* ${from}`), t1);
		assert.deepStrictEqual(alasql(`SELECT ${other}.t1.* ${from}`), [{c: 5}, {c: 5}]);
	});

	it('D) Reads the source with the name of the table when another has an alias', function () {
		const sql = `SELECT ${db}.t1.* FROM ${db}.t1 AS x JOIN ${db}.t1 ON x.id = t1.id + 1`;
		assert.deepStrictEqual(alasql(sql), [t1[0]]);
	});

	it('E) Works in a subquery, a view, INSERT SELECT, GROUP BY and with ORDER BY', function () {
		const star = `SELECT ${db}.t1.* FROM ${db}.t1`;
		assert.deepStrictEqual(alasql(`SELECT * FROM (${star}) q`), t1);
		assert.deepStrictEqual(alasql(`${star} ORDER BY a DESC`), [t1[1], t1[0]]);
		alasql(`CREATE VIEW v AS ${star}`);
		assert.deepStrictEqual(alasql('SELECT * FROM v'), t1);
		alasql(`CREATE TABLE t3 (id INT, a INT); INSERT INTO t3 ${star}`);
		assert.deepStrictEqual(alasql('SELECT * FROM t3'), t1);
		assert.deepStrictEqual(
			alasql(`SELECT ${db}.t1.*, COUNT(*) AS n FROM ${db}.t1 GROUP BY id`),
			alasql(`SELECT t1.*, COUNT(*) AS n FROM ${db}.t1 GROUP BY id`)
		);
	});

	it('F) A table that is not in the query is an error', function () {
		const message = `Cannot resolve ${db}.t1.*: table ${db}.t1 is not used in this query`;
		for (const sql of [
			`SELECT ${db}.t1.* FROM ${db}.t2`,
			`SELECT ${db}.t1.* FROM ${other}.t1`,
			`SELECT ${db}.t1.* FROM ? AS t1`,
			`SELECT ${db}.t1.*, COUNT(*) AS n FROM ${other}.t1 GROUP BY c`,
		]) {
			assert.throws(() => alasql(sql, [[{a: 1}]]), {message}, sql);
		}
		assert.throws(() => alasql(`SELECT nosuch.t1.* FROM ${db}.t1`), /table nosuch\.t1 is not used/);
	});

	it('G) The error of a table with an alias says what to write', function () {
		assert.throws(() => alasql(`SELECT ${db}.t1.* FROM ${db}.t1 AS x`), {
			message: `Table ${db}.t1 has the alias x in this query, so use x.* instead of ${db}.t1.*`,
		});
	});

	it('H) .* after anything else is still a syntax error', function () {
		for (const sql of ['SELECT a.b.c.* FROM t1', 'SELECT (1).* FROM t1', 'SELECT t1.*.* FROM t1']) {
			assert.throws(() => alasql.parse(sql), SyntaxError, sql);
		}
	});

	it('I) A parsed statement prints back', function () {
		const sql = `SELECT ${db}.t1.* FROM ${db}.t1`;
		assert.strictEqual(alasql.parse(sql).toString().replace(/\s+/g, ' ').trim(), sql);
	});
});
