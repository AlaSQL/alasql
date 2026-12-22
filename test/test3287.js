if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3287';

describe(`Test ${testId} - nested UPDATEs keep their own key addresses`, function () {
	beforeEach(function () {
		alasql('CREATE DATABASE test3287');
		alasql('USE test3287');
		alasql('CREATE TABLE t (id INT PRIMARY KEY, u INT UNIQUE, v INT UNIQUE)');
		alasql('INSERT INTO t VALUES (1, 10, 100), (2, 20, 200), (3, 30, 300)');
	});

	afterEach(function () {
		delete alasql.fn.NEST3287;
		delete alasql.fn.KEY3287;
		alasql('USE alasql');
		alasql('DROP DATABASE test3287');
	});

	function onUpdate(inner, table = 't') {
		let called = false;
		alasql.fn.NEST3287 = function () {
			if (called) return;
			called = true;
			inner();
		};
		alasql(`CREATE TRIGGER tr BEFORE UPDATE ON ${table} CALL NEST3287()`);
		return () => called;
	}

	function update(inner) {
		const called = onUpdate(inner);
		assert.strictEqual(alasql('UPDATE t SET id = 4, u = 40 WHERE id = 1'), 1);
		assert.strictEqual(called(), true);
	}

	it('releases the old primary and unique keys of both updated rows', function () {
		update(() => {
			assert.strictEqual(alasql('UPDATE t SET id = 5, u = 50 WHERE id = 2'), 1);
		});
		assert.strictEqual(alasql('INSERT INTO t VALUES (1, 10, 600), (2, 20, 700)'), 2);
		assert.deepStrictEqual(alasql('SELECT * FROM t ORDER BY id'), [
			{id: 1, u: 10, v: 600},
			{id: 2, u: 20, v: 700},
			{id: 3, u: 30, v: 300},
			{id: 4, u: 40, v: 100},
			{id: 5, u: 50, v: 200},
		]);
	});

	for (const conflict of ['id = 3', 'u = 30', 'v = 300']) {
		it(`keeps the outer keys when the trigger catches a conflict on ${conflict}`, function () {
			update(() => {
				assert.throws(
					() => alasql(`UPDATE t SET ${conflict} WHERE id = 2`),
					/Record already exists/
				);
			});
			assert.strictEqual(alasql('INSERT INTO t VALUES (1, 10, 600)'), 1);
			assert.deepStrictEqual(alasql('SELECT * FROM t ORDER BY id'), [
				{id: 1, u: 10, v: 600},
				{id: 2, u: 20, v: 200},
				{id: 3, u: 30, v: 300},
				{id: 4, u: 40, v: 100},
			]);
		});
	}

	it('does not reclaim a key that the inner UPDATE gave to another row', function () {
		onUpdate(() => {
			alasql('UPDATE t SET id = id - 1');
		});
		assert.throws(() => alasql('UPDATE t SET v = 101 WHERE id = 1'), /Record already exists/);
		assert.deepStrictEqual(alasql('SELECT id, v FROM t ORDER BY id'), [
			{id: 0, v: 100},
			{id: 1, v: 200},
			{id: 2, v: 300},
		]);
	});

	it('releases the current keys when the trigger moved the outer row', function () {
		update(() => {
			alasql('UPDATE t SET id = 5, u = 50 WHERE id = 1');
			// DELETE can replace the data array without moving this row.
			alasql('DELETE FROM t WHERE id = 99');
		});
		assert.strictEqual(alasql('INSERT INTO t VALUES (5, 50, 500)'), 1);
		assert.throws(() => alasql('INSERT INTO t VALUES (4, 60, 600)'), /already exists/);
	});

	for (const remove of ['DELETE FROM t WHERE id = 1', 'DELETE FROM t']) {
		it(`does not overwrite an unrelated row after ${remove}`, function () {
			onUpdate(() => {
				alasql(remove);
				if (remove === 'DELETE FROM t') {
					alasql('INSERT INTO t VALUES (2, 25, 250), (3, 30, 300)');
				}
				alasql('INSERT INTO t VALUES (4, 40, 400)');
			});
			assert.throws(
				() => alasql('UPDATE t SET id = 3, u = 35, v = 350 WHERE id = 2'),
				/Row moved or removed/
			);
			assert.deepStrictEqual(alasql('SELECT * FROM t WHERE id = 3'), [{id: 3, u: 30, v: 300}]);
		});
	}

	it('releases a unique key added by the trigger before a failed UPDATE', function () {
		alasql('CREATE TABLE added (id INT PRIMARY KEY, u INT)');
		alasql('INSERT INTO added VALUES (1, 10), (2, 20)');
		onUpdate(() => {
			alasql('CREATE UNIQUE INDEX added_u ON added(u)');
			assert.throws(() => alasql('UPDATE added SET u = 20 WHERE id = 1'), /Record already exists/);
		}, 'added');
		assert.strictEqual(alasql('UPDATE added SET u = 40 WHERE id = 1'), 1);
		assert.strictEqual(alasql('INSERT INTO added VALUES (3, 10)'), 1);
		assert.throws(() => alasql('INSERT INTO added VALUES (4, 40)'), /already exists/);
	});

	it('recognizes the same row when DELETE replaced the data array before a nested UPDATE', function () {
		update(() => {
			alasql('DELETE FROM t WHERE id = 99');
			alasql('UPDATE t SET v = 101 WHERE id = 1');
		});
		assert.strictEqual(alasql('INSERT INTO t VALUES (1, 10, 101)'), 1);
		assert.throws(() => alasql('INSERT INTO t VALUES (4, 60, 600)'), /already exists/);
	});

	it('checks a unique index added while computing a new key', function () {
		alasql.fn.KEY3287 = function (v) {
			if (v === 41) alasql('CREATE UNIQUE INDEX expr_u ON expr(u)');
			return v;
		};
		alasql('CREATE TABLE expr (id INT PRIMARY KEY, u INT, v INT, UNIQUE(KEY3287(v)))');
		alasql('INSERT INTO expr VALUES (1, 10, 40), (2, 20, 50)');
		assert.throws(
			() => alasql('UPDATE expr SET u = 20, v = 41 WHERE id = 1'),
			/Record already exists/
		);
		assert.strictEqual(alasql('SELECT VALUE u FROM expr WHERE id = 1'), 10);
	});

	it('releases the value indexed after an expression replaces its row', function () {
		let active = false;
		alasql.fn.KEY3287 = function (u) {
			if (active) {
				active = false;
				alasql('UPDATE expr SET id = 4, v = 600 WHERE id = 1');
				alasql('CREATE UNIQUE INDEX expr_v ON expr(v)');
			}
			return u;
		};
		alasql('CREATE TABLE expr (id INT PRIMARY KEY, u INT, v INT, UNIQUE(KEY3287(u)))');
		alasql('INSERT INTO expr VALUES (1, 10, 100), (2, 20, 200)');
		active = true;
		assert.strictEqual(alasql('UPDATE expr SET id = 4, v = 400 WHERE id = 1'), 1);
		assert.strictEqual(alasql('INSERT INTO expr VALUES (5, 50, 600)'), 1);
		assert.throws(() => alasql('INSERT INTO expr VALUES (6, 60, 400)'), /already exists/);
	});

	it('allows a key expression to move its own row to the same address', function () {
		let active = false;
		let calls = 0;
		alasql.fn.KEY3287 = function (u) {
			if (active && ++calls === 2) alasql('UPDATE expr SET id = 5 WHERE id = 1');
			return u;
		};
		alasql('CREATE TABLE expr (id INT PRIMARY KEY, u INT, UNIQUE(KEY3287(u)))');
		alasql('INSERT INTO expr VALUES (1, 1), (2, 2)');
		active = true;
		assert.strictEqual(alasql('UPDATE expr SET id = 5 WHERE id = 1'), 1);
		assert.strictEqual(alasql('INSERT INTO expr VALUES (1, 3)'), 1);
		assert.throws(() => alasql('INSERT INTO expr VALUES (5, 4)'), /already exists/);
	});

	// The second call works out the new address. It can change the outer row or
	// take an address that the outer UPDATE already checked.
	for (const inner of ['UPDATE expr SET u = u - 1', 'UPDATE expr SET id = 5 WHERE id = 2']) {
		it(`rechecks keys when a key expression runs ${inner}`, function () {
			let active = false;
			let calls = 0;
			alasql.fn.KEY3287 = function (u) {
				if (active && ++calls === 2) alasql(inner);
				return u;
			};
			alasql('CREATE TABLE expr (id INT PRIMARY KEY, u INT, UNIQUE(KEY3287(u)))');
			alasql('INSERT INTO expr VALUES (1, 1), (2, 2)');
			active = true;
			assert.throws(() => alasql('UPDATE expr SET id = 5 WHERE id = 1'), /Record already exists/);
			assert.strictEqual(alasql('SELECT VALUE COUNT(*) FROM expr WHERE id = 1'), 1);
		});
	}
});
