if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
	var fs = require('fs');
	var DOMStorage = require('dom-storage');
	global.localStorage = new DOMStorage(__dirname + '/restest2716.json', {strict: false, ws: ''});
}

let testId = '2716'; // Use the ID of the issue being fixed by this PR

// Each step is a statement, or a function that gets alasql.tables, beside what it gives
function check(steps) {
	steps.forEach(function ([step, expected]) {
		let got;
		try {
			got = typeof step === 'function' ? step(alasql.tables) : alasql(step);
		} catch (e) {
			got = 'ERR ' + e.message;
		}
		assert.deepStrictEqual(got, expected, String(step));
	});
}

/*
	The tests pin the key and check rules, including I (#3281), K (#3282), N (#3283),
	O to S (#3285) and V to Y (#3287).
*/
describe(`Test ${testId} - key and check rules of a memory table`, function () {
	const keyCalls = [];

	// A BEFORE UPDATE trigger that runs nested.sql once, and keeps its error
	const nested = {sql: '', depth: 0, errors: []};

	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
		alasql.fn.NEST2716 = function () {
			if (nested.depth++ === 0) {
				try {
					alasql(nested.sql);
				} catch (e) {
					nested.errors.push(e.message);
				}
			}
			nested.depth--;
		};
	});

	after(function () {
		alasql('drop database test' + testId);
		delete alasql.fn.KEY2716;
		delete alasql.fn.NEST2716;
	});

	it('A) PRIMARY KEY for INSERT, UPDATE and DELETE', function () {
		check([
			['CREATE TABLE pk1 (id INT PRIMARY KEY, v INT)', 1],
			['INSERT INTO pk1 VALUES (1, 10), (2, 20)', 2],
			[
				'INSERT INTO pk1 VALUES (1, 30)',
				'ERR Cannot insert record, because it already exists in primary key index',
			],
			['UPDATE pk1 SET id = 2 WHERE id = 1', 'ERR Record already exists'],
			['UPDATE pk1 SET id = 1, v = 11 WHERE id = 1', 1],
			['UPDATE pk1 SET id = 3 WHERE id = 1', 1],
			['INSERT INTO pk1 VALUES (1, 30)', 1],
			['DELETE FROM pk1 WHERE id = 2', 1],
			['INSERT INTO pk1 VALUES (2, 40)', 1],
			[
				'SELECT * FROM pk1 ORDER BY id',
				[
					{id: 1, v: 30},
					{id: 2, v: 40},
					{id: 3, v: 11},
				],
			],
		]);
	});

	it('B) Composite PRIMARY KEY for INSERT, UPDATE and DELETE', function () {
		check([
			['CREATE TABLE pk2 (a INT, b INT, v INT, PRIMARY KEY (a, b))', 1],
			['INSERT INTO pk2 VALUES (1, 1, 10), (1, 2, 20), (2, 1, 30)', 3],
			[
				'INSERT INTO pk2 VALUES (1, 2, 40)',
				'ERR Cannot insert record, because it already exists in primary key index',
			],
			['UPDATE pk2 SET b = 2 WHERE a = 1 AND b = 1', 'ERR Record already exists'],
			['UPDATE pk2 SET a = 2 WHERE a = 1 AND b = 2', 1],
			['UPDATE pk2 SET a = 1 WHERE a = 2 AND b = 1', 'ERR Record already exists'],
			['DELETE FROM pk2 WHERE a = 2', 2],
			['INSERT INTO pk2 VALUES (2, 2, 50)', 1],
			[
				'SELECT * FROM pk2 ORDER BY a, b',
				[
					{a: 1, b: 1, v: 10},
					{a: 2, b: 2, v: 50},
				],
			],
		]);
	});

	it('C) UNIQUE on a column for INSERT, UPDATE and DELETE', function () {
		check([
			['CREATE TABLE uk1 (id INT, u INT UNIQUE)', 1],
			['INSERT INTO uk1 VALUES (1, 10), (2, 20)', 2],
			[
				'INSERT INTO uk1 VALUES (3, 10)',
				'ERR Cannot insert record, because it already exists in unique index',
			],
			['UPDATE uk1 SET u = 20 WHERE id = 1', 'ERR Record already exists'],
			['UPDATE uk1 SET u = 30 WHERE id = 1', 1],
			['INSERT INTO uk1 VALUES (3, 10)', 1],
			['DELETE FROM uk1 WHERE u = 20', 1],
			['INSERT INTO uk1 VALUES (4, 20)', 1],
			[
				'SELECT * FROM uk1 ORDER BY id',
				[
					{id: 1, u: 30},
					{id: 3, u: 10},
					{id: 4, u: 20},
				],
			],
		]);
	});

	it('D) UNIQUE on an expression for INSERT, UPDATE and DELETE', function () {
		check([
			['CREATE TABLE uk2 (id INT, a NUMBER, UNIQUE (ROUND(a)))', 1],
			['INSERT INTO uk2 VALUES (1, 1.2), (2, 2.2)', 2],
			[
				'INSERT INTO uk2 VALUES (3, 0.9)',
				'ERR Cannot insert record, because it already exists in unique index',
			],
			['UPDATE uk2 SET a = 1.8 WHERE id = 1', 'ERR Record already exists'],
			['UPDATE uk2 SET a = 1.4 WHERE id = 1', 1],
			['UPDATE uk2 SET a = 3.3 WHERE id = 1', 1],
			['INSERT INTO uk2 VALUES (3, 0.9)', 1],
			['DELETE FROM uk2 WHERE id = 2', 1],
			['INSERT INTO uk2 VALUES (4, 2.4)', 1],
			[
				'SELECT * FROM uk2 ORDER BY id',
				[
					{id: 1, a: 3.3},
					{id: 3, a: 0.9},
					{id: 4, a: 2.4},
				],
			],
		]);
	});

	it('E) CHECK for INSERT and UPDATE, where a check that gives NULL passes', function () {
		check([
			['CREATE TABLE ck1 (id INT, v INT, CHECK (v < 10), CONSTRAINT small_id CHECK (id < 5))', 1],
			['INSERT INTO ck1 VALUES (1, 1), (2, 2)', 2],
			['INSERT INTO ck1 VALUES (3, 10)', 'ERR Violation of CHECK constraint '],
			['INSERT INTO ck1 VALUES (5, 3)', 'ERR Violation of CHECK constraint small_id'],
			['INSERT INTO ck1 (id) VALUES (3)', 1],
			['UPDATE ck1 SET v = 10 WHERE id = 1', 'ERR Violation of CHECK constraint '],
			['UPDATE ck1 SET id = 5 WHERE id = 1', 'ERR Violation of CHECK constraint small_id'],
			['UPDATE ck1 SET v = 9 WHERE id = 1', 1],
			[
				'SELECT * FROM ck1 ORDER BY id',
				[
					{id: 1, v: 9},
					{id: 2, v: 2},
					{id: 3, v: undefined},
				],
			],
		]);
	});

	it('F) NOT NULL for INSERT and UPDATE', function () {
		check([
			['CREATE TABLE nn1 (id INT, s STRING NOT NULL)', 1],
			["INSERT INTO nn1 VALUES (1, 'a')", 1],
			['INSERT INTO nn1 (id) VALUES (2)', 'ERR Wrong NULL value in NOT NULL column s'],
			['INSERT INTO nn1 VALUES (2, NULL)', 'ERR Wrong NULL value in NOT NULL column s'],
			['UPDATE nn1 SET s = NULL WHERE id = 1', 'ERR Wrong NULL value in NOT NULL column s'],
			["UPDATE nn1 SET s = 'b' WHERE id = 1", 1],
			['SELECT * FROM nn1 ORDER BY id', [{id: 1, s: 'b'}]],
		]);
	});

	it('G) The rules are checked in the order CHECK, NOT NULL, primary key, unique keys', function () {
		check([
			[
				'CREATE TABLE ord1 (id INT PRIMARY KEY, u INT UNIQUE, s STRING NOT NULL, CHECK (u < 10))',
				1,
			],
			["INSERT INTO ord1 VALUES (1, 1, 'a'), (2, 2, 'b')", 2],
			['INSERT INTO ord1 (id, u) VALUES (1, 10)', 'ERR Violation of CHECK constraint '],
			['INSERT INTO ord1 (id, u) VALUES (1, 2)', 'ERR Wrong NULL value in NOT NULL column s'],
			[
				"INSERT INTO ord1 VALUES (1, 2, 'c')",
				'ERR Cannot insert record, because it already exists in primary key index',
			],
			[
				"INSERT INTO ord1 VALUES (3, 2, 'c')",
				'ERR Cannot insert record, because it already exists in unique index',
			],
			[
				'UPDATE ord1 SET id = 2, u = 10, s = NULL WHERE id = 1',
				'ERR Violation of CHECK constraint ',
			],
			[
				'UPDATE ord1 SET id = 2, u = 2, s = NULL WHERE id = 1',
				'ERR Wrong NULL value in NOT NULL column s',
			],
			['UPDATE ord1 SET id = 2, u = 2 WHERE id = 1', 'ERR Record already exists'],
			['UPDATE ord1 SET u = 2 WHERE id = 1', 'ERR Record already exists'],
			[
				'SELECT * FROM ord1 ORDER BY id',
				[
					{id: 1, u: 1, s: 'a'},
					{id: 2, u: 2, s: 'b'},
				],
			],
		]);
	});

	it('H) INSERT OR REPLACE changes the row that holds the key', function () {
		check([
			['CREATE TABLE rep1 (id INT PRIMARY KEY, u INT UNIQUE, v INT)', 1],
			['INSERT INTO rep1 VALUES (1, 10, 0), (2, 20, 0)', 2],
			['INSERT OR REPLACE INTO rep1 VALUES (1, 11, 1)', 1],
			['INSERT OR REPLACE INTO rep1 VALUES (3, 20, 2)', 1],
			['INSERT OR REPLACE INTO rep1 VALUES (4, 40, 3)', 1],
			[
				'SELECT * FROM rep1 ORDER BY id',
				[
					{id: 1, u: 11, v: 1},
					{id: 3, u: 20, v: 2},
					{id: 4, u: 40, v: 3},
				],
			],
		]);
	});

	it('I) INSERT OR REPLACE with two keys held by two rows changes only the row of the last key', function () {
		check([
			['CREATE TABLE rep2 (id INT PRIMARY KEY, u INT UNIQUE, v INT)', 1],
			['INSERT INTO rep2 VALUES (1, 10, 0), (2, 20, 0)', 2],
			['INSERT OR REPLACE INTO rep2 VALUES (1, 20, 9)', 'ERR Record already exists'],
			[
				'SELECT * FROM rep2 ORDER BY id',
				[
					{id: 1, u: 10, v: 0},
					{id: 2, u: 20, v: 0},
				],
			],
			['CREATE TABLE rep3 (id INT, u INT UNIQUE, w INT UNIQUE, v INT)', 1],
			['INSERT INTO rep3 VALUES (1, 10, 100, 0), (2, 20, 200, 0)', 2],
			['INSERT OR REPLACE INTO rep3 VALUES (3, 10, 200, 9)', 'ERR Record already exists'],
			[
				'SELECT * FROM rep3 ORDER BY id',
				[
					{id: 1, u: 10, w: 100, v: 0},
					{id: 2, u: 20, w: 200, v: 0},
				],
			],
		]);
	});

	it('J) INSERT IGNORE skips a row with a key that is taken and counts the rows it stored', function () {
		check([
			['CREATE TABLE ign1 (id INT PRIMARY KEY, u INT UNIQUE)', 1],
			['INSERT INTO ign1 VALUES (1, 10)', 1],
			['INSERT IGNORE INTO ign1 VALUES (1, 11), (2, 10), (3, 30)', 1],
			['INSERT IGNORE INTO ign1 VALUES (3, 31)', 0],
			['UPDATE ign1 SET u = 10 WHERE id = 3', 'ERR Record already exists'],
			[
				'SELECT * FROM ign1 ORDER BY id',
				[
					{id: 1, u: 10},
					{id: 3, u: 30},
				],
			],
		]);
	});

	it('K) UPDATE compares keys as values, so from 1 to the text 1 is a move to a key that is taken', function () {
		check([
			['CREATE TABLE mov1 (id INT PRIMARY KEY, v INT)', 1],
			['INSERT INTO mov1 VALUES (1, 0), (2, 0)', 2],
			["UPDATE mov1 SET id = '1' WHERE id = 1", 'ERR Record already exists'],
			['UPDATE mov1 SET id = 1 WHERE id = 1', 1],
			[
				'SELECT * FROM mov1 ORDER BY id',
				[
					{id: 1, v: 0},
					{id: 2, v: 0},
				],
			],
		]);
	});

	it('L) A key is worked out twice for a stored row, once for a rejected row and twice for an updated row', function () {
		check([
			[
				() => {
					alasql.fn.KEY2716 = x => {
						keyCalls.push(x);
						return x % 10;
					};
				},
				undefined,
			],
			['CREATE TABLE cnt1 (id INT, a INT, UNIQUE (KEY2716(a)))', 1],
			['INSERT INTO cnt1 VALUES (1, 1), (2, 2)', 2],
			[() => keyCalls.splice(0), [1, 1, 2, 2]],
			[
				'INSERT INTO cnt1 VALUES (3, 11)',
				'ERR Cannot insert record, because it already exists in unique index',
			],
			[() => keyCalls.splice(0), [11]],
			['UPDATE cnt1 SET a = a + 20', 2],
			[() => keyCalls.splice(0), [1, 21, 2, 22]],
			['UPDATE cnt1 SET a = 21 WHERE id = 2', 'ERR Record already exists'],
			[() => keyCalls.splice(0), [22, 21]],
			['DELETE FROM cnt1 WHERE id = 1', 1],
			[() => keyCalls.splice(0), [21]],
		]);
	});

	it('M) table.data replaced by a new array, for INSERT, UPDATE and DELETE', function () {
		check([
			['CREATE TABLE new1 (id INT PRIMARY KEY, u INT UNIQUE)', 1],
			['INSERT INTO new1 VALUES (1, 10)', 1],
			[
				t => {
					t.new1.data = [
						{id: 2, u: 20},
						{id: 3, u: 30},
					];
				},
				undefined,
			],
			[
				'INSERT INTO new1 VALUES (2, 21)',
				'ERR Cannot insert record, because it already exists in primary key index',
			],
			[
				'INSERT INTO new1 VALUES (4, 30)',
				'ERR Cannot insert record, because it already exists in unique index',
			],
			['INSERT INTO new1 VALUES (1, 10)', 1],
			[
				t => {
					t.new1.data = [
						{id: 2, u: 20},
						{id: 3, u: 30},
					];
				},
				undefined,
			],
			['UPDATE new1 SET id = 3 WHERE id = 2', 'ERR Record already exists'],
			['UPDATE new1 SET u = 20 WHERE id = 3', 'ERR Record already exists'],
			['UPDATE new1 SET id = 1, u = 10 WHERE id = 2', 1],
			[
				t => {
					t.new1.data = [
						{id: 2, u: 20},
						{id: 3, u: 30},
					];
				},
				undefined,
			],
			['DELETE FROM new1 WHERE id = 2', 1],
			['INSERT INTO new1 VALUES (2, 20)', 1],
			[
				'SELECT * FROM new1 ORDER BY id',
				[
					{id: 2, u: 20},
					{id: 3, u: 30},
				],
			],
		]);
	});

	it('N) An UPDATE does not rebuild the index for a key edited directly on a row', function () {
		check([
			['CREATE TABLE beh1 (id INT PRIMARY KEY, v INT)', 1],
			['INSERT INTO beh1 VALUES (1, 0), (2, 0)', 2],
			[
				t => {
					t.beh1.data[0].id = 5;
				},
				undefined,
			],
			[
				'INSERT INTO beh1 VALUES (1, 1)',
				'ERR Cannot insert record, because it already exists in primary key index',
			],
			['UPDATE beh1 SET v = 7 WHERE id = 5', 1],
			[
				'INSERT INTO beh1 VALUES (1, 1)',
				'ERR Cannot insert record, because it already exists in primary key index',
			],
			[
				'INSERT INTO beh1 VALUES (5, 1)',
				'ERR Cannot insert record, because it already exists in primary key index',
			],
			[
				'SELECT * FROM beh1 ORDER BY id',
				[
					{id: 2, v: 0},
					{id: 5, v: 7},
				],
			],
		]);
	});

	it('O) Rows pushed into table.data are seen by INSERT, IGNORE and REPLACE', function () {
		check([
			['CREATE TABLE psh1 (id INT PRIMARY KEY, u INT UNIQUE)', 1],
			['INSERT INTO psh1 VALUES (1, 10)', 1],
			[
				t => {
					t.psh1.data.push({id: 2, u: 20});
				},
				undefined,
			],
			[
				'INSERT INTO psh1 VALUES (2, 21)',
				'ERR Cannot insert record, because it already exists in primary key index',
			],
			[
				'INSERT INTO psh1 VALUES (3, 20)',
				'ERR Cannot insert record, because it already exists in unique index',
			],
			['INSERT IGNORE INTO psh1 VALUES (2, 22), (4, 40)', 1],
			['INSERT OR REPLACE INTO psh1 VALUES (2, 23)', 1],
			[
				'SELECT * FROM psh1 ORDER BY id',
				[
					{id: 1, u: 10},
					{id: 2, u: 23},
					{id: 4, u: 40},
				],
			],
		]);
	});

	it('P) Rows pushed into table.data are seen by UPDATE', function () {
		check([
			['CREATE TABLE psh2 (id INT PRIMARY KEY, u INT UNIQUE)', 1],
			['INSERT INTO psh2 VALUES (1, 10)', 1],
			[
				t => {
					t.psh2.data.push({id: 2, u: 20});
				},
				undefined,
			],
			['UPDATE psh2 SET id = 2 WHERE id = 1', 'ERR Record already exists'],
			['UPDATE psh2 SET u = 20 WHERE id = 1', 'ERR Record already exists'],
			['UPDATE psh2 SET u = 21 WHERE id = 2', 1],
			[
				'INSERT INTO psh2 VALUES (3, 21)',
				'ERR Cannot insert record, because it already exists in unique index',
			],
			[
				'SELECT * FROM psh2 ORDER BY id',
				[
					{id: 1, u: 10},
					{id: 2, u: 21},
				],
			],
		]);
	});

	it('Q) DELETE releases the key of a pushed row', function () {
		check([
			['CREATE TABLE psh3 (id INT PRIMARY KEY, u INT UNIQUE)', 1],
			['INSERT INTO psh3 VALUES (1, 10)', 1],
			[
				t => {
					t.psh3.data.push({id: 2, u: 20}, {id: 3, u: 30});
				},
				undefined,
			],
			['DELETE FROM psh3 WHERE id = 2', 1],
			['INSERT INTO psh3 VALUES (2, 20)', 1],
			[
				'INSERT INTO psh3 VALUES (3, 31)',
				'ERR Cannot insert record, because it already exists in primary key index',
			],
			[
				'SELECT * FROM psh3 ORDER BY id',
				[
					{id: 1, u: 10},
					{id: 2, u: 20},
					{id: 3, u: 30},
				],
			],
		]);
	});

	it('R) DELETE after SELECT INTO releases only the deleted key', function () {
		check([
			['CREATE TABLE appliance (name STRING PRIMARY KEY, type STRING)', 1],
			[
				() =>
					alasql('SELECT * INTO appliance FROM ?', [
						[
							{name: 'A', type: 'Fast'},
							{name: 'B', type: 'Medium'},
							{name: 'C', type: 'Slow'},
						],
					]),
				3,
			],
			["DELETE FROM appliance WHERE name = 'A'", 1],
			[
				"INSERT INTO appliance VALUES ('B', 'Fast')",
				'ERR Cannot insert record, because it already exists in primary key index',
			],
			[
				'SELECT * FROM appliance ORDER BY name',
				[
					{name: 'B', type: 'Medium'},
					{name: 'C', type: 'Slow'},
				],
			],
		]);
	});

	it('S) A table emptied by DELETE or deleteall and filled again by a push sees the new keys', function () {
		check([
			['CREATE TABLE psh4 (id INT PRIMARY KEY)', 1],
			['INSERT INTO psh4 VALUES (1), (2)', 2],
			['DELETE FROM psh4', 2],
			[
				t => {
					t.psh4.data.push({id: 3}, {id: 4});
				},
				undefined,
			],
			[
				'INSERT INTO psh4 VALUES (3)',
				'ERR Cannot insert record, because it already exists in primary key index',
			],
			['DELETE FROM psh4 WHERE id = 4', 1],
			[
				t => {
					t.psh4.deleteall();
					t.psh4.data.push({id: 5});
				},
				undefined,
			],
			[
				'INSERT INTO psh4 VALUES (5)',
				'ERR Cannot insert record, because it already exists in primary key index',
			],
			['DELETE FROM psh4 WHERE id = 5', 1],
			['SELECT * FROM psh4', []],
		]);
	});

	it('V) An UPDATE from a BEFORE UPDATE trigger, primary key, the inner UPDATE succeeds', function () {
		check([
			['CREATE TABLE nst1 (id INT PRIMARY KEY, v INT)', 1],
			['INSERT INTO nst1 VALUES (1, 0), (2, 0)', 2],
			['CREATE TRIGGER nst1tr BEFORE UPDATE ON nst1 CALL NEST2716()', 1],
			[
				() => {
					nested.sql = 'UPDATE nst1 SET id = 20 WHERE id = 2';
				},
				undefined,
			],
			['UPDATE nst1 SET id = 10 WHERE id = 1', 1],
			[() => nested.errors.splice(0), []],
			[
				'INSERT INTO nst1 VALUES (1, 9)',
				'ERR Cannot insert record, because it already exists in primary key index',
			],
			['INSERT INTO nst1 VALUES (2, 9)', 1],
			[
				'SELECT * FROM nst1 ORDER BY id',
				[
					{id: 2, v: 9},
					{id: 10, v: 0},
					{id: 20, v: 0},
				],
			],
		]);
	});

	it('W) An UPDATE from a BEFORE UPDATE trigger, primary key, the inner UPDATE throws', function () {
		check([
			['CREATE TABLE nst2 (id INT PRIMARY KEY, v INT)', 1],
			['INSERT INTO nst2 VALUES (1, 0), (2, 0), (3, 0)', 3],
			['CREATE TRIGGER nst2tr BEFORE UPDATE ON nst2 CALL NEST2716()', 1],
			[
				() => {
					nested.sql = 'UPDATE nst2 SET id = 3 WHERE id = 2';
				},
				undefined,
			],
			['UPDATE nst2 SET id = 10 WHERE id = 1', 1],
			[() => nested.errors.splice(0), ['Record already exists']],
			[
				'INSERT INTO nst2 VALUES (1, 9)',
				'ERR Cannot insert record, because it already exists in primary key index',
			],
			['UPDATE nst2 SET v = 5 WHERE id = 3', 'ERR Record already exists'],
			[() => nested.errors.splice(0), ['Record already exists']],
			[
				'SELECT * FROM nst2 ORDER BY id',
				[
					{id: 2, v: 0},
					{id: 3, v: 0},
					{id: 10, v: 0},
				],
			],
		]);
	});

	it('X) An UPDATE from a BEFORE UPDATE trigger, unique key, the inner UPDATE succeeds', function () {
		check([
			['CREATE TABLE nst3 (id INT, u INT UNIQUE)', 1],
			['INSERT INTO nst3 VALUES (1, 10), (2, 20)', 2],
			['CREATE TRIGGER nst3tr BEFORE UPDATE ON nst3 CALL NEST2716()', 1],
			[
				() => {
					nested.sql = 'UPDATE nst3 SET u = 200 WHERE id = 2';
				},
				undefined,
			],
			['UPDATE nst3 SET u = 100 WHERE id = 1', 1],
			[() => nested.errors.splice(0), []],
			[
				'INSERT INTO nst3 VALUES (3, 10)',
				'ERR Cannot insert record, because it already exists in unique index',
			],
			['INSERT INTO nst3 VALUES (3, 20)', 1],
			[
				'SELECT * FROM nst3 ORDER BY id, u',
				[
					{id: 1, u: 100},
					{id: 2, u: 200},
					{id: 3, u: 20},
				],
			],
		]);
	});

	it('Y) An UPDATE from a BEFORE UPDATE trigger, unique key, the inner UPDATE throws', function () {
		check([
			['CREATE TABLE nst4 (id INT, u INT UNIQUE, v INT)', 1],
			['INSERT INTO nst4 VALUES (1, 10, 0), (2, 20, 0), (3, 30, 0)', 3],
			['CREATE TRIGGER nst4tr BEFORE UPDATE ON nst4 CALL NEST2716()', 1],
			[
				() => {
					nested.sql = 'UPDATE nst4 SET u = 30 WHERE id = 2';
				},
				undefined,
			],
			['UPDATE nst4 SET v = 1 WHERE id = 1', 'ERR Record already exists'],
			[() => nested.errors.splice(0), ['Record already exists']],
			['UPDATE nst4 SET u = 11 WHERE id = 1', 1],
			[() => nested.errors.splice(0), ['Record already exists']],
			[
				'INSERT INTO nst4 VALUES (4, 10, 0)',
				'ERR Cannot insert record, because it already exists in unique index',
			],
			[
				'SELECT * FROM nst4 ORDER BY id',
				[
					{id: 1, u: 11, v: 0},
					{id: 2, u: 20, v: 0},
					{id: 3, u: 30, v: 0},
				],
			],
		]);
	});
});

