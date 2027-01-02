if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

const testId = '3290'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - ALTER TABLE ADD COLUMN applies the rules of the new column`, function () {
	beforeEach(function () {
		alasql(`CREATE DATABASE test${testId}; USE test${testId}`);
		alasql('CREATE TABLE t (a INT)');
	});

	afterEach(function () {
		alasql(`DROP DATABASE test${testId}`);
	});

	it('A) The case of the issue', function () {
		alasql('INSERT INTO t VALUES (1)');
		assert.strictEqual(alasql('ALTER TABLE t ADD COLUMN e INT NOT NULL DEFAULT 4 UNIQUE'), 1);
		assert.deepStrictEqual(alasql('SELECT * FROM t'), [{a: 1, e: 4}]);
		assert.throws(() => alasql('INSERT INTO t (a) VALUES (2)'), /unique index/);
		assert.deepStrictEqual(alasql('SELECT * FROM t'), [{a: 1, e: 4}]);
	});

	it('B) DEFAULT fills the rows of the table and new rows, beside the DEFAULT of other columns', function () {
		alasql('CREATE TABLE d (a INT, b INT DEFAULT 1)');
		alasql('INSERT INTO d (a) VALUES (1), (2)');
		const insert = alasql.compile('INSERT INTO d (a) VALUES (?)');
		insert([3]);
		alasql('ALTER TABLE d ADD COLUMN c STRING DEFAULT "x"');
		alasql('ALTER TABLE d ADD COLUMN e INT DEFAULT (2 + 3)');
		insert([4]);
		alasql('INSERT INTO d (a) SELECT 5 AS a');
		alasql('UPDATE d SET c = "y"');
		alasql('UPDATE d SET c = DEFAULT WHERE a < 5');
		assert.deepStrictEqual(alasql('SELECT * FROM d'), [
			{a: 1, b: 1, c: 'x', e: 5},
			{a: 2, b: 1, c: 'x', e: 5},
			{a: 3, b: 1, c: 'x', e: 5},
			{a: 4, b: 1, c: 'x', e: 5},
			{a: 5, b: 1, c: 'y', e: 5},
		]);
	});

	it('C) NOT NULL and CHECK are checked on INSERT and UPDATE', function () {
		alasql('ALTER TABLE t ADD COLUMN b INT NOT NULL');
		alasql('ALTER TABLE t ADD COLUMN c INT CHECK (c > a)');
		alasql('INSERT INTO t VALUES (1, 1, 2)');
		assert.throws(() => alasql('INSERT INTO t (a, c) VALUES (1, 2)'), /NOT NULL column b/);
		assert.throws(() => alasql('INSERT INTO t VALUES (1, 1, 0)'), /CHECK/);
		assert.throws(() => alasql('UPDATE t SET b = NULL'), /NOT NULL column b/);
		assert.throws(() => alasql('UPDATE t SET c = 0'), /CHECK/);
		assert.deepStrictEqual(alasql('SELECT * FROM t'), [{a: 1, b: 1, c: 2}]);
	});

	it('D) IDENTITY and SERIAL number the rows of the table and go on from there', function () {
		alasql('INSERT INTO t VALUES (7), (8)');
		alasql('ALTER TABLE t ADD COLUMN id INT IDENTITY(10,5) PRIMARY KEY');
		alasql('ALTER TABLE t ADD COLUMN s SERIAL');
		alasql('INSERT INTO t (a) VALUES (9)');
		assert.deepStrictEqual(alasql('SELECT * FROM t'), [
			{a: 7, id: 10, s: 1},
			{a: 8, id: 15, s: 2},
			{a: 9, id: 20, s: 3},
		]);
		assert.throws(() => alasql('INSERT INTO t (a, id) VALUES (1, 15)'), /primary key index/);
	});

	it('E) The keys hold the rows of the table through UPDATE and DELETE', function () {
		alasql('INSERT INTO t VALUES (1), (2), (3)');
		alasql('ALTER TABLE t ADD COLUMN id INT IDENTITY(1,1) UNIQUE');
		assert.throws(() => alasql('UPDATE t SET id = 2 WHERE a = 1'), /already exists/);
		alasql('DELETE FROM t WHERE a = 2');
		alasql('UPDATE t SET id = 2 WHERE a = 1');
		alasql('INSERT INTO t VALUES (4, 1)');
		assert.deepStrictEqual(alasql('SELECT * FROM t'), [
			{a: 1, id: 2},
			{a: 3, id: 3},
			{a: 4, id: 1},
		]);
	});

	it('F) REFERENCES and ON UPDATE', function () {
		alasql('CREATE TABLE p (id INT PRIMARY KEY)');
		alasql('INSERT INTO p VALUES (1)');
		alasql('INSERT INTO t VALUES (1)');
		alasql('ALTER TABLE t ADD COLUMN pid INT REFERENCES p(id)');
		alasql('ALTER TABLE t ADD COLUMN n INT ON UPDATE (5)');
		assert.throws(() => alasql('UPDATE t SET pid = 2'), /Foreign key "2" not found/);
		assert.throws(
			() => alasql('INSERT INTO t (a, pid) VALUES (2, 2)'),
			/Foreign key "2" not found/
		);
		alasql('UPDATE t SET pid = 1');
		assert.deepStrictEqual(alasql('SELECT * FROM t'), [{a: 1, pid: 1, n: 5}]);
	});

	it('G) A column that the rows can not have is refused, and the table stays as it was', function () {
		alasql('INSERT INTO t VALUES (1), (2)');
		alasql('CREATE TABLE p (id INT PRIMARY KEY)');
		const refused = {
			'b INT NOT NULL': /NOT NULL column b/,
			'b INT DEFAULT 1 CHECK (b > a)': /CHECK/,
			'b INT DEFAULT 1 UNIQUE': /Cannot add column "b" .* same key/,
			'b INT PRIMARY KEY': /Cannot add column "b" .* same key/,
			'b INT DEFAULT 1 REFERENCES p(id)': /Foreign key "1" not found/,
		};
		for (const def in refused) {
			assert.throws(() => alasql(`ALTER TABLE t ADD COLUMN ${def}`), refused[def], def);
		}
		assert.throws(
			() => alasql('ALTER TABLE p ADD COLUMN b INT PRIMARY KEY'),
			/Cannot add column "b" because the primary key already exists/
		);
		alasql('INSERT INTO t VALUES (3)');
		assert.deepStrictEqual(alasql('SELECT * FROM t'), [{a: 1}, {a: 2}, {a: 3}]);
	});

	it('H) A UNIQUE column can be dropped and added again', function () {
		alasql('INSERT INTO t VALUES (1), (2)');
		alasql('ALTER TABLE t ADD COLUMN id INT IDENTITY(1,1) UNIQUE');
		alasql('ALTER TABLE t DROP COLUMN id');
		alasql('ALTER TABLE t ADD COLUMN id INT IDENTITY(5,1) UNIQUE');
		assert.strictEqual(alasql('DELETE FROM t WHERE id = 5'), 1);
		assert.deepStrictEqual(alasql('SELECT * FROM t'), [{a: 2, id: 6}]);
	});

	it('I) A table after ROLLBACK', function () {
		alasql('CREATE TABLE r (a INT, b INT DEFAULT 2)');
		alasql('INSERT INTO r (a) VALUES (1)');
		alasql('BEGIN TRANSACTION');
		alasql('ROLLBACK TRANSACTION');
		alasql('ALTER TABLE r ADD COLUMN c INT NOT NULL DEFAULT 3');
		alasql('INSERT INTO r (a) VALUES (2)');
		assert.deepStrictEqual(alasql('SELECT * FROM r'), [
			{a: 1, b: 2, c: 3},
			{a: 2, b: 2, c: 3},
		]);
	});

	it('J) A table in localStorage keeps the DEFAULT after ATTACH', function () {
		const autocommit = alasql.options.autocommit;
		alasql.options.autocommit = true;
		try {
			alasql(`CREATE localStorage DATABASE ls${testId}`);
			alasql(`ATTACH localStorage DATABASE ls${testId}`);
			alasql(`CREATE TABLE ls${testId}.t (a INT)`);
			alasql(`INSERT INTO ls${testId}.t VALUES (1)`);
			alasql(`ALTER TABLE ls${testId}.t ADD COLUMN b INT NOT NULL DEFAULT 2`);
			alasql(`DETACH DATABASE ls${testId}`);
			alasql(`ATTACH localStorage DATABASE ls${testId}`);
			alasql(`INSERT INTO ls${testId}.t (a) VALUES (2)`);
			assert.deepStrictEqual(alasql(`SELECT * FROM ls${testId}.t`), [
				{a: 1, b: 2},
				{a: 2, b: 2},
			]);
		} finally {
			alasql(`DETACH DATABASE ls${testId}`);
			alasql(`DROP localStorage DATABASE IF EXISTS ls${testId}`);
			alasql.options.autocommit = autocommit;
		}
	});
});
