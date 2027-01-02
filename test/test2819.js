if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 2819 - CURRENT_TIME, LOCALTIME and LOCALTIMESTAMP', function () {
	const time = /^\d\d:\d\d:\d\d\.\d{3}$/;
	const timeZone = /^\d\d:\d\d:\d\d\.\d{3}[+-]\d\d:\d\d$/;
	const timestamp = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3}$/;
	const dateAsString = alasql.options.dateAsString;

	beforeEach(function () {
		alasql('CREATE DATABASE test2819; USE test2819');
		alasql.options.dateAsString = true;
		alasql('CREATE TABLE o (a INT)');
		alasql('INSERT INTO o VALUES (1), (2)');
		alasql(
			'CREATE TABLE named (a INT, [current_time] STRING, localtime STRING, localtimestamp INT)'
		);
		alasql("INSERT INTO named VALUES (1, 'ct', 'lt', 5)");
	});

	afterEach(function () {
		alasql.options.dateAsString = dateAsString;
		alasql('DROP DATABASE test2819');
	});

	function check(row) {
		assert.match(row.ct, timeZone);
		assert.match(row.lt, time);
		assert.match(row.ts, timestamp);
	}

	it('A) Work without FROM, in any case and with parentheses', function () {
		check(alasql('SELECT CURRENT_TIME AS ct, LOCALTIME AS lt, LOCALTIMESTAMP AS ts')[0]);
		check(alasql('SELECT current_time AS ct, localtime AS lt, localtimestamp AS ts')[0]);
		check(alasql('SELECT CURRENT_TIME() AS ct, LOCALTIME() AS lt, LOCALTIMESTAMP() AS ts')[0]);
		check(alasql('SELECT CURRENT_TIME AS ct, LOCALTIME AS lt, LOCALTIMESTAMP AS ts FROM DUAL')[0]);
		assert.deepEqual(Object.keys(alasql('SELECT LOCALTIME, CURRENT_TIME')[0]), [
			'LOCALTIME',
			'CURRENT_TIME',
		]);
	});

	it('B) Work with a table', function () {
		const res = alasql(
			'SELECT a, CURRENT_TIME AS ct, LOCALTIME AS lt, LOCALTIMESTAMP AS ts FROM o'
		);
		assert.deepEqual(
			res.map(r => r.a),
			[1, 2]
		);
		res.forEach(check);
	});

	it('C) Give the time of now', function () {
		alasql.options.dateAsString = false;
		const before = Date.now();
		const row = alasql('SELECT LOCALTIMESTAMP AS ts, CURRENT_TIME AS ct, LOCALTIME AS lt')[0];
		const after = Date.now();
		assert(row.ts instanceof Date);
		assert(row.ts.getTime() >= before && row.ts.getTime() <= after);

		// The date is not in the value, so it is one of the days the statement ran in
		const isNow = text =>
			[before, after].some(day => {
				const d = new Date(day);
				const date = [d.getFullYear(), d.getMonth() + 1, d.getDate()]
					.map(n => String(n).padStart(2, '0'))
					.join('-');
				const t = new Date(date + 'T' + text).getTime();
				return t >= before && t <= after;
			});
		assert(isNow(row.lt), row.lt);
		assert(isNow(row.ct), row.ct);
	});

	it('D) CURRENT_TIME writes the offset of the time zone', function () {
		const getTimezoneOffset = Date.prototype.getTimezoneOffset;
		const offsetOf = minutes => {
			Date.prototype.getTimezoneOffset = () => minutes;
			try {
				return alasql('SELECT VALUE CURRENT_TIME').slice(12);
			} finally {
				Date.prototype.getTimezoneOffset = getTimezoneOffset;
			}
		};
		assert.equal(offsetOf(0), '+00:00');
		assert.equal(offsetOf(-330), '+05:30');
		assert.equal(offsetOf(210), '-03:30');
	});

	it('E) Work in expressions, WHERE, JOIN and ORDER BY', function () {
		const row = alasql("SELECT LEN(LOCALTIME) AS n, 'at ' || LOCALTIME AS s")[0];
		assert.equal(row.n, 12);
		assert.match(row.s, /^at \d\d:/);
		const where = "LOCALTIMESTAMP > '2020-01-01' AND LOCALTIME >= '00' AND CURRENT_TIME >= '00'";
		assert.equal(alasql(`SELECT * FROM o WHERE ${where}`).length, 2);
		assert.equal(alasql('SELECT * FROM o WHERE LOCALTIME IS NULL').length, 0);
		assert.equal(
			alasql("SELECT o.a FROM o JOIN o AS p ON o.a = p.a AND LOCALTIME >= '00'").length,
			2
		);
		assert.deepEqual(alasql('SELECT a FROM o ORDER BY LOCALTIME IS NULL, a DESC'), [
			{a: 2},
			{a: 1},
		]);
	});

	it('F) Work in a grouped query', function () {
		const res = alasql(
			"SELECT a, LOCALTIME AS lt, 'x' || LOCALTIME AS s, COUNT(*) AS n FROM o GROUP BY a HAVING LOCALTIME >= '00' ORDER BY a"
		);
		assert.equal(res.length, 2);
		assert.match(res[0].lt, time);
		assert.match(res[0].s, /^x\d\d:/);
		assert.equal(alasql('SELECT LOCALTIME AS lt, COUNT(*) AS n FROM o')[0].n, 2);
	});

	it('G) Work in subqueries, views and UNION', function () {
		assert.match(alasql('SELECT x FROM (SELECT LOCALTIME AS x FROM o) AS q')[0].x, time);
		assert.match(alasql('SELECT x FROM (SELECT LOCALTIME AS x) AS q')[0].x, time);
		assert.match(alasql('SELECT a, (SELECT LOCALTIME) AS x FROM o')[1].x, time);
		const union = alasql('SELECT a AS x FROM ? UNION ALL SELECT LOCALTIME AS x', [[{a: 1}]]);
		assert.match(union[1].x, time);
		alasql('CREATE VIEW v AS SELECT a, LOCALTIME AS x FROM o');
		assert.match(alasql('SELECT * FROM v')[0].x, time);
	});

	it('H) Work in INSERT, DEFAULT, UPDATE, DELETE, SET and IF', function () {
		alasql(
			'CREATE TABLE d (id INT, ct STRING DEFAULT (CURRENT_TIME), lt TIME DEFAULT (LOCALTIME), ts DATETIME DEFAULT (LOCALTIMESTAMP))'
		);
		alasql('INSERT INTO d (id) VALUES (1)');
		alasql('INSERT INTO d VALUES (2, CURRENT_TIME, LOCALTIME, LOCALTIMESTAMP)');
		alasql(
			'INSERT INTO d SELECT 3 AS id, CURRENT_TIME AS ct, LOCALTIME AS lt, LOCALTIMESTAMP AS ts'
		);
		const rows = alasql('SELECT * FROM d');
		assert.equal(rows.length, 3);
		rows.forEach(check);

		assert.equal(
			alasql("UPDATE d SET lt = 'x' || LOCALTIME WHERE id = 1 AND LOCALTIME >= '00'"),
			1
		);
		assert.match(alasql('SELECT VALUE lt FROM d WHERE id = 1'), /^x\d\d:/);
		assert.equal(alasql('DELETE FROM d WHERE ts <= LOCALTIMESTAMP'), 3);

		alasql('SET @t2819 = LOCALTIME');
		assert.match(alasql('SELECT VALUE @t2819'), time);
		delete alasql.vars.t2819;
		assert.deepEqual(alasql("IF LOCALTIME >= '00' SELECT 1 AS yes ELSE SELECT 0 AS yes"), [
			{yes: 1},
		]);
	});

	it('I) A column of that name wins', function () {
		const row = {current_time: 'ct', localtime: 'lt', localtimestamp: 5};
		assert.deepEqual(alasql('SELECT current_time, localtime, localtimestamp FROM named'), [row]);
		assert.deepEqual(
			alasql('SELECT n.current_time, n.localtime, n.localtimestamp FROM named AS n'),
			[row]
		);
		assert.deepEqual(alasql("SELECT o.a, localtime FROM o JOIN named ON localtime = 'lt'"), [
			{a: 1, localtime: 'lt'},
			{a: 2, localtime: 'lt'},
		]);
		assert.deepEqual(
			alasql('SELECT localtime, COUNT(*) AS n FROM named GROUP BY localtime HAVING localtime = ?', [
				'lt',
			]),
			[{localtime: 'lt', n: 1}]
		);
		alasql('UPDATE named SET a = localtimestamp WHERE localtime = ?', ['lt']);
		assert.equal(alasql('SELECT VALUE a FROM named'), 5);
		assert.equal(alasql('DELETE FROM named WHERE localtime = ?', ['x']), 0);
		// also when the row has no value for it
		alasql('INSERT INTO named (a) VALUES (6)');
		assert.deepEqual(alasql('SELECT a FROM named WHERE localtime IS NULL'), [{a: 6}]);
		assert.equal(alasql('DELETE FROM named WHERE localtime IS NULL'), 1);
	});

	it('J) A source that does not declare its columns is read as before', function () {
		const data = [{localtime: 'lt'}, {a: 1}];
		assert.deepEqual(alasql('SELECT localtime FROM ?', [data]), [
			{localtime: 'lt'},
			{localtime: undefined},
		]);
		assert.deepEqual(alasql('SELECT localtime FROM (SELECT a AS localtime FROM o) AS q'), [
			{localtime: 1},
			{localtime: 2},
		]);
		assert.match(alasql('SELECT VALUE LOCALTIME() FROM ?', [data]), time);
	});

	it('K) The words stay usable as aliases, table names and qualified names', function () {
		assert.deepEqual(alasql('SELECT a AS localtime FROM o ORDER BY localtime DESC'), [
			{localtime: 2},
			{localtime: 1},
		]);
		assert.deepEqual(
			alasql('SELECT a AS localtime, COUNT(*) AS n FROM o GROUP BY a HAVING localtime = 2'),
			[{localtime: 2, n: 1}]
		);
		alasql('CREATE TABLE localtime (current_time INT)');
		alasql('INSERT INTO localtime (current_time) VALUES (7)');
		assert.deepEqual(alasql('SELECT localtime.current_time FROM localtime'), [{current_time: 7}]);
		assert.throws(() => alasql('SELECT o.localtime FROM o'), /Column does not exist: localtime/);
	});

	it('L) A cached statement reads a column that is added later', function () {
		assert.match(alasql('SELECT LOCALTIME AS x FROM o')[0].x, time);
		alasql('ALTER TABLE o ADD COLUMN LOCALTIME STRING');
		alasql("UPDATE o SET LOCALTIME = 'col'");
		assert.equal(alasql('SELECT LOCALTIME AS x FROM o')[0].x, 'col');
	});
});