describe(`Test ${testId} - storage engines store every row, without key or check rules`, function () {
	const fsdbid = 'test' + testId + 'fs';
	const lsdbid = 'test' + testId + 'ls';
	const filename = 'test' + testId + '.db';

	after(function () {
		alasql('USE alasql');
		localStorage.clear();
	});

	it('T) FILESTORAGE stores a duplicate key and a row that breaks CHECK and NOT NULL', function (done) {
		if (fs.existsSync(filename)) fs.unlinkSync(filename);
		alasql('CREATE FILESTORAGE DATABASE ' + fsdbid + '("' + filename + '")', function () {
			alasql('ATTACH FILESTORAGE DATABASE ' + fsdbid + '("' + filename + '")', function () {
				alasql('USE ' + fsdbid);
				check([
					[
						'CREATE TABLE st1 (id INT PRIMARY KEY, u INT UNIQUE, v INT NOT NULL, CHECK (v < 10))',
						1,
					],
					['INSERT INTO st1 VALUES (1, 10, 1)', 1],
					['INSERT INTO st1 VALUES (1, 10, 2)', 1],
					['INSERT INTO st1 VALUES (2, 20, 99)', 1],
					['INSERT INTO st1 (id, u) VALUES (3, 30)', 1],
					['UPDATE st1 SET id = 2, v = 50 WHERE u = 10', 2],
					['DELETE FROM st1 WHERE id = 3', 1],
					[
						'SELECT * FROM st1',
						[
							{id: 2, u: 10, v: 50},
							{id: 2, u: 10, v: 50},
							{id: 2, u: 20, v: 99},
						],
					],
				]);
				alasql('USE alasql');
				alasql('DETACH DATABASE ' + fsdbid);
				alasql('DROP FILESTORAGE DATABASE ' + fsdbid, function () {
					done();
				});
			});
		});
	});

	it('U) LOCALSTORAGE stores a duplicate key and a row that breaks CHECK and NOT NULL', function () {
		localStorage.clear();
		alasql('CREATE LOCALSTORAGE DATABASE IF NOT EXISTS ' + lsdbid);
		alasql('ATTACH LOCALSTORAGE DATABASE ' + lsdbid);
		alasql('USE ' + lsdbid);
		check([
			['CREATE TABLE st1 (id INT PRIMARY KEY, u INT UNIQUE, v INT NOT NULL, CHECK (v < 10))', 1],
			['INSERT INTO st1 VALUES (1, 10, 1)', 1],
			['INSERT INTO st1 VALUES (1, 10, 2)', 1],
			['INSERT INTO st1 VALUES (2, 20, 99)', 1],
			['INSERT INTO st1 (id, u) VALUES (3, 30)', 1],
			['UPDATE st1 SET id = 2, v = 50 WHERE u = 10', 2],
			['DELETE FROM st1 WHERE id = 3', 1],
			[
				'SELECT * FROM st1',
				[
					{id: 2, u: 10, v: 50},
					{id: 2, u: 10, v: 50},
					{id: 2, u: 20, v: 99},
				],
			],
		]);
		alasql('USE alasql');
		alasql('DETACH DATABASE ' + lsdbid);
		alasql('DROP LOCALSTORAGE DATABASE ' + lsdbid);
	});
});
