if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
	var DOMStorage = require('dom-storage');
}

describe('Test 2716 - rules of memory tables', function () {
	const primary = 'Cannot insert record, because it already exists in primary key index';
	const unique = 'Cannot insert record, because it already exists in unique index';
	const conflict = 'Record already exists';

	for (const [columns, duplicate, message] of [
		['a INT PRIMARY KEY, b INT', [1, 3], primary],
		['a INT, b INT, PRIMARY KEY (a, b)', [1, 1], primary],
		['a INT UNIQUE, b INT', [1, 3], unique],
		['a NUMBER, b INT, UNIQUE (ROUND(a))', [1.4, 3], unique],
	]) {
		it('checks INSERT and UPDATE against ' + columns, function () {
			const db = new alasql.Database();
			db.exec('CREATE TABLE t (' + columns + ')');
			db.exec('INSERT INTO t VALUES (1, 1), (2, 2)');
			assert.throws(() => db.exec('INSERT INTO t VALUES (?, ?)', duplicate), {message});
			assert.throws(() => db.exec('UPDATE t SET a = ?, b = ? WHERE a = 2', duplicate), {
				message: conflict,
			});
			assert.deepStrictEqual(db.exec('SELECT * FROM t ORDER BY a'), [
				{a: 1, b: 1},
				{a: 2, b: 2},
			]);
			assert.strictEqual(db.exec('UPDATE t SET a = 3 WHERE a = 2'), 1);
			assert.strictEqual(db.exec('INSERT INTO t VALUES (2, 2)'), 1);
			assert.throws(() => db.exec('INSERT INTO t VALUES (3, 2)'), {message});
		});
	}

	it('checks CHECK before NOT NULL and keys for INSERT and UPDATE', function () {
		const db = new alasql.Database();
		db.exec(
			'CREATE TABLE t (a INT PRIMARY KEY, b INT NOT NULL, CONSTRAINT positive CHECK (a > 0))'
		);
		db.exec('INSERT INTO t VALUES (1, 1), (2, 2)');
		for (const [a, message] of [
			[-1, 'Violation of CHECK constraint positive'],
			[1, 'Wrong NULL value in NOT NULL column b'],
		]) {
			assert.throws(() => db.exec('INSERT INTO t (a) VALUES (?)', [a]), {message});
			assert.throws(() => db.exec('UPDATE t SET a = ?, b = ? WHERE a = 2', [a, undefined]), {
				message,
			});
		}
		assert.deepStrictEqual(db.exec('SELECT * FROM t ORDER BY a'), [
			{a: 1, b: 1},
			{a: 2, b: 2},
		]);
	});

	it('ignores or replaces the conflicting row and updates both keys', function () {
		const db = new alasql.Database();
		db.exec('CREATE TABLE t (a INT PRIMARY KEY, b INT UNIQUE)');
		db.exec('INSERT INTO t VALUES (1, 1), (2, 2)');
		assert.strictEqual(db.exec('INSERT IGNORE INTO t VALUES (1, 3), (3, 2)'), 0);
		assert.deepStrictEqual(db.exec('SELECT * FROM t ORDER BY a'), [
			{a: 1, b: 1},
			{a: 2, b: 2},
		]);
		assert.strictEqual(db.exec('INSERT OR REPLACE INTO t VALUES (1, 3), (3, 2)'), 2);
		assert.deepStrictEqual(db.exec('SELECT * FROM t ORDER BY a'), [
			{a: 1, b: 3},
			{a: 3, b: 2},
		]);
		assert.strictEqual(db.exec('INSERT INTO t VALUES (2, 1)'), 1);
		assert.strictEqual(db.exec('DELETE FROM t'), 3);
		assert.strictEqual(db.exec('INSERT INTO t VALUES (1, 3), (3, 2)'), 2);
	});

	for (const change of ['replace', 'push']) {
		function changedTable() {
			const db = new alasql.Database();
			db.exec('CREATE TABLE t (a INT PRIMARY KEY, b INT UNIQUE)');
			db.exec('INSERT INTO t VALUES (1, 1)');
			const table = db.tables.t;
			if (change === 'replace') {
				db.exec('INSERT INTO t VALUES (3, 3)');
				table.data = [
					{a: 1, b: 1},
					{a: 2, b: 2},
				];
			} else {
				table.data.push({a: 2, b: 2});
			}
			return db;
		}

		it(change + ' - INSERT sees both keys of the new row', function () {
			const db = changedTable();
			assert.throws(() => db.exec('INSERT INTO t VALUES (2, 3)'), {message: primary});
			assert.throws(() => db.exec('INSERT INTO t VALUES (3, 2)'), {message: unique});
		});

		it(change + ' - UPDATE of an indexed row cannot take the new keys', function () {
			const db = changedTable();
			assert.throws(() => db.exec('UPDATE t SET a = 2 WHERE a = 1'), {message: conflict});
			assert.throws(() => db.exec('UPDATE t SET b = 2 WHERE a = 1'), {message: conflict});
		});

		it(change + ' - DELETE releases the new keys', function () {
			const db = changedTable();
			assert.strictEqual(db.exec('DELETE FROM t WHERE a = 2'), 1);
			assert.strictEqual(db.exec('INSERT INTO t VALUES (2, 2)'), 1);
		});
	}

	for (const clear of ['DELETE FROM t', 'deleteall']) {
		it(clear + ' followed by SELECT INTO with the original row count', function () {
			const db = new alasql.Database();
			db.exec('CREATE TABLE t (a INT PRIMARY KEY)');
			db.exec('INSERT INTO t VALUES (1)');
			if (clear === 'deleteall') db.tables.t.deleteall();
			else db.exec(clear);
			db.exec('SELECT * INTO t FROM ?', [[{a: 2}]]);
			assert.strictEqual(db.exec('DELETE FROM t WHERE a = 2'), 1);
		});
	}

	it('reindexes the original array when it is assigned back after DELETE', function () {
		const db = new alasql.Database();
		db.exec('CREATE TABLE t (a INT PRIMARY KEY, b INT UNIQUE)');
		db.exec('INSERT INTO t VALUES (1, 1), (2, 2)');
		const rows = db.tables.t.data;
		db.exec('DELETE FROM t WHERE a = 1');
		db.tables.t.data = rows;
		assert.throws(() => db.exec('INSERT INTO t VALUES (1, 3)'), {message: primary});
		assert.throws(() => db.exec('INSERT INTO t VALUES (3, 1)'), {message: unique});
	});

	it('deletes a row added by SELECT INTO (#1005)', function () {
		const db = new alasql.Database();
		db.exec('CREATE TABLE t (a INT PRIMARY KEY)');
		db.exec('SELECT * INTO t FROM ?', [[{a: 1}, {a: 2}]]);
		assert.strictEqual(db.exec('DELETE FROM t WHERE a = 1'), 1);
		assert.deepStrictEqual(db.exec('SELECT * FROM t'), [{a: 2}]);
	});
});

