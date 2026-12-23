if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

const testId = '3292'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - ALTER TABLE RENAME COLUMN renames the column in the rules of the table`, function () {
	beforeEach(function () {
		alasql(`CREATE DATABASE test${testId}; USE test${testId}`);
	});

	afterEach(function () {
		alasql(`DROP DATABASE test${testId}`);
	});

	it('A) A primary key', function () {
		alasql('CREATE TABLE t (a INT PRIMARY KEY, b INT)');
		alasql('INSERT INTO t VALUES (1, 1)');
		alasql('ALTER TABLE t RENAME COLUMN a TO z');

		assert.strictEqual(alasql('INSERT INTO t (z, b) VALUES (2, 1)'), 1);
		assert.strictEqual(alasql('INSERT INTO t (z, b) VALUES (3, 1)'), 1);
		// the rows from before the change are still in the index of the key
		assert.throws(() => alasql('INSERT INTO t (z, b) VALUES (1, 1)'), /primary key index/);
		assert.throws(() => alasql('UPDATE t SET z = 1 WHERE z = 2'), /Record already exists/);
		assert.strictEqual(alasql('INSERT OR REPLACE INTO t VALUES (1, 5)'), 1);
		assert.strictEqual(alasql('DELETE FROM t WHERE z = 3'), 1);
		assert.deepStrictEqual(alasql('SELECT z, b FROM t ORDER BY z'), [
			{z: 1, b: 5},
			{z: 2, b: 1},
		]);
	});

	it('B) Keys on several columns, a prefix, a double-quoted name and an expression', function () {
		alasql(
			'CREATE TABLE t (a STRING, b INT, c INT, PRIMARY KEY (a(2), b), UNIQUE (a(3), c), UNIQUE ("c", "b"), UNIQUE (b * 10 + c))'
		);
		alasql("INSERT INTO t VALUES ('abcd', 1, 1)");
		alasql('ALTER TABLE t RENAME COLUMN a TO x');
		alasql('ALTER TABLE t RENAME COLUMN c TO z');

		const insert = values => () => alasql(`INSERT INTO t (x, b, z) VALUES (${values})`);
		assert.throws(insert("'abzz', 1, 5"), /primary key index/);
		assert.throws(insert("'abcz', 5, 1"), /unique index/);
		assert.throws(insert("'zz', 1, 1"), /unique index/);
		assert.throws(insert("'zz', 0, 11"), /unique index/);
		assert.strictEqual(insert("'zz', 2, 1")(), 1);
		assert.strictEqual(insert("'yy', 3, 1")(), 1);
	});

	it('C) CREATE UNIQUE INDEX', function () {
		alasql('CREATE TABLE t (a INT, b INT)');
		alasql('INSERT INTO t VALUES (1, 1)');
		alasql('CREATE UNIQUE INDEX ix3292 ON t (a)');
		alasql('ALTER TABLE t RENAME COLUMN a TO z');

		assert.strictEqual(alasql('INSERT INTO t (z, b) VALUES (2, 1)'), 1);
		assert.strictEqual(alasql('INSERT INTO t (z, b) VALUES (3, 1)'), 1);
		assert.throws(() => alasql('INSERT INTO t (z, b) VALUES (1, 1)'), /unique index/);

		const {uk, uniqs, uniqdefs} = alasql.tables.t;
		assert.deepStrictEqual(uniqdefs, {ix3292: {rightfns: uk[0].onrightfns, hh: uk[0].hh}});
		assert.deepStrictEqual(Object.keys(uniqs), ['' + uk[0].hh]);
	});

	it('D) CHECK constraints of a column and of the table', function () {
		alasql(
			'CREATE TABLE t (a INT CHECK (a > 0), b INT, CONSTRAINT ab CHECK (a < b), CONSTRAINT q CHECK ("a" <> 7))'
		);
		alasql('ALTER TABLE t RENAME COLUMN a TO z');

		assert.throws(() => alasql('INSERT INTO t (z, b) VALUES (0, 9)'), /CHECK constraint $/);
		assert.throws(() => alasql('INSERT INTO t (z, b) VALUES (9, 1)'), /CHECK constraint ab/);
		assert.throws(() => alasql('INSERT INTO t (z, b) VALUES (7, 9)'), /CHECK constraint q/);
		assert.strictEqual(alasql('INSERT INTO t (z, b) VALUES (1, 9)'), 1);
		assert.throws(() => alasql('UPDATE t SET z = 10'), /CHECK constraint ab/);
	});

	it('E) DEFAULT, ON UPDATE and IDENTITY, and the counter goes on', function () {
		alasql(
			'CREATE TABLE t (id INT IDENTITY(10, 5), d INT DEFAULT 3, u INT ON UPDATE (d + 1), k INT)'
		);
		alasql('INSERT INTO t (k) VALUES (1)');
		alasql('ALTER TABLE t RENAME COLUMN id TO id2');
		alasql('ALTER TABLE t RENAME COLUMN d TO d2');
		alasql('ALTER TABLE t RENAME COLUMN u TO u2');
		alasql('INSERT INTO t (k) VALUES (2)');
		alasql('INSERT INTO t (k) SELECT 3 AS k');
		alasql('UPDATE t SET k = 4 WHERE k = 1');

		// SELECT * shows a key that is not a column too, so the rows are compared as they are
		assert.deepStrictEqual(alasql.tables.t.data, [
			{id2: 10, d2: 3, u2: 4, k: 4},
			{id2: 15, d2: 3, k: 2},
			{id2: 20, d2: 3, k: 3},
		]);
	});

	it('F) The foreign keys of the table', function () {
		alasql('CREATE TABLE p (id INT PRIMARY KEY)');
		alasql('INSERT INTO p VALUES (1)');
		alasql('CREATE TABLE c (r INT REFERENCES p (id), s INT, FOREIGN KEY (s) REFERENCES p (id))');
		alasql('ALTER TABLE c RENAME COLUMN r TO r2');
		alasql('ALTER TABLE c RENAME COLUMN s TO s2');

		assert.throws(() => alasql('INSERT INTO c (r2, s2) VALUES (2, 1)'), /Foreign key "2"/);
		assert.throws(() => alasql('INSERT INTO c (r2, s2) VALUES (1, 3)'), /Foreign key "3"/);
		assert.strictEqual(alasql('INSERT INTO c (r2, s2) VALUES (1, 1)'), 1);
	});

	it('G) The foreign keys that refer to the column, also from another database and its own table', function () {
		alasql('CREATE TABLE p (id INT PRIMARY KEY, up INT, FOREIGN KEY (up) REFERENCES p (id))');
		alasql('INSERT INTO p (id) VALUES (1)');
		alasql(`CREATE DATABASE test${testId}b`);
		try {
			// a table of the same name in the other database, which c does not refer to
			alasql(`CREATE TABLE test${testId}b.p (id INT PRIMARY KEY)`);
			alasql(`CREATE TABLE test${testId}b.c (r INT REFERENCES test${testId}.p (id))`);
			alasql(`ALTER TABLE test${testId}b.p RENAME COLUMN id TO other`);
			alasql(`INSERT INTO test${testId}b.c VALUES (1)`);

			alasql('ALTER TABLE p RENAME COLUMN id TO z');
			alasql('INSERT INTO p (z, up) VALUES (2, 1)');
			assert.throws(() => alasql('INSERT INTO p (z, up) VALUES (3, 9)'), /Foreign key "9"/);
			assert.strictEqual(alasql(`INSERT INTO test${testId}b.c VALUES (2)`), 1);
			assert.throws(() => alasql(`INSERT INTO test${testId}b.c VALUES (9)`), /Foreign key "9"/);
			assert.deepStrictEqual(alasql.databases[`test${testId}b`].tables.c.xcolumns.r.foreignkey, {
				tableid: 'p',
				columnid: 'z',
			});
		} finally {
			alasql(`DROP DATABASE test${testId}b`);
		}
	});

	it('H) Two columns that swap their names', function () {
		alasql('CREATE TABLE t (a INT PRIMARY KEY, b INT CHECK (b > 10))');
		alasql('INSERT INTO t VALUES (1, 11)');
		alasql('ALTER TABLE t RENAME COLUMN a TO tmp');
		alasql('ALTER TABLE t RENAME COLUMN b TO a');
		alasql('ALTER TABLE t RENAME COLUMN tmp TO b');

		assert.throws(() => alasql('INSERT INTO t (a, b) VALUES (12, 1)'), /primary key index/);
		assert.throws(() => alasql('INSERT INTO t (a, b) VALUES (2, 2)'), /CHECK constraint/);
		assert.strictEqual(alasql('INSERT INTO t (a, b) VALUES (11, 2)'), 1);
	});

	it('I) The same CREATE TABLE text runs again with the names it has', function () {
		const create =
			'CREATE TABLE t (a INT PRIMARY KEY, b INT DEFAULT 2, CHECK (a > 0), UNIQUE (a, b), UNIQUE (b * a))';
		alasql(create);
		alasql('ALTER TABLE t RENAME COLUMN a TO z');
		alasql('ALTER TABLE t RENAME COLUMN b TO y');
		alasql('DROP TABLE t');
		alasql(create);

		assert.strictEqual(alasql('INSERT INTO t (a) VALUES (1)'), 1);
		assert.throws(() => alasql('INSERT INTO t (a, b) VALUES (1, 5)'), /primary key index/);
		assert.throws(() => alasql('INSERT INTO t (a, b) VALUES (2, 1)'), /unique index/);
		assert.throws(() => alasql('INSERT INTO t (a, b) VALUES (-1, 5)'), /CHECK constraint/);
		assert.deepStrictEqual(alasql('SELECT * FROM t'), [{a: 1, b: 2}]);
	});

	it('J) A table after ROLLBACK keeps its identity counter under the new name', function () {
		alasql('CREATE TABLE t (id INT IDENTITY(1,1), k INT)');
		alasql('INSERT INTO t (k) VALUES (1)');
		alasql('BEGIN TRANSACTION');
		alasql('ROLLBACK TRANSACTION');
		alasql('ALTER TABLE t RENAME COLUMN id TO z');
		assert.deepStrictEqual(alasql.tables.t.identities, {z: {value: 2, step: 1}});
	});
});
