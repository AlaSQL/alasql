if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '2604';

// Where SQLite runs a query, the expected result or ambiguous column is what SQLite gives
describe(`Test ${testId} - two sources with the same name in one query`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
		alasql('create database d2604; create table d2604.t1 (id int, v int)');
		alasql('insert into d2604.t1 values (1, 10), (2, 20), (3, 30)');
		alasql('create database e2604; create table e2604.t1 (id int, w int)');
		alasql('insert into e2604.t1 values (1, 99)');
		alasql('create table t1 (id int, z int)');
		alasql('insert into t1 values (1, 5)');
		alasql('create table t (id int, p int)');
		alasql('insert into t values (1, 2), (2, 3)');
		// tables without column definitions
		alasql('create table d2604.nc; insert into d2604.nc values {id: 1, v: 10}');
		alasql('create table e2604.nc; insert into e2604.nc values {id: 1, w: 99}');
	});

	after(function () {
		alasql('drop database d2604');
		alasql('drop database e2604');
		alasql('drop database test' + testId);
	});

	const both = ' FROM d2604.t1 JOIN e2604.t1';
	const comma = ' FROM d2604.t1, e2604.t1';

	it('A) The same table name in two databases keeps both tables', function () {
		assert.deepStrictEqual(alasql('SELECT *' + both + ' USING id'), [{id: 1, v: 10, w: 99}]);
		assert.deepStrictEqual(alasql('SELECT * FROM d2604.t1 NATURAL JOIN e2604.t1'), [
			{id: 1, v: 10, w: 99},
		]);
		assert.deepStrictEqual(alasql('SELECT v, w' + both + ' USING id'), [{v: 10, w: 99}]);
		assert.deepStrictEqual(alasql('SELECT * FROM d2604.t1 LEFT JOIN e2604.t1 USING id'), [
			{id: 1, v: 10, w: 99},
			{id: 2, v: 20, w: undefined},
			{id: 3, v: 30, w: undefined},
		]);
		assert.deepStrictEqual(alasql('SELECT COUNT(*) AS n' + comma), [{n: 3}]);
	});

	it('B) A table of the current database and one of the same name in another', function () {
		assert.deepStrictEqual(alasql('SELECT * FROM t1 JOIN d2604.t1 USING id'), [
			{id: 1, z: 5, v: 10},
		]);
		assert.throws(
			() => alasql('SELECT * FROM t1 JOIN d2604.t1 ON t1.id = t1.id'),
			/ambiguous column name: t1\.id$/
		);
	});

	it('C) table.column is ambiguous when both tables have the column', function () {
		const ambiguous = /ambiguous column name: t1\.id$/;
		assert.throws(() => alasql('SELECT *' + both + ' ON t1.id = t1.id'), ambiguous);
		assert.throws(() => alasql('SELECT t1.id' + comma), ambiguous);
		assert.throws(() => alasql('SELECT *' + comma + ' WHERE t1.id > 0'), ambiguous);
		assert.throws(() => alasql('SELECT v' + comma + ' ORDER BY t1.id'), ambiguous);
		assert.throws(
			() => alasql('SELECT t1.id, COUNT(*) AS n' + comma + ' GROUP BY t1.id'),
			ambiguous
		);
		assert.throws(() => alasql('SELECT ABS(t1.id) AS a' + comma), ambiguous);
	});

	it('D) table.column reads the one table that has the column', function () {
		assert.deepStrictEqual(alasql('SELECT t1.v, t1.w' + both + ' USING id'), [{v: 10, w: 99}]);
		assert.deepStrictEqual(alasql('SELECT v' + comma + ' WHERE t1.v > 10'), [{v: 20}, {v: 30}]);
		assert.deepStrictEqual(alasql('SELECT v' + comma + ' ORDER BY t1.v DESC'), [
			{v: 30},
			{v: 20},
			{v: 10},
		]);
		assert.deepStrictEqual(alasql('SELECT *' + both + ' ON t1.v = t1.w'), []);
	});

	it('E) table.column of a SELECT around a subquery', function () {
		assert.deepStrictEqual(
			alasql('SELECT v' + comma + ' WHERE EXISTS (SELECT 1 FROM t WHERE t.id * 10 = t1.v)'),
			[{v: 10}, {v: 20}]
		);
		assert.throws(
			() => alasql('SELECT v' + comma + ' WHERE EXISTS (SELECT 1 FROM t WHERE t.id = t1.id)'),
			/ambiguous column name: t1\.id$/
		);
		const having = ' FROM t GROUP BY t.p HAVING t.p = ';
		assert.deepStrictEqual(
			alasql('SELECT t1.v, (SELECT t.p' + having + 't1.v / 10) AS m' + comma),
			[
				{v: 10, m: undefined},
				{v: 20, m: 2},
				{v: 30, m: 3},
			]
		);
		assert.throws(
			() => alasql('SELECT t1.v, (SELECT t.p' + having + 't1.id + 1) AS m' + comma),
			/ambiguous column name: t1\.id$/
		);
	});

	it('F) table.* is every table of that name', function () {
		assert.deepStrictEqual(alasql('SELECT t1.*' + both + ' USING id'), [{id: 1, v: 10, w: 99}]);
	});

	it('G) With aliases the tables of two databases are read as before', function () {
		assert.deepStrictEqual(
			alasql('SELECT a.v, b.w FROM d2604.t1 a JOIN e2604.t1 b ON a.id = b.id'),
			[{v: 10, w: 99}]
		);
	});

	it('H) The same table twice without an alias is an error', function () {
		const twice = /Two sources in FROM and JOIN are named "t": give one of them an alias$/;
		assert.throws(() => alasql('SELECT * FROM t JOIN t ON t.id = t.p'), twice);
		assert.throws(() => alasql('SELECT * FROM t, t'), twice);
		assert.throws(() => alasql('SELECT * FROM t JOIN t1 ON t.id = t1.id JOIN t USING id'), twice);
	});

	it('I) Two sources with one alias, or a table and a subquery of its name, are an error', function () {
		assert.throws(
			() => alasql('SELECT * FROM t AS a JOIN t1 AS a ON a.id = a.id'),
			/Two sources in FROM and JOIN are named "a": give one of them an alias$/
		);
		assert.throws(
			() => alasql('SELECT * FROM t JOIN (SELECT 1 AS id) AS t ON t.id = 1'),
			/Two sources in FROM and JOIN are named "t": give one of them an alias$/
		);
	});

	it('J) Two subqueries, parameters or functions without an alias are an error', function () {
		const unnamed = /Two sources in FROM and JOIN have no alias: give each of them an alias$/;
		const data = [[{x: 1}], [{y: 2}]];
		assert.throws(() => alasql('SELECT * FROM ?, ?', data), unnamed);
		assert.throws(() => alasql('SELECT * FROM (SELECT 1 AS a), (SELECT 2 AS b)'), unnamed);
		assert.throws(() => alasql('SELECT * FROM RANGE(1, 2), RANGE(1, 3)'), unnamed);
		assert.throws(() => alasql('SELECT * FROM RANGE(1, 2) JOIN RANGE(1, 3)'), unnamed);
		assert.deepStrictEqual(alasql('SELECT * FROM ? a, ? b', data), [{x: 1, y: 2}]);
		// an alias default that the query writes is a name
		const named = /Two sources in FROM and JOIN are named "default": give one of them an alias$/;
		assert.throws(() => alasql('SELECT * FROM (SELECT 1 AS a), (SELECT 2 AS b) AS default'), named);
		assert.throws(() => alasql('SELECT * FROM (SELECT 1 AS a) AS default, (SELECT 2 AS b)'), named);
		assert.throws(() => alasql('SELECT * FROM RANGE(1, 2) JOIN RANGE(1, 3) AS default'), named);
	});

	it('K) A table joined to itself with aliases is read as before', function () {
		assert.deepStrictEqual(
			alasql('SELECT a.id AS aid, b.id AS bid FROM t AS a JOIN t AS b ON a.id = b.p'),
			[{aid: 2, bid: 1}]
		);
		assert.deepStrictEqual(alasql('SELECT t.id, x.p FROM t JOIN t AS x ON t.id = x.p'), [
			{id: 2, p: 2},
		]);
		assert.deepStrictEqual(
			alasql('SELECT * FROM t WHERE EXISTS (SELECT 1 FROM t AS x WHERE x.id = t.p)'),
			[{id: 1, p: 2}]
		);
	});

	it('L) table._ is ambiguous when two tables have that name', function () {
		assert.throws(() => alasql('SELECT t1._' + comma), /ambiguous column name: t1\._$/);
	});

	it('M) A column that no table of that name has', function () {
		assert.throws(() => alasql('SELECT t1.z' + comma), /Column does not exist: z$/);
		assert.deepStrictEqual(alasql('SELECT *' + comma + ' WHERE t1.z = 5'), []);
		// SQLite reads the table of that name of the SELECT around
		assert.deepStrictEqual(
			alasql('SELECT * FROM t1 WHERE EXISTS (SELECT 1' + comma + ' WHERE t1.z = 5)'),
			[{id: 1, z: 5}]
		);
	});

	it('N) Tables without column definitions can have any column', function () {
		const nc = ' FROM d2604.nc, e2604.nc';
		assert.throws(() => alasql('SELECT nc.v' + nc), /ambiguous column name: nc\.v$/);
		assert.deepStrictEqual(alasql('SELECT nc.v FROM d2604.nc'), [{v: 10}]);
	});

	it('O) JOIN * with joinstar json or underscore names the tables database.table', function () {
		const joinstar = alasql.options.joinstar;
		try {
			alasql.options.joinstar = 'json';
			assert.deepStrictEqual(alasql('SELECT *' + both + ' USING id'), [
				{'d2604.t1': {id: 1, v: 10}, 'e2604.t1': {id: 1, w: 99}},
			]);
			alasql.options.joinstar = 'underscore';
			assert.deepStrictEqual(alasql('SELECT *' + both + ' USING id'), [
				{'d2604.t1_id': 1, 'd2604.t1_v': 10, 'e2604.t1_id': 1, 'e2604.t1_w': 99},
			]);
		} finally {
			alasql.options.joinstar = joinstar;
		}
	});

	it('P) A key that a row has beyond the column definitions of its table', function () {
		alasql('create table d2604.x (id int, v int); insert into d2604.x values (1, 10), (2, 20)');
		alasql('create table e2604.x (id int, w int); insert into e2604.x values {id: 1, w: 99, z: 7}');
		const x = ' FROM d2604.x, e2604.x';
		// no table of that name defines z, so the rows are asked for it, as for one table
		assert.deepStrictEqual(alasql('SELECT v' + x + ' WHERE x.z = 7'), [{v: 10}, {v: 20}]);
		assert.deepStrictEqual(alasql('SELECT x.v FROM e2604.x, d2604.x WHERE x.z = 7'), [
			{v: 10},
			{v: 20},
		]);
		assert.deepStrictEqual(alasql('SELECT v' + x + ' ORDER BY x.z, v DESC'), [{v: 20}, {v: 10}]);
		// in the HAVING of a subquery
		assert.deepStrictEqual(
			alasql('SELECT v, (SELECT t.p FROM t GROUP BY t.p HAVING t.p = x.z - 5) AS m' + x),
			[
				{v: 10, m: 2},
				{v: 20, m: 2},
			]
		);
		assert.throws(() => alasql('SELECT x.z' + x), /Column does not exist: z$/);
		assert.throws(
			() => alasql('SELECT x.id' + x + ' WHERE x.z = 7'),
			/ambiguous column name: x\.id$/
		);
	});
});
