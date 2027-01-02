if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3383'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - a foreign key follows the table it refers to on RENAME TO`, function () {
	const other = `test${testId}other`;

	beforeEach(function () {
		alasql(`CREATE DATABASE test${testId}; USE test${testId}`);
		alasql('CREATE TABLE p (id INT PRIMARY KEY); INSERT INTO p VALUES (1)');
	});

	afterEach(function () {
		alasql(`DROP DATABASE test${testId}`);
	});

	// Runs each statement and gives its result or its error
	function run(...statements) {
		return statements.map(function (sql) {
			try {
				return alasql(sql);
			} catch (err) {
				return err.message;
			}
		});
	}
	const missing = (value, table) => `Foreign key "${value}" not found in table "${table}"`;

	for (const rename of ['ALTER TABLE p RENAME TO p2', 'RENAME TABLE p TO p2']) {
		it(`A) ${rename}: INSERT and UPDATE check the renamed table`, function () {
			const res = run(
				'CREATE TABLE c (pid INT REFERENCES p(id))',
				rename,
				'INSERT INTO c VALUES (1)',
				'INSERT INTO c VALUES (5)',
				'UPDATE c SET pid = 6',
				'SELECT * FROM c'
			);
			assert.deepStrictEqual(res, [1, 1, 1, missing(5, 'p2'), missing(6, 'p2'), [{pid: 1}]]);
		});
	}

	it('B) REFERENCES without a column, and the other foreign keys of the table', function () {
		const res = run(
			'CREATE TABLE q (id INT PRIMARY KEY)',
			'INSERT INTO q VALUES (2)',
			'CREATE TABLE c (a INT REFERENCES p, b INT REFERENCES q)',
			'ALTER TABLE p RENAME TO p2',
			'INSERT INTO c VALUES (1, 2)',
			'INSERT INTO c VALUES (2, 2)',
			'INSERT INTO c VALUES (1, 1)'
		);
		assert.deepStrictEqual(res, [1, 1, 1, 1, 1, missing(2, 'p2'), missing(1, 'q')]);
	});

	it('C) A composite FOREIGN KEY of the table', function () {
		const res = run(
			'CREATE TABLE pp (a INT, b INT, PRIMARY KEY (a, b))',
			'INSERT INTO pp VALUES (1, 2)',
			'CREATE TABLE c (x INT, y INT, CONSTRAINT k FOREIGN KEY (x, y) REFERENCES pp (a, b))',
			'ALTER TABLE pp RENAME TO pp2',
			'INSERT INTO c VALUES (1, 2)',
			'INSERT INTO c VALUES (1, 3)'
		);
		assert.deepStrictEqual(res, [1, 1, 1, 1, 1, missing('1, 3', 'pp2')]);
	});

	it('D) A table that refers to itself', function () {
		const res = run(
			'CREATE TABLE t (id INT PRIMARY KEY, up INT REFERENCES t(id))',
			'INSERT INTO t VALUES (1, NULL)',
			'ALTER TABLE t RENAME TO t2',
			'INSERT INTO t2 VALUES (2, 1)',
			'INSERT INTO t2 VALUES (3, 9)'
		);
		assert.deepStrictEqual(res, [1, 1, 1, 1, missing(9, 't2')]);
	});

	it('E) Two renames, and back to the first name', function () {
		const res = run(
			'CREATE TABLE c (pid INT REFERENCES p(id))',
			'ALTER TABLE p RENAME TO p2',
			'ALTER TABLE p2 RENAME TO p3',
			'INSERT INTO c VALUES (1)',
			'INSERT INTO c VALUES (5)',
			'ALTER TABLE p3 RENAME TO p',
			'INSERT INTO c VALUES (1)',
			'INSERT INTO c VALUES (5)'
		);
		assert.deepStrictEqual(res, [1, 1, 1, 1, missing(5, 'p3'), 1, 1, missing(5, 'p')]);
	});

	it('F) A new table with the old name is not the referenced table, as in SQLite', function () {
		const res = run(
			'CREATE TABLE c (pid INT REFERENCES p(id))',
			'ALTER TABLE p RENAME TO p2',
			'CREATE TABLE p (id INT PRIMARY KEY)',
			'INSERT INTO p VALUES (8)',
			'INSERT INTO c VALUES (1)',
			'INSERT INTO c VALUES (8)',
			// A foreign key made now is to the new table
			'CREATE TABLE d (pid INT REFERENCES p(id))',
			'INSERT INTO d VALUES (8)',
			'INSERT INTO d VALUES (1)'
		);
		assert.deepStrictEqual(res, [1, 1, 1, 1, 1, missing(8, 'p2'), 1, 1, missing(1, 'p')]);
	});

	it('G) A table of another database, and one of the same name in this database', function () {
		alasql(`CREATE DATABASE ${other}`);
		try {
			const res = run(
				`CREATE TABLE ${other}.p (id INT PRIMARY KEY)`,
				`INSERT INTO ${other}.p VALUES (7)`,
				`CREATE TABLE c (pid INT REFERENCES ${other}.p(id))`,
				'CREATE TABLE d (pid INT REFERENCES p(id))',
				`ALTER TABLE ${other}.p RENAME TO p2`,
				'INSERT INTO c VALUES (7)',
				'INSERT INTO c VALUES (1)',
				'INSERT INTO d VALUES (1)',
				'INSERT INTO d VALUES (7)'
			);
			assert.deepStrictEqual(res, [1, 1, 1, 1, 1, 1, missing(1, 'p2'), 1, missing(7, 'p')]);
		} finally {
			alasql(`DROP DATABASE ${other}`);
		}
	});

	it('H) A table named through dbo, which is the database in use', function () {
		const res = run(
			'CREATE TABLE c (pid INT REFERENCES dbo.p(id))',
			'CREATE TABLE d (pid INT REFERENCES p(id))',
			'ALTER TABLE p RENAME TO p2',
			'INSERT INTO c VALUES (1)',
			'ALTER TABLE dbo.p2 RENAME TO p3',
			'INSERT INTO d VALUES (1)',
			'INSERT INTO d VALUES (5)'
		);
		assert.deepStrictEqual(res, [1, 1, 1, 1, 1, 1, missing(5, 'p3')]);
	});

	it('I) A rename that fails and a rename of the table with the foreign key change nothing', function () {
		const res = run(
			'CREATE TABLE q (id INT PRIMARY KEY)',
			'CREATE TABLE c (pid INT REFERENCES p(id))',
			'ALTER TABLE p RENAME TO q',
			'ALTER TABLE c RENAME TO c2',
			'INSERT INTO c2 VALUES (1)',
			'INSERT INTO c2 VALUES (5)'
		);
		const exists =
			'Can not rename a table "p" to "q" because the table with this name already exists';
		assert.deepStrictEqual(res, [1, 1, exists, 1, 1, missing(5, 'p')]);
	});

	it('J) A table without a definition and a detached database are passed over', function () {
		const {tables} = alasql.databases['test' + testId];
		tables.hand = {data: [{id: 1}]};
		tables.gone = undefined;
		// What DROP DATABASE leaves of a FILESTORAGE database that was detached
		alasql.databases[other] = {isDetached: true};
		try {
			const res = run(
				'CREATE TABLE c (pid INT REFERENCES p(id))',
				'ALTER TABLE p RENAME TO p2',
				'INSERT INTO c VALUES (1)',
				'ALTER TABLE hand RENAME TO hand2',
				'SELECT * FROM hand2'
			);
			assert.deepStrictEqual(res, [1, 1, 1, 1, [{id: 1}]]);
		} finally {
			delete alasql.databases[other];
		}
	});

	it('K) The definition of the table names the renamed table', function () {
		run('CREATE TABLE c (pid INT REFERENCES p(id))', 'ALTER TABLE p RENAME TO p2');
		const {c} = alasql.databases['test' + testId].tables;
		assert.deepStrictEqual(c.schema.foreignKeys[0].table, {
			databaseid: 'test' + testId,
			tableid: 'p2',
		});
		assert.deepStrictEqual(c.xcolumns.pid.foreignkey, {tableid: 'p2', columnid: 'id'});
	});
});
