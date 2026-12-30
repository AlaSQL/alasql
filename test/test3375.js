if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 3375 - a keyword is a name where the grammar has no other use for it', function () {
	const places = {
		column: name => `SELECT ${name} FROM t`,
		table: name => `SELECT a FROM ${name}`,
		alias: name => `SELECT a AS ${name} FROM t`,
		tablealias: name => `SELECT a FROM t AS ${name}`,
		create: name => `CREATE TABLE t (${name} INT)`,
		where: name => `SELECT a FROM t WHERE ${name} = 1`,
		orderby: name => `SELECT a FROM t ORDER BY ${name}`,
		insert: name => `INSERT INTO t (${name}) VALUES (1)`,
		update: name => `UPDATE t SET ${name} = 1`,
	};
	const words =
		'to show rename plan like graph call any grouping identity index target temp trigger';

	before(function () {
		alasql('CREATE DATABASE test3375');
		alasql('USE test3375');
	});

	after(function () {
		alasql('DROP DATABASE test3375');
	});

	for (const word of words.split(' ')) {
		it('A) ' + word.toUpperCase() + ' is a name', function () {
			for (const place in places) {
				// SELECT INDEX is a modifier, as SELECT VALUE
				if (word === 'index' && place === 'column') continue;
				const write = places[place];
				assert.deepStrictEqual(
					alasql.parse(write(word)),
					alasql.parse(write('[' + word + ']')),
					place
				);
			}
		});
	}

	it('B) Names in a whole statement', function () {
		const data = [
			{to: 'b', like: 2, plan: 1},
			{to: 'a', like: 1, plan: 1},
		];
		assert.deepStrictEqual(
			alasql(
				'SELECT to, SUM(like) AS any FROM ? AS graph WHERE graph.plan = 1 GROUP BY to ORDER BY to',
				[data]
			),
			[
				{to: 'a', any: 1},
				{to: 'b', any: 2},
			]
		);
		alasql('CREATE TABLE trigger (index INT, identity INT)');
		alasql('INSERT INTO trigger (index, identity) VALUES (1, 2)');
		alasql('UPDATE trigger SET identity = identity + 1 WHERE index = 1');
		assert.deepStrictEqual(alasql('SELECT * FROM trigger'), [{index: 1, identity: 3}]);
	});

	it('C) The keyword still works next to the name', function () {
		assert.deepStrictEqual(
			alasql("SELECT like FROM ? WHERE like LIKE 'a%'", [[{like: 'ab'}, {like: 'b'}]]),
			[{like: 'ab'}]
		);
		assert.deepStrictEqual(
			alasql('SELECT any FROM ? WHERE any = ANY(SELECT 1)', [[{any: 1}, {any: 2}]]),
			[{any: 1}]
		);
	});

	it('D) The name keeps its capitals', function () {
		assert.deepStrictEqual(alasql('SELECT To, Trigger FROM ?', [[{To: 1, Trigger: 2}]]), [
			{To: 1, Trigger: 2},
		]);
	});

	it('E) A mistake is still an error', function () {
		for (const sql of [
			'SELECT a, FROM t',
			'SELECT a FROM WHERE a = 1',
			'SELECT a FROM t WHERE',
			'SELECT a FROM t WHERE AND a = 1',
			'SELECT a FROM t WHERE IN (1, 2)',
			'SELECT a FROM JOIN u ON a = b',
			'SELECT a FROM t JOIN ON a = b',
			'SELECT a FROM t GROUP BY HAVING a = 1',
			'SELECT a FROM t DESC',
			'SELECT CASE WHEN THEN 1 END FROM t',
			'INSERT INTO (a) VALUES (1)',
			'UPDATE SET a = 1',
			"SELECT a LIKE ESCAPE '!' FROM t",
			'SELECT a FROM t 5 to',
		]) {
			assert.throws(() => alasql.parse(sql), sql);
		}
	});

	it('F) A keyword is not the type of a column', function () {
		assert.throws(() => alasql.parse('CREATE TABLE t (a UNIQUE)'));
		assert.throws(() => alasql.parse('CREATE TABLE t (a AUTO_INCREMENT)'));
		assert.throws(() => alasql.parse('CREATE TABLE t (a DATETIME CURRENT_TIMESTAMP)'));
	});

	// The two 4.x rules of the words that were names before
	it('G) A 4.x name is in lower case', function () {
		assert.deepStrictEqual(alasql('SELECT Action, Key AS Open FROM ?', [[{action: 1, key: 2}]]), [
			{action: 1, open: 2},
		]);
	});

	it('H) A mistake after a 4.x name is read as before', function () {
		const same = (sql, as) => assert.deepStrictEqual(alasql.parse(sql), alasql.parse(as), sql);
		same('SELECT action, FROM action', 'SELECT action, action');
		same('SELECT action FROM WHERE action', 'SELECT action FROM action');
		same('SELECT a FROM t WHERE action = = action', 'SELECT a FROM t WHERE action = action');
		same('SELECT action, to FROM t WHERE key = 1', 'SELECT action, key = 1');
		same('CREATE TABLE t (action INT, b key)', 'CREATE TABLE t (action INT, key)');
		assert.throws(() => alasql.parse('SELECT action, FROM t'), /Parsing halted/);
	});
});