describe('Test 2716 - storage engines keep duplicate keys and rows that fail CHECK', function () {
	let autocommit;
	before(function () {
		autocommit = alasql.options.autocommit;
		alasql.options.autocommit = true;
	});
	after(function () {
		alasql.options.autocommit = autocommit;
	});

	function checkRows() {
		alasql('CREATE TABLE t (a INT PRIMARY KEY, b INT CHECK (b > 0))');
		alasql('INSERT INTO t VALUES (1, 1), (1, 2), (2, -1)');
		assert.deepStrictEqual(alasql('SELECT * FROM t ORDER BY a, b'), [
			{a: 1, b: 1},
			{a: 1, b: 2},
			{a: 2, b: -1},
		]);
	}

	it('LOCALSTORAGE', function () {
		const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
		if (typeof exports === 'object') {
			Object.defineProperty(globalThis, 'localStorage', {
				value: new DOMStorage(null, {strict: false}),
				configurable: true,
			});
		}
		try {
			alasql('CREATE LOCALSTORAGE DATABASE test2716ls');
			alasql('ATTACH LOCALSTORAGE DATABASE test2716ls');
			alasql('USE test2716ls');
			checkRows();
		} finally {
			alasql('USE alasql');
			alasql('DETACH DATABASE test2716ls');
			alasql('DROP LOCALSTORAGE DATABASE test2716ls');
			if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
			else delete globalThis.localStorage;
		}
	});

	(alasql.utils.isNode ? it : it.skip)('FILESTORAGE', async function () {
		const filename = 'test2716.db';
		await alasql.promise('CREATE FILESTORAGE DATABASE test2716fs("' + filename + '")');
		await alasql.promise('ATTACH FILESTORAGE DATABASE test2716fs("' + filename + '")');
		try {
			alasql('USE test2716fs');
			checkRows();
		} finally {
			alasql('USE alasql');
			alasql('DETACH DATABASE test2716fs');
			await alasql.promise('DROP FILESTORAGE DATABASE test2716fs');
		}
	});
});
describe('Test 2716 - choosing the row to update', function () {
	it('OR REPLACE sends the last conflicting row to BEFORE UPDATE', function () {
		const db = new alasql.Database();
		db.exec('CREATE TABLE t (a INT PRIMARY KEY, b INT UNIQUE)');
		db.exec('INSERT INTO t VALUES (1, 1), (2, 2)');
		const seen = [];
		alasql.fn.capture2716 = function (oldRow) {
			seen.push(oldRow);
		};
		try {
			db.exec('CREATE TRIGGER tr2716 BEFORE UPDATE ON t CALL capture2716()');
			assert.throws(() => db.exec('INSERT OR REPLACE INTO t VALUES (1, 2)'), {
				message: 'Record already exists',
			});
			assert.deepStrictEqual(seen, [{a: 2, b: 2}]);
			assert.deepStrictEqual(db.exec('SELECT * FROM t ORDER BY a'), [
				{a: 1, b: 1},
				{a: 2, b: 2},
			]);
		} finally {
			delete alasql.fn.capture2716;
		}
	});

	it('distinguishes numeric and string keys at the same index address', function () {
		const db = new alasql.Database();
		db.exec('CREATE TABLE t (a INT PRIMARY KEY, b INT UNIQUE)');
		db.exec('INSERT INTO t VALUES (1, 1)');
		for (const column of ['a', 'b']) {
			assert.throws(() => db.exec('UPDATE t SET ' + column + " = '1'"), {
				message: 'Record already exists',
			});
		}
		assert.deepStrictEqual(db.exec('SELECT * FROM t'), [{a: 1, b: 1}]);
	});

	it('allows an unchanged key when externally loaded rows share it', function () {
		const db = new alasql.Database();
		db.exec('CREATE TABLE t (a INT PRIMARY KEY, b INT UNIQUE, c INT)');
		db.tables.t.data = [
			{a: 1, b: 2, c: 3},
			{a: 1, b: 2, c: 4},
		];
		assert.strictEqual(db.exec('UPDATE t SET c = 5 WHERE c = 3'), 1);
		assert.deepStrictEqual(db.exec('SELECT * FROM t ORDER BY c'), [
			{a: 1, b: 2, c: 4},
			{a: 1, b: 2, c: 5},
		]);
	});
});
