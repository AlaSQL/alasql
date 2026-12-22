if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 3282 - UPDATE of a key at the same index address', function () {
	for (const key of ['PRIMARY KEY', 'UNIQUE']) {
		describe(key, function () {
			let db;
			beforeEach(function () {
				db = new alasql.Database();
				db.exec('CREATE TABLE t (id INT ' + key + ', v INT)');
				db.exec('INSERT INTO t VALUES (1, 0), (2, 0)');
			});

			it('can change a number to its text and back', function () {
				assert.strictEqual(db.exec("UPDATE t SET id = '1' WHERE id = 1"), 1);
				assert.deepStrictEqual(db.exec('SELECT id FROM t'), [{id: '1'}, {id: 2}]);
				assert.strictEqual(db.exec("UPDATE t SET id = 1 WHERE id = '1'"), 1);
				assert.deepStrictEqual(db.exec('SELECT id FROM t'), [{id: 1}, {id: 2}]);
			});

			it('rejects the text of a key held by another row without changing either row', function () {
				assert.throws(() => db.exec("UPDATE t SET id = '2' WHERE id = 1"), {
					message: 'Record already exists',
				});
				assert.deepStrictEqual(db.exec('SELECT id FROM t'), [{id: 1}, {id: 2}]);
			});

			it('rejects a key held by a row updated inside a trigger', function () {
				let called = false;
				alasql.fn.NEST3282 = function () {
					if (called) return;
					called = true;
					db.exec('UPDATE t SET v = 7 WHERE id = 2');
				};
				try {
					db.exec('CREATE TRIGGER tr BEFORE UPDATE ON t CALL NEST3282()');
					assert.throws(() => db.exec("UPDATE t SET id = '2' WHERE id = 1"), {
						message: 'Record already exists',
					});
					assert.deepStrictEqual(db.exec('SELECT * FROM t'), [
						{id: 1, v: 0},
						{id: 2, v: 7},
					]);
				} finally {
					delete alasql.fn.NEST3282;
				}
			});

			it('keeps the address occupied until the row moves away', function () {
				db.exec("UPDATE t SET id = '1' WHERE id = 1");
				assert.throws(() => db.exec('INSERT INTO t VALUES (1, 3)'), /already exists/);
				assert.strictEqual(db.exec("UPDATE t SET id = 3 WHERE id = '1'"), 1);
				assert.strictEqual(db.exec('INSERT INTO t VALUES (1, 3)'), 1);
				assert.deepStrictEqual(db.exec('SELECT id FROM t ORDER BY id'), [
					{id: 1},
					{id: 2},
					{id: 3},
				]);
			});
		});
	}
});
