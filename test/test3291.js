if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

const testId = '3291'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - ALTER TABLE MODIFY COLUMN sets NOT NULL and DEFAULT`, function () {
	const inDatabase = (alasql, run) => {
		alasql(`CREATE DATABASE test${testId}; USE test${testId}`);
		try {
			run(alasql);
		} finally {
			alasql(`DROP DATABASE test${testId}`);
		}
	};

	it('A) Only the type changes by default (4.x)', function () {
		inDatabase(alasql, alasql => {
			alasql('CREATE TABLE t (a INT, b INT DEFAULT 2, c INT NOT NULL)');
			assert.strictEqual(alasql('ALTER TABLE t MODIFY COLUMN a INT NOT NULL DEFAULT 5'), 1);
			alasql('ALTER TABLE t MODIFY COLUMN b STRING');
			alasql('ALTER TABLE t MODIFY COLUMN c STRING');
			assert.strictEqual(alasql.tables.t.xcolumns.b.dbtypeid, 'STRING');
			alasql('INSERT INTO t (c) VALUES (1)');
			assert.deepStrictEqual(alasql('SELECT * FROM t'), [{a: undefined, b: 2, c: 1}]);
			assert.throws(() => alasql('INSERT INTO t (a) VALUES (1)'), /NOT NULL column c/);
		});
	});

	// The rules can only be set on the source, which a browser does not load
	if (typeof exports !== 'object') return;
	const {withRules} = require('./lib/rules');
	const standard = (title, run) =>
		it(title, () => withRules({modifyColumn: 'standard'}, alasql => inDatabase(alasql, run)));

	standard('B) The case of the issue', alasql => {
		alasql('CREATE TABLE t (a INT, b INT)');
		assert.strictEqual(alasql('ALTER TABLE t MODIFY COLUMN a INT NOT NULL DEFAULT 5'), 1);
		alasql('INSERT INTO t (b) VALUES (1)');
		assert.deepStrictEqual(alasql('SELECT * FROM t'), [{a: 5, b: 1}]);
	});

	standard('C) NOT NULL is checked on INSERT and UPDATE', alasql => {
		alasql('CREATE TABLE t (a INT, b INT)');
		alasql('INSERT INTO t VALUES (1, 1)');
		alasql('ALTER TABLE t MODIFY COLUMN a INT NOT NULL');

		assert.throws(() => alasql('INSERT INTO t (b) VALUES (2)'), /NOT NULL column a/);
		assert.throws(() => alasql('UPDATE t SET a = NULL'), /NOT NULL column a/);
		assert.deepStrictEqual(alasql('SELECT * FROM t'), [{a: 1, b: 1}]);
	});

	standard(
		'D) DEFAULT is used by INSERT, INSERT DEFAULT VALUES, INSERT SELECT and SET DEFAULT',
		alasql => {
			alasql('CREATE TABLE t (a INT DEFAULT 1, b INT DEFAULT 2)');
			alasql('ALTER TABLE t MODIFY COLUMN a INT DEFAULT (3 + 4)');

			alasql('INSERT INTO t (b) VALUES (1)');
			alasql('INSERT INTO t DEFAULT VALUES');
			alasql('INSERT INTO t (b) SELECT 3 AS b');
			alasql('INSERT INTO t VALUES (0, 4)');
			alasql('UPDATE t SET a = DEFAULT WHERE b = 4');
			assert.deepStrictEqual(alasql('SELECT * FROM t'), [
				{a: 7, b: 1},
				{a: 7, b: 2},
				{a: 7, b: 3},
				{a: 7, b: 4},
			]);
		}
	);

	standard('E) A definition without NOT NULL and DEFAULT removes them', alasql => {
		alasql('CREATE TABLE t (a INT NOT NULL DEFAULT 5, b INT DEFAULT 6, c INT)');
		alasql('ALTER TABLE t MODIFY COLUMN a STRING');
		alasql('INSERT INTO t (c) VALUES (1)');
		assert.deepStrictEqual(alasql('SELECT * FROM t'), [{a: undefined, b: 6, c: 1}]);
	});

	standard('F) The keys, checks and other rules of the column stay', alasql => {
		alasql(
			'CREATE TABLE t (a INT PRIMARY KEY, b INT UNIQUE CHECK (b > 0) ON UPDATE 9, c INT IDENTITY(1,1))'
		);
		alasql('INSERT INTO t (a, b) VALUES (1, 1)');
		alasql('ALTER TABLE t MODIFY COLUMN a INT NOT NULL');
		alasql('ALTER TABLE t MODIFY COLUMN b INT NOT NULL DEFAULT 2');
		alasql('ALTER TABLE t MODIFY COLUMN c INT');

		assert.throws(() => alasql('INSERT INTO t (a, b) VALUES (1, 3)'), /primary key index/);
		assert.throws(() => alasql('INSERT INTO t (a, b) VALUES (2, 1)'), /unique index/);
		assert.throws(() => alasql('INSERT INTO t (a, b) VALUES (2, -1)'), /CHECK/);
		alasql('INSERT INTO t (a) VALUES (2)');
		alasql('UPDATE t SET a = 3 WHERE a = 1');
		assert.deepStrictEqual(alasql('SELECT a, b FROM t ORDER BY a'), [
			{a: 2, b: 2},
			{a: 3, b: 9},
		]);
		assert.strictEqual(alasql.tables.t.identities.c.step, 1);
	});

	standard(
		'G) NOT NULL is refused when a row has no value, and the column stays as it was',
		alasql => {
			alasql('CREATE TABLE t (a INT, b INT)');
			alasql('INSERT INTO t (b) VALUES (1)');
			assert.throws(
				() => alasql('ALTER TABLE t MODIFY COLUMN a STRING NOT NULL DEFAULT 5'),
				/Cannot modify column "a" to NOT NULL because table "t" has rows without a value in it/
			);
			assert.strictEqual(alasql.tables.t.xcolumns.a.dbtypeid, 'INT');
			alasql('INSERT INTO t (b) VALUES (2)');
			assert.deepStrictEqual(alasql('SELECT * FROM t'), [
				{a: undefined, b: 1},
				{a: undefined, b: 2},
			]);
		}
	);

	standard('H) A compiled INSERT uses the new DEFAULT', alasql => {
		alasql('CREATE TABLE t (a INT DEFAULT 1, b INT)');
		const insert = alasql.compile('INSERT INTO t (b) VALUES (?)');
		insert([1]);
		alasql('ALTER TABLE t MODIFY COLUMN a INT DEFAULT 5');
		insert([2]);
		assert.deepStrictEqual(alasql('SELECT * FROM t'), [
			{a: 1, b: 1},
			{a: 5, b: 2},
		]);
	});

	standard('I) A table after ROLLBACK', alasql => {
		alasql('CREATE TABLE t (a INT DEFAULT 1, b INT DEFAULT 2, c INT)');
		alasql('BEGIN TRANSACTION');
		alasql('ROLLBACK TRANSACTION');
		alasql('ALTER TABLE t MODIFY COLUMN a INT NOT NULL DEFAULT 5');
		alasql('ALTER TABLE t MODIFY COLUMN b INT');
		alasql('INSERT INTO t (c) VALUES (1)');
		assert.deepStrictEqual(alasql('SELECT * FROM t'), [{a: 5, b: undefined, c: 1}]);
	});
});
