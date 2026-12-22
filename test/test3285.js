if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 3285 - memory table keys after appending rows', function () {
	for (const key of ['PRIMARY KEY', 'UNIQUE']) {
		for (const source of ['SELECT INTO', 'push']) {
			describe(key + ' after ' + source, function () {
				let db;
				beforeEach(function () {
					db = new alasql.Database();
					db.exec('CREATE TABLE t (id INT ' + key + ')');
					db.exec('INSERT INTO t VALUES (1)');
					if (source === 'push') db.tables.t.data.push({id: 2});
					else db.exec('SELECT * INTO t FROM ?', [[{id: 2}]]);
				});

				it('rejects a duplicate INSERT', function () {
					const index = key === 'PRIMARY KEY' ? 'primary key' : 'unique';
					assert.throws(() => db.exec('INSERT INTO t VALUES (2)'), {
						message: 'Cannot insert record, because it already exists in ' + index + ' index',
					});
				});

				it('rejects an UPDATE to the appended key', function () {
					assert.throws(() => db.exec('UPDATE t SET id = 2 WHERE id = 1'), {
						message: 'Record already exists',
					});
				});

				it('releases the appended key on DELETE', function () {
					assert.strictEqual(db.exec('DELETE FROM t WHERE id = 2'), 1);
					assert.strictEqual(db.exec('INSERT INTO t VALUES (2)'), 1);
				});
			});
		}
	}

	it('checks a restored array after a filtered DELETE', function () {
		const db = new alasql.Database();
		db.exec('CREATE TABLE t (id INT PRIMARY KEY)');
		db.exec('INSERT INTO t VALUES (1), (2)');
		const rows = db.tables.t.data;
		db.exec('DELETE FROM t WHERE id = 1');
		db.tables.t.data = rows;
		assert.throws(() => db.exec('INSERT INTO t VALUES (1)'), /primary key index/);
	});

	it('sees a pushed key even when a DELETE matched no rows', function () {
		const db = new alasql.Database();
		db.exec('CREATE TABLE t (id INT UNIQUE)');
		db.tables.t.data.push({id: 1});
		db.exec('DELETE FROM t WHERE id = 2');
		assert.throws(() => db.exec('INSERT INTO t VALUES (1)'), /unique index/);
	});
});
