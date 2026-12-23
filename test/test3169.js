if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3169'; // Use the ID of the issue being fixed by this PR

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

// The rules of a table, as INSERT, UPDATE and DELETE read them
function rules(table) {
	return {
		pk: table.pk && table.pk.onrightfns,
		uk: (table.uk || []).map(uk => uk.onrightfns),
		checks: (table.checks || []).map(check => [check.id, check.fk]),
		defaultfns: table.defaultfns,
		onupdatefns: table.onupdatefns,
		identities: table.identities,
	};
}

/*
	Every value was recorded on main before table.schema, so the tests pin what 4.x gives, also
	where a rule is left out: H to L and P.
*/
describe(`Test ${testId} - the rules of a table, from CREATE TABLE to ALTER TABLE, INDEX and TRIGGER`, function () {
	const calls = [];

	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
		alasql.fn.LOG3169 = function (...args) {
			calls.push(args.map(a => (a && typeof a === 'object' ? Object.keys(a) : a)));
		};
	});

	after(function () {
		alasql('drop database test' + testId);
		delete alasql.fn.LOG3169;
	});

	it('A) Column rules: PRIMARY KEY, UNIQUE, NOT NULL, CHECK, DEFAULT and ON UPDATE', function () {
		check([
			[
				'CREATE TABLE a1 (id INT PRIMARY KEY, u INT UNIQUE, n INT NOT NULL DEFAULT 1, c INT CHECK (c > 0) DEFAULT 5, m INT ON UPDATE 7)',
				1,
			],
			[
				t => rules(t.a1),
				{
					pk: 'r["id"]',
					uk: ['r["u"]'],
					checks: [[undefined, undefined]],
					defaultfns: '"n":1,"c":5',
					onupdatefns: 'r["m"]=7',
					identities: {},
				},
			],
			['INSERT INTO a1 (id, u) VALUES (1, 10)', 1],
			['INSERT INTO a1 VALUES (2, 20, 2, 3, 4)', 1],
			[
				'INSERT INTO a1 (id, u) VALUES (1, 30)',
				'ERR Cannot insert record, because it already exists in primary key index',
			],
			[
				'INSERT INTO a1 (id, u) VALUES (3, 10)',
				'ERR Cannot insert record, because it already exists in unique index',
			],
			[
				'INSERT INTO a1 (id, u, n) VALUES (3, 30, NULL)',
				'ERR Wrong NULL value in NOT NULL column n',
			],
			['INSERT INTO a1 (id, u, c) VALUES (3, 30, -1)', 'ERR Violation of CHECK constraint '],
			['UPDATE a1 SET c = 9 WHERE id = 1', 1],
			['UPDATE a1 SET c = 0 WHERE id = 2', 'ERR Violation of CHECK constraint '],
			['UPDATE a1 SET id = 1 WHERE id = 2', 'ERR Record already exists'],
			[
				'SELECT * FROM a1 ORDER BY id',
				[
					{id: 1, u: 10, n: 1, c: 9, m: 7},
					{id: 2, u: 20, n: 2, c: 3, m: 4},
				],
			],
		]);
	});

	it('B) Table PRIMARY KEY with two columns and a prefix', function () {
		check([
			['CREATE TABLE b1 (a INT, b STRING, v INT, PRIMARY KEY (a, b(3)))', 1],
			[
				t => rules(t.b1),
				{
					pk: 'r["a"]+\'`\'+(r["b"]==null?r["b"]:String(r["b"]).substr(0,3))',
					uk: [],
					checks: [],
					defaultfns: '',
					onupdatefns: '',
					identities: {},
				},
			],
			["INSERT INTO b1 VALUES (1, 'abcd', 1)", 1],
			[
				"INSERT INTO b1 VALUES (1, 'abcx', 2)",
				'ERR Cannot insert record, because it already exists in primary key index',
			],
			["INSERT INTO b1 VALUES (1, 'abd', 3)", 1],
			["UPDATE b1 SET b = 'abdz' WHERE v = 1", 'ERR Record already exists'],
			[
				'SELECT * FROM b1 ORDER BY v',
				[
					{a: 1, b: 'abcd', v: 1},
					{a: 1, b: 'abd', v: 3},
				],
			],
		]);
	});

	it('C) Table UNIQUE with an expression, a name and two columns', function () {
		check([
			['CREATE TABLE c1 (a NUMBER, b INT, CONSTRAINT uq1 UNIQUE (ROUND(a)), UNIQUE (a, b))', 1],
			[
				t => rules(t.c1),
				{
					pk: undefined,
					uk: ['alasql.stdfn["ROUND"](r[\'a\'])', "r['a']+'`'+r['b']"],
					checks: [],
					defaultfns: '',
					onupdatefns: '',
					identities: {},
				},
			],
			['INSERT INTO c1 VALUES (1.2, 1)', 1],
			[
				'INSERT INTO c1 VALUES (0.9, 2)',
				'ERR Cannot insert record, because it already exists in unique index',
			],
			['INSERT INTO c1 VALUES (2.1, 1)', 1],
			['UPDATE c1 SET a = 1.4 WHERE b = 1', 'ERR Record already exists'],
			[
				'SELECT * FROM c1 ORDER BY a',
				[
					{a: 1.4, b: 1},
					{a: 2.1, b: 1},
				],
			],
		]);
	});

	it('D) Table CHECK with and without a name', function () {
		check([
			['CREATE TABLE d1 (a INT, b INT, CONSTRAINT ck1 CHECK (a < b), CHECK (b <> 5))', 1],
			[
				t => rules(t.d1),
				{
					pk: undefined,
					uk: [],
					checks: [
						['ck1', false],
						[undefined, false],
					],
					defaultfns: '',
					onupdatefns: '',
					identities: {},
				},
			],
			['INSERT INTO d1 VALUES (1, 2)', 1],
			['INSERT INTO d1 VALUES (3, 2)', 'ERR Violation of CHECK constraint ck1'],
			['INSERT INTO d1 VALUES (1, 5)', 'ERR Violation of CHECK constraint '],
			['UPDATE d1 SET a = 9', 'ERR Violation of CHECK constraint ck1'],
			['SELECT * FROM d1', [{a: 1, b: 2}]],
		]);
	});

	it('E) Foreign keys of a column and of the table, in the order of the definition', function () {
		check([
			['CREATE TABLE e0 (id INT PRIMARY KEY, k INT, UNIQUE (id, k))', 1],
			['INSERT INTO e0 VALUES (1, 1), (2, 2)', 2],
			[
				'CREATE TABLE e1 (a INT REFERENCES e0(id), b INT REFERENCES e0, c INT, CHECK (c <> 3), CONSTRAINT fk1 FOREIGN KEY (b, c) REFERENCES e0(id, k), CHECK (a <> 2))',
				1,
			],
			[
				t => rules(t.e1),
				{
					pk: undefined,
					uk: [],
					checks: [
						[undefined, true],
						[undefined, true],
						[undefined, false],
						['fk1', true],
						[undefined, false],
					],
					defaultfns: '',
					onupdatefns: '',
					identities: {},
				},
			],
			['INSERT INTO e1 VALUES (1, 1, 1)', 1],
			['INSERT INTO e1 VALUES (3, 1, 1)', 'ERR Foreign key "3" not found in table "e0"'],
			['INSERT INTO e1 VALUES (1, 3, NULL)', 'ERR Foreign key "3" not found in table "e0"'],
			['INSERT INTO e1 VALUES (1, 2, 1)', 'ERR Foreign key "2, 1" not found in table "e0"'],
			['INSERT INTO e1 VALUES (2, 2, 3)', 'ERR Violation of CHECK constraint '],
			['INSERT INTO e1 VALUES (NULL, NULL, NULL)', 1],
			['UPDATE e1 SET a = 5 WHERE a = 1', 'ERR Foreign key "5" not found in table "e0"'],
			[
				'SELECT * FROM e1',
				[
					{a: 1, b: 1, c: 1},
					{a: NaN, b: NaN, c: NaN},
				],
			],
		]);
	});

	it('F) IDENTITY, AUTO_INCREMENT and SERIAL', function () {
		check([
			['CREATE TABLE f1 (a INT IDENTITY(5,2), b INT AUTO_INCREMENT, c SERIAL, v INT)', 1],
			[
				t => rules(t.f1),
				{
					pk: undefined,
					uk: [],
					checks: [],
					defaultfns: '',
					onupdatefns: '',
					identities: {a: {value: 5, step: 2}, b: {value: 1, step: 1}, c: {value: 1, step: 1}},
				},
			],
			['INSERT INTO f1 (v) VALUES (1), (2)', 2],
			['INSERT INTO f1 (a, v) VALUES (20, 3)', 1],
			['INSERT INTO f1 (v) VALUES (4)', 1],
			[
				'SELECT * FROM f1',
				[
					{a: 5, b: 1, c: 1, v: 1},
					{a: 7, b: 2, c: 2, v: 2},
					{a: 20, b: 3, c: 3, v: 3},
					{a: 22, b: 4, c: 4, v: 4},
				],
			],
			[
				t => t.f1.identities,
				{a: {value: 24, step: 2}, b: {value: 5, step: 1}, c: {value: 5, step: 1}},
			],
		]);
	});

	it('G) CREATE UNIQUE INDEX keeps the identity counters and the other keys', function () {
		check([
			['CREATE TABLE g1 (id INT IDENTITY(1,1) PRIMARY KEY, u INT UNIQUE, v INT)', 1],
			['INSERT INTO g1 (u, v) VALUES (10, 1), (20, 2)', 2],
			['CREATE UNIQUE INDEX gi1 ON g1 (v)', 1],
			[
				t => rules(t.g1),
				{
					pk: 'r["id"]',
					uk: ['r["u"]', "r['v']"],
					checks: [],
					defaultfns: '',
					onupdatefns: '',
					identities: {id: {value: 3, step: 1}},
				},
			],
			[t => t.g1.uniqdefs, {gi1: {rightfns: "r['v']", hh: 2591183051}}],
			['INSERT INTO g1 (u, v) VALUES (30, 3)', 1],
			[
				'INSERT INTO g1 (u, v) VALUES (10, 4)',
				'ERR Cannot insert record, because it already exists in unique index',
			],
			[
				'INSERT INTO g1 (u, v) VALUES (40, 1)',
				'ERR Cannot insert record, because it already exists in unique index',
			],
			[
				'INSERT INTO g1 (id, u, v) VALUES (1, 50, 5)',
				'ERR Cannot insert record, because it already exists in primary key index',
			],
			[
				'SELECT * FROM g1 ORDER BY id',
				[
					{id: 1, u: 10, v: 1},
					{id: 2, u: 20, v: 2},
					{id: 3, u: 30, v: 3},
				],
			],
			[t => t.g1.identities, {id: {value: 4, step: 1}}],
		]);
	});

	it('H) ALTER TABLE ADD COLUMN leaves out the rules of the new column (4.x)', function () {
		check([
			['CREATE TABLE h1 (id INT PRIMARY KEY)', 1],
			['INSERT INTO h1 VALUES (1)', 1],
			['ALTER TABLE h1 ADD COLUMN d INT NOT NULL DEFAULT 5 UNIQUE CHECK (d > 0)', 1],
			['ALTER TABLE h1 ADD COLUMN e INT PRIMARY KEY', 1],
			['ALTER TABLE h1 ADD COLUMN f INT IDENTITY(1,1)', 1],
			['ALTER TABLE h1 ADD COLUMN g INT REFERENCES h1(id)', 1],
			[
				t => rules(t.h1),
				{pk: 'r["id"]', uk: [], checks: [], defaultfns: '', onupdatefns: '', identities: {}},
			],
			[
				t => t.h1.columns,
				[
					{
						columnid: 'id',
						dbtypeid: 'INT',
						dbsize: undefined,
						dbprecision: undefined,
						notnull: undefined,
						identity: undefined,
					},
					{
						columnid: 'd',
						dbtypeid: 'INT',
						dbsize: undefined,
						dbprecision: undefined,
						dbenum: undefined,
						defaultfns: null,
					},
					{
						columnid: 'e',
						dbtypeid: 'INT',
						dbsize: undefined,
						dbprecision: undefined,
						dbenum: undefined,
						defaultfns: null,
					},
					{
						columnid: 'f',
						dbtypeid: 'INT',
						dbsize: undefined,
						dbprecision: undefined,
						dbenum: undefined,
						defaultfns: null,
					},
					{
						columnid: 'g',
						dbtypeid: 'INT',
						dbsize: undefined,
						dbprecision: undefined,
						dbenum: undefined,
						defaultfns: null,
					},
				],
			],
			['INSERT INTO h1 (id) VALUES (2)', 1],
			['INSERT INTO h1 VALUES (3, -1, 3, NULL, 9)', 1],
			['INSERT INTO h1 VALUES (4, -1, 3, NULL, 9)', 1],
			[
				'SELECT * FROM h1 ORDER BY id',
				[
					{id: 1, d: undefined, e: undefined, f: undefined, g: undefined},
					{id: 2, d: undefined, e: undefined, f: undefined, g: undefined},
					{id: 3, d: -1, e: 3, f: NaN, g: 9},
					{id: 4, d: -1, e: 3, f: NaN, g: 9},
				],
			],
		]);
	});

	it('I) ALTER TABLE MODIFY COLUMN changes the type only (4.x)', function () {
		check([
			['CREATE TABLE i1 (id INT PRIMARY KEY, v INT)', 1],
			['ALTER TABLE i1 MODIFY COLUMN v STRING NOT NULL', 1],
			[
				t => rules(t.i1),
				{pk: 'r["id"]', uk: [], checks: [], defaultfns: '', onupdatefns: '', identities: {}},
			],
			[
				t => t.i1.columns,
				[
					{
						columnid: 'id',
						dbtypeid: 'INT',
						dbsize: undefined,
						dbprecision: undefined,
						notnull: undefined,
						identity: undefined,
					},
					{
						columnid: 'v',
						dbtypeid: 'STRING',
						dbsize: undefined,
						dbprecision: undefined,
						notnull: undefined,
						identity: undefined,
						dbenum: undefined,
					},
				],
			],
			['INSERT INTO i1 (id) VALUES (1)', 1],
			['SELECT * FROM i1', [{id: 1, v: undefined}]],
		]);
	});

	it('J) ALTER TABLE RENAME COLUMN keeps the old name in the rules (4.x)', function () {
		check([
			[
				'CREATE TABLE j1 (a INT PRIMARY KEY, b INT UNIQUE DEFAULT 3 CHECK (b > 0) ON UPDATE 4, c INT IDENTITY(1,1))',
				1,
			],
			['INSERT INTO j1 (a) VALUES (1)', 1],
			['ALTER TABLE j1 RENAME COLUMN a TO x', 1],
			['ALTER TABLE j1 RENAME COLUMN b TO y', 1],
			['ALTER TABLE j1 RENAME COLUMN c TO z', 1],
			[
				t => rules(t.j1),
				{
					pk: 'r["a"]',
					uk: ['r["b"]'],
					checks: [[undefined, undefined]],
					defaultfns: '"b":3',
					onupdatefns: 'r["b"]=4',
					identities: {c: {value: 2, step: 1}},
				},
			],
			[t => t.j1.columns.map(col => col.columnid), ['x', 'y', 'z']],
			[
				'INSERT INTO j1 (x, y) VALUES (1, 3)',
				'ERR Cannot insert record, because it already exists in unique index',
			],
			[
				'INSERT INTO j1 (x, y) VALUES (2, -1)',
				'ERR Cannot insert record, because it already exists in unique index',
			],
			['UPDATE j1 SET y = 5 WHERE x = 1', 1],
			['SELECT * FROM j1 ORDER BY x', [{x: 1, y: 5, z: 1}]],
		]);
	});

	it('K) ALTER TABLE DROP COLUMN keeps the rules of the column (4.x)', function () {
		check([
			['CREATE TABLE k1 (id INT PRIMARY KEY, v INT UNIQUE NOT NULL CHECK (v > 0) DEFAULT 2)', 1],
			['INSERT INTO k1 VALUES (1, 1)', 1],
			['ALTER TABLE k1 DROP COLUMN v', 1],
			[
				t => rules(t.k1),
				{
					pk: 'r["id"]',
					uk: ['r["v"]'],
					checks: [[undefined, undefined]],
					defaultfns: '"v":2',
					onupdatefns: '',
					identities: {},
				},
			],
			[
				t => t.k1.columns,
				[
					{
						columnid: 'id',
						dbtypeid: 'INT',
						dbsize: undefined,
						dbprecision: undefined,
						notnull: undefined,
						identity: undefined,
					},
				],
			],
			['INSERT INTO k1 (id) VALUES (2)', 1],
			[
				'INSERT INTO k1 (id) VALUES (3)',
				'ERR Cannot insert record, because it already exists in unique index',
			],
			['SELECT * FROM k1 ORDER BY id', [{id: 1}, {id: 2}]],
		]);
	});

	it('L) DROP INDEX keeps a UNIQUE index, and a duplicate leaves the key half filled (4.x)', function () {
		check([
			['CREATE TABLE l1 (a INT, b INT)', 1],
			['INSERT INTO l1 VALUES (1, 1), (2, 1), (3, 1)', 3],
			['CREATE UNIQUE INDEX li1 ON l1 (a)', 1],
			['CREATE UNIQUE INDEX li2 ON l1 (b)', 'ERR Cannot create unique index with duplicate values'],
			[
				t => rules(t.l1),
				{
					pk: undefined,
					uk: ["r['a']", "r['b']"],
					checks: [],
					defaultfns: '',
					onupdatefns: '',
					identities: {},
				},
			],
			[
				'INSERT INTO l1 VALUES (1, 5)',
				'ERR Cannot insert record, because it already exists in unique index',
			],
			[
				'INSERT INTO l1 VALUES (5, 1)',
				'ERR Cannot insert record, because it already exists in unique index',
			],
			[
				'INSERT INTO l1 VALUES (4, 1)',
				'ERR Cannot insert record, because it already exists in unique index',
			],
			['DROP INDEX li1', 1],
			[
				'INSERT INTO l1 VALUES (1, 6)',
				'ERR Cannot insert record, because it already exists in unique index',
			],
			[
				t => rules(t.l1),
				{
					pk: undefined,
					uk: ["r['a']", "r['b']"],
					checks: [],
					defaultfns: '',
					onupdatefns: '',
					identities: {},
				},
			],
			[
				'SELECT * FROM l1 ORDER BY a',
				[
					{a: 1, b: 1},
					{a: 2, b: 1},
					{a: 3, b: 1},
				],
			],
		]);
	});

	it('M) CREATE and DROP TRIGGER', function () {
		check([
			['CREATE TABLE m1 (a INT)', 1],
			['CREATE TABLE m2 (a INT)', 1],
			['CREATE TRIGGER mt1 BEFORE INSERT ON m1 CALL LOG3169()', 1],
			['CREATE TRIGGER mt2 AFTER INSERT ON m1 INSERT INTO m2 VALUES (9)', 1],
			["CREATE TRIGGER mt1 AFTER UPDATE ON m1 CALL LOG3169('upd')", 1],
			['INSERT INTO m1 VALUES (1)', 1],
			['UPDATE m1 SET a = 2', 1],
			[() => calls.splice(0), [[['a']], ['upd']]],
			['DROP TRIGGER mt1', 1],
			['INSERT INTO m1 VALUES (3)', 1],
			['UPDATE m1 SET a = 4', 2],
			[() => calls.splice(0), []],
			['DROP TRIGGER mt1', 'ERR Trigger not found'],
			['CREATE TRIGGER mt3 BEFORE INSERT ON m9 CALL LOG3169()', 1],
			[t => [Object.keys(t.m9), Object.keys(t.m9.beforeinsert)], [['beforeinsert'], ['mt3']]],
			['SELECT * FROM m2', [{a: 9}, {a: 9}]],
		]);
	});

	it('N) A CREATE TABLE that throws leaves no table, so the next one has only its own rules', function () {
		check([
			['CREATE TABLE n0 (x INT)', 1],
			[
				'CREATE TABLE n1 (a INT PRIMARY KEY DEFAULT 1, b INT CHECK (b > 0), c INT REFERENCES n0, d INT DEFAULT 2)',
				'ERR FOREIGN KEY allowed only to tables with PRIMARY KEYs',
			],
			[t => t.n1, undefined],
			['CREATE TABLE n1 (a INT PRIMARY KEY DEFAULT 1, b INT CHECK (b > 0))', 1],
			[
				t => rules(t.n1),
				{
					pk: 'r["a"]',
					uk: [],
					checks: [[undefined, undefined]],
					defaultfns: '"a":1',
					onupdatefns: '',
					identities: {},
				},
			],
			[
				t => t.n1.columns,
				[
					{
						columnid: 'a',
						dbtypeid: 'INT',
						dbsize: undefined,
						dbprecision: undefined,
						notnull: undefined,
						identity: undefined,
					},
					{
						columnid: 'b',
						dbtypeid: 'INT',
						dbsize: undefined,
						dbprecision: undefined,
						notnull: undefined,
						identity: undefined,
					},
				],
			],
			[t => typeof t.n1.insert, 'function'],
			[
				'CREATE TABLE n2 (a INT PRIMARY KEY DEFAULT 1, b INT UNIQUE, CHECK (b > 0), PRIMARY KEY (b))',
				'ERR Primary key already exists',
			],
			[t => t.n2, undefined],
			['CREATE TABLE n2 (a INT PRIMARY KEY DEFAULT 1, b INT UNIQUE, CHECK (b > 0))', 1],
			[
				t => rules(t.n2),
				{
					pk: 'r["a"]',
					uk: ['r["b"]'],
					checks: [[undefined, false]],
					defaultfns: '"a":1',
					onupdatefns: '',
					identities: {},
				},
			],
			[t => typeof t.n2.insert, 'function'],
			['CREATE TABLE n3 (a INT, CHECK (a > 0), FOREIGN KEY (a) REFERENCES n2)', 1],
			[
				t => rules(t.n3),
				{
					pk: undefined,
					uk: [],
					checks: [
						[undefined, false],
						[undefined, true],
					],
					defaultfns: '',
					onupdatefns: '',
					identities: {},
				},
			],
			['CREATE TABLE n4 (a INT, FOREIGN KEY (a) REFERENCES n4(z), CHECK (a > 0))', 1],
			[
				t => rules(t.n4),
				{
					pk: undefined,
					uk: [],
					checks: [
						[undefined, true],
						[undefined, false],
					],
					defaultfns: '',
					onupdatefns: '',
					identities: {},
				},
			],
		]);
	});

	it('O) Parameters in DEFAULT, ON UPDATE and CHECK are numbered in the order written', function () {
		check([
			[
				'CREATE TABLE o1 (a INT DEFAULT ? ON UPDATE ?, b INT DEFAULT ? ON UPDATE ?, c INT CHECK (c > ?) DEFAULT ?)',
				1,
			],
			[
				t => rules(t.o1),
				{
					pk: undefined,
					uk: [],
					checks: [[undefined, undefined]],
					defaultfns: '"a":params[0],"b":params[2],"c":params[5]',
					onupdatefns: 'r["a"]=params[1];r["b"]=params[3]',
					identities: {},
				},
			],
		]);
	});

	it('P) A foreign key names the table it was created as, also after RENAME TO (4.x)', function () {
		check([
			['CREATE TABLE p0 (id INT PRIMARY KEY, k INT)', 1],
			['INSERT INTO p0 VALUES (1, 1)', 1],
			['CREATE TABLE p1 (a INT, b INT, FOREIGN KEY (a, b) REFERENCES p0(id, k))', 1],
			['ALTER TABLE p1 RENAME TO p2', 1],
			['INSERT INTO p2 VALUES (1, NULL)', 'ERR Invalid foreign key on table p1'],
			['INSERT INTO p2 VALUES (1, 2)', 'ERR Foreign key "1, 2" not found in table "p0"'],
			['SELECT * FROM p2', []],
		]);
	});
});
