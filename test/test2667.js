if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '2667'; // A run context per run of a statement

describe(`Test ${testId} - a run context per run of a statement`, function () {
	const rows = sql => alasql('SELECT * FROM ' + sql);

	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
		alasql('CREATE TABLE u (x INT); INSERT INTO u VALUES (1),(2)');

		alasql.from.SLOW2667 = function (ms, opts, cb, idx, query) {
			setTimeout(() => cb && cb(opts.rows, idx, query), ms);
			return null;
		};
		// An engine that calls wherefn and assignfn without alasql, as IndexedDB does
		alasql.engines.ENGINE2667 = {
			updateTable(databaseid, tableid, assignfn, wherefn, params, cb) {
				var found = alasql.databases[databaseid].tables[tableid].data.filter(
					r => !wherefn || wherefn(r, params)
				);
				found.forEach(r => assignfn(r, params));
				if (cb) cb(found.length);
				return found.length;
			},
			intoTable(databaseid, tableid, rows, columns, cb) {
				if (cb) cb(rows.length);
				return rows.length;
			},
		};
		alasql('create database engine' + testId);
		alasql('CREATE TABLE engine2667.h (v INT); CREATE TABLE engine2667.i (v INT)');
		alasql.databases['engine' + testId].engineid = 'ENGINE2667';
	});

	after(function () {
		delete alasql.from.SLOW2667;
		delete alasql.fn.INNER2667;
		alasql.databases['engine' + testId].engineid = undefined;
		delete alasql.engines.ENGINE2667;
		alasql('drop database engine' + testId);
		alasql('drop database test' + testId);
	});

	it('A) UPDATE with IN (SELECT ...) run twice with other parameters (#3137)', function () {
		alasql('CREATE TABLE a (a INT, b INT); INSERT INTO a VALUES (1,0),(2,0),(3,0)');
		var sql = 'UPDATE a SET b = b + 1 WHERE a IN (SELECT x FROM u WHERE x <= ?)';
		var res = [alasql(sql, [1]), alasql(sql, [2]), rows('a')];
		assert.deepStrictEqual(res, [
			1,
			2,
			[
				{a: 1, b: 2},
				{a: 2, b: 1},
				{a: 3, b: 0},
			],
		]);
	});

	it('B) DELETE with IN (SELECT ...) run twice with other parameters (#3137)', function () {
		alasql('CREATE TABLE b (a INT); INSERT INTO b VALUES (1),(2),(3)');
		var sql = 'DELETE FROM b WHERE a IN (SELECT x FROM u WHERE x <= ?)';
		var res = [alasql(sql, [1]), alasql(sql, [2]), rows('b')];
		assert.deepStrictEqual(res, [1, 1, [{a: 3}]]);
	});

	it('C) UPDATE with NOT IN (SELECT ...) run twice with other parameters', function () {
		alasql('CREATE TABLE c (a INT, b INT); INSERT INTO c VALUES (1,0),(2,0),(3,0)');
		var sql = 'UPDATE c SET b = b + 1 WHERE a NOT IN (SELECT x FROM u WHERE x <= ?)';
		var res = [alasql(sql, [2]), alasql(sql, [1]), rows('c')];
		assert.deepStrictEqual(res, [
			1,
			2,
			[
				{a: 1, b: 0},
				{a: 2, b: 1},
				{a: 3, b: 2},
			],
		]);
	});

	it('D) DELETE with a scalar subquery that reads a parameter (#3138)', function () {
		alasql('CREATE TABLE d (a INT); INSERT INTO d VALUES (1),(2),(3)');
		var sql = 'DELETE FROM d WHERE a = (SELECT MAX(x) FROM u WHERE x < ?)';
		var res = [alasql(sql, [2]), alasql(sql, [3]), rows('d')];
		assert.deepStrictEqual(res, [1, 1, [{a: 3}]]);
	});

	it('E) INSERT VALUES with a scalar subquery that reads a parameter (#3138)', function () {
		alasql('CREATE TABLE e (a INT)');
		var sql = 'INSERT INTO e VALUES ((SELECT MAX(x) FROM u WHERE x < ?))';
		var res = [alasql(sql, [2]), alasql(sql, [3]), rows('e')];
		assert.deepStrictEqual(res, [1, 1, [{a: 1}, {a: 2}]]);
	});

	it('F) LIMIT ? on a parenthesised part of a set operation (#3139)', function () {
		alasql('CREATE TABLE f1 (a INT); INSERT INTO f1 VALUES (1),(2),(3),(4)');
		alasql('CREATE TABLE f2 (a INT); INSERT INTO f2 VALUES (5),(6),(7)');
		var sql = '(SELECT COLUMN a FROM f1 LIMIT 2) UNION ALL (SELECT a FROM f2 LIMIT ?)';
		var res = [alasql(sql, [1]), alasql(sql, [2])];
		assert.deepStrictEqual(res, [
			[1, 2, 5],
			[1, 2, 5, 6],
		]);
	});

	it('G) UPDATE with a subquery in SET and in WHERE', function () {
		alasql('CREATE TABLE g (v INT); INSERT INTO g VALUES (1),(2),(3)');
		var sql =
			'UPDATE g SET v = (SELECT MAX(x) FROM u WHERE x <= ?) * 10 WHERE v IN (SELECT x FROM u WHERE x <= ?)';
		var res = [alasql(sql, [1, 1]), alasql(sql, [2, 2]), rows('g')];
		assert.deepStrictEqual(res, [1, 1, [{v: 10}, {v: 20}, {v: 3}]]);
	});

	it('H) UPDATE through an engine that calls wherefn and assignfn without alasql', function () {
		var h = alasql.databases['engine' + testId].tables.h;
		h.data = [{v: 1}, {v: 2}, {v: 3}];
		var sql =
			'UPDATE engine2667.h SET v = (SELECT MAX(x) FROM test2667.u WHERE x <= ?) * 10 WHERE v IN (SELECT x FROM test2667.u WHERE x <= ?)';
		var res = [alasql(sql, [1, 1]), alasql(sql, [2, 2]), h.data];
		assert.deepStrictEqual(res, [1, 1, [{v: 10}, {v: 20}, {v: 3}]]);
	});

	it('I) INSERT VALUES with a subquery through an engine with intoTable', function () {
		var i = alasql.databases['engine' + testId].tables.i;
		var sql = 'INSERT INTO engine2667.i VALUES ((SELECT MAX(x) FROM test2667.u WHERE x < ?))';
		alasql(sql, [2]);
		alasql(sql, [3]);
		assert.deepStrictEqual(i.data, [{v: 1}, {v: 2}]);
	});

	it('J) LIMIT ? OFFSET ? of a run inside a run of the same SQL', function () {
		alasql('CREATE TABLE j (a INT); INSERT INTO j VALUES (1),(2),(3),(4),(5)');
		var sql = 'SELECT COLUMN a FROM j WHERE INNER2667() LIMIT ? OFFSET ?';
		var inner;
		alasql.fn.INNER2667 = function () {
			if (!inner) {
				inner = [];
				inner = alasql(sql, [1, 3]);
			}
			return true;
		};
		var outer = alasql(sql, [2, 1]);
		assert.deepStrictEqual([outer, inner], [[2, 3], [4]]);
	});

	it('K) LIMIT ? OFFSET ? of two overlapping runs of the same SQL', async function () {
		var sql = 'SELECT COLUMN x FROM SLOW2667(?, ?) LIMIT ? OFFSET ?';
		var slow = {rows: [{x: 1}, {x: 2}, {x: 3}, {x: 4}, {x: 5}]};
		var res = await Promise.all([
			alasql.promise(sql, [30, slow, 2, 1]),
			alasql.promise(sql, [10, slow, 1, 3]),
		]);
		assert.deepStrictEqual(res, [[2, 3], [4]]);
	});

	it('L) A run leaves no parameters and no subquery cache behind', function () {
		alasql('CREATE TABLE l (a INT); INSERT INTO l VALUES (1),(2),(3)');
		var select = alasql.compile('SELECT a FROM l WHERE a IN (SELECT x FROM u WHERE x <= ?)');
		select([2]);
		var nodes = [
			'UPDATE l SET a = a + (SELECT MAX(x) FROM u WHERE x <= ?) WHERE a IN (SELECT x FROM u)',
			'DELETE FROM l WHERE a IN (SELECT x FROM u WHERE x <= ?)',
			'INSERT INTO l VALUES ((SELECT MAX(x) FROM u WHERE x <= ?))',
		].map(function (sql) {
			var node = alasql.parse(sql).statements[0];
			node.compile('test' + testId)([2]);
			return node;
		});
		var left = [select.query].concat(nodes).map(function (shared) {
			return ['params', 'subqueryCache', 'ctx'].filter(key => key in shared);
		});
		assert.deepStrictEqual(left, [[], [], [], []]);
	});
});
