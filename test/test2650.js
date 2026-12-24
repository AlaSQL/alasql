if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '2650'; // Use the ID of the issue being fixed by this PR

const calls = [];
const took = () => calls.splice(0);

// Each step is a statement, a statement with its params, or a function that gets
// alasql.tables, beside what it gives
function check(steps) {
	steps.forEach(function ([step, expected]) {
		let got;
		try {
			got =
				typeof step === 'function'
					? step(alasql.tables)
					: Array.isArray(step)
						? alasql(step[0], step[1])
						: alasql(step);
		} catch (e) {
			got = 'ERR ' + e.message;
		}
		assert.deepStrictEqual(copy(got), expected, String(step));
	});
}

// The value at the step, as a later step can change the object a step gave
function copy(v) {
	if (Array.isArray(v)) return v.map(copy);
	if (v && typeof v === 'object') {
		return Object.fromEntries(Object.keys(v).map(k => [k, copy(v[k])]));
	}
	return v;
}

/*
	Every value was recorded on main before writeRows, so the tests pin what 4.x gives for the
	rows of INSERT, UPDATE and DELETE, their counts, OUTPUT rows and triggers.
*/
describe(`Test ${testId} - the rows of INSERT, UPDATE and DELETE`, function () {
	let depth = 0;

	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
		alasql.fn.LOG2650 = function (...args) {
			calls.push(args.map(a => (a && typeof a === 'object' ? JSON.parse(JSON.stringify(a)) : a)));
		};
		alasql.fn.NO2650 = function (...args) {
			calls.push(
				['no'].concat(
					args.map(a => (a && typeof a === 'object' ? JSON.parse(JSON.stringify(a)) : a))
				)
			);
			return false;
		};
		alasql.fn.SAME2650 = function () {
			if (depth) return;
			depth++;
			try {
				alasql('INSERT INTO h1 VALUES (100)');
			} finally {
				depth--;
			}
		};
	});

	after(function () {
		alasql.options.nocount = false;
		alasql('use alasql');
		alasql('drop database test' + testId);
		delete alasql.databases.test2650k;
		delete alasql.fn.LOG2650;
		delete alasql.fn.NO2650;
		delete alasql.fn.SAME2650;
		delete alasql.fn.DDL2650;
	});

	it('A) INSERT VALUES with OUTPUT, OR REPLACE and IGNORE', function () {
		check([
			['CREATE TABLE a1 (id INT PRIMARY KEY, u INT UNIQUE, v INT DEFAULT 7)', 1],
			['INSERT INTO a1 VALUES (1, 10, 1), (2, 20, 2)', 2],
			['INSERT INTO a1 (id, u) VALUES (3, 30) OUTPUT *', [{v: 7, id: 3, u: 30}]],
			[
				'INSERT INTO a1 (id, u) VALUES (4, 40) OUTPUT id, inserted.u AS uu, deleted.v, inserted.v + 1 AS w',
				[{id: 4, uu: 40, v: 7, w: undefined}],
			],
			['INSERT IGNORE INTO a1 VALUES (1, 50, 5), (5, 50, 5)', 1],
			['INSERT IGNORE INTO a1 VALUES (1, 60, 6), (6, 60, 6) OUTPUT id', [{id: 6}]],
			['INSERT OR REPLACE INTO a1 VALUES (2, 10, 9) OUTPUT *', 'ERR Record already exists'],
			[
				'INSERT INTO a1 VALUES (1, 70, 7)',
				'ERR Cannot insert record, because it already exists in primary key index',
			],
			[
				'INSERT INTO a1 VALUES (7, 10, 7)',
				'ERR Cannot insert record, because it already exists in unique index',
			],
			[
				[
					'INSERT INTO a1 VALUES ?',
					[
						[
							{id: 8, u: 80},
							{id: 9, u: 90},
						],
					],
				],
				2,
			],
			[['INSERT INTO a1 VALUES ? OUTPUT *', [{id: 10, u: 100}]], [{id: 10, u: 100}]],
			[
				'INSERT INTO a1 (id, u) VALUES (11, (SELECT COUNT(*) FROM a1)), (12, (SELECT MAX(id) FROM a1) * 10)',
				2,
			],
			[
				'SELECT * FROM a1 ORDER BY id',
				[
					{id: 1, u: 10, v: 1},
					{id: 2, u: 20, v: 2},
					{id: 3, u: 30, v: 7},
					{id: 4, u: 40, v: 7},
					{id: 5, u: 50, v: 5},
					{id: 6, u: 60, v: 6},
					{id: 8, u: 80, v: undefined},
					{id: 9, u: 90, v: undefined},
					{id: 10, u: 100, v: undefined},
					{id: 11, u: 9, v: 7},
					{id: 12, u: 110, v: 7},
				],
			],
		]);
	});

	it('B) INSERT SELECT counts and outputs the rows that IGNORE skips', function () {
		check([
			['CREATE TABLE b0 (x INT)', 1],
			['INSERT INTO b0 VALUES (1), (2), (1)', 3],
			['CREATE TABLE b1 (id INT PRIMARY KEY, v INT DEFAULT 5)', 1],
			[
				'INSERT INTO b1 SELECT x AS id FROM b0',
				'ERR Cannot insert record, because it already exists in primary key index',
			],
			['INSERT IGNORE INTO b1 SELECT x AS id FROM b0', 3],
			[
				'INSERT IGNORE INTO b1 SELECT x AS id, 6 AS v FROM b0 OUTPUT *',
				[
					{id: 1, v: 6},
					{id: 2, v: 6},
					{id: 1, v: 6},
				],
			],
			['INSERT INTO b1 SELECT x + 10 AS id FROM b0 WHERE x = 2 OUTPUT id, v', [{id: 12, v: 5}]],
			[
				'INSERT OR REPLACE INTO b1 SELECT x AS id, 9 AS v FROM b0 OUTPUT *',
				[
					{id: 1, v: 9},
					{id: 2, v: 9},
					{id: 1, v: 9},
				],
			],
			[
				'SELECT * FROM b1 ORDER BY id',
				[
					{id: 1, v: 9},
					{id: 2, v: 9},
					{id: 12, v: 5},
				],
			],
		]);
	});

	it('C) INSERT SET', function () {
		check([
			['CREATE TABLE c1 (a INT, b INT DEFAULT 2)', 1],
			['INSERT INTO c1 SET a = 1', 1],
			['INSERT INTO c1 SET a = 3, b = 4 OUTPUT *', [{b: 4, a: 3}]],
			[
				'SELECT * FROM c1',
				[
					{a: 1, b: 2},
					{a: 3, b: 4},
				],
			],
		]);
	});

	it('D) INSERT DEFAULT VALUES skips every rule', function () {
		check([
			[
				'CREATE TABLE d1 (id INT PRIMARY KEY DEFAULT 1, n INT NOT NULL DEFAULT 2, c INT CHECK (c > 0) DEFAULT -1, i INT IDENTITY)',
				1,
			],
			["CREATE TRIGGER d1b BEFORE INSERT ON d1 CALL LOG2650('d1')", 1],
			['INSERT INTO d1 DEFAULT VALUES', 1],
			['INSERT INTO d1 DEFAULT VALUES OUTPUT *', 1],
			[() => took(), []],
			[
				'SELECT * FROM d1',
				[
					{id: 1, n: 2, c: -1, i: undefined},
					{id: 1, n: 2, c: -1, i: undefined},
				],
			],
			[t => t.d1.identities, {i: {value: 1, step: 1}}],
		]);
	});

	it('E) UPDATE with OUTPUT, ON UPDATE and a BEFORE UPDATE trigger that stops a row', function () {
		check([
			['CREATE TABLE e1 (id INT PRIMARY KEY, v INT, w INT ON UPDATE 9)', 1],
			['INSERT INTO e1 VALUES (1, 1, 0), (2, 2, 0), (3, 3, 0)', 3],
			[
				'UPDATE e1 SET v = v * 10 WHERE id < 3 OUTPUT id, deleted.v AS old, inserted.v AS nv, w, inserted.v + 1 AS x',
				[
					{id: 1, old: 1, nv: 10, w: 9, x: undefined},
					{id: 2, old: 2, nv: 20, w: 9, x: undefined},
				],
			],
			['UPDATE e1 SET v = 4 WHERE id = 3 OUTPUT *', [{id: 3, v: 4, w: 9}]],
			['CREATE TRIGGER e1b BEFORE UPDATE ON e1 NO2650', 1],
			['UPDATE e1 SET v = 0', 3],
			[
				() => took(),
				[
					['no', {id: 1, v: 10, w: 9}, {id: 1, v: 0, w: 9}],
					['no', {id: 2, v: 20, w: 9}, {id: 2, v: 0, w: 9}],
					['no', {id: 3, v: 4, w: 9}, {id: 3, v: 0, w: 9}],
				],
			],
			[
				'SELECT * FROM e1 ORDER BY id',
				[
					{id: 1, v: 10, w: 9},
					{id: 2, v: 20, w: 9},
					{id: 3, v: 4, w: 9},
				],
			],
			['DROP TRIGGER e1b', 1],
			['UPDATE e1 SET id = 1 WHERE id = 3', 'ERR Record already exists'],
			['UPDATE e1 SET v = DEFAULT WHERE id = 1 OUTPUT *', [{id: 1, v: undefined, w: 9}]],
		]);
	});

	it('F) DELETE runs AFTER DELETE once every row is gone, and takes a row a trigger kept', function () {
		check([
			['CREATE TABLE f1 (id INT PRIMARY KEY, v INT)', 1],
			['INSERT INTO f1 VALUES (1, 1), (2, 2), (3, 3), (4, 4)', 4],
			["CREATE TRIGGER f1b BEFORE DELETE ON f1 CALL LOG2650('before')", 1],
			["CREATE TRIGGER f1a AFTER DELETE ON f1 CALL LOG2650('after')", 1],
			[
				'DELETE FROM f1 WHERE id < 3 OUTPUT *',
				[
					{id: 1, v: 1},
					{id: 2, v: 2},
				],
			],
			[() => took(), [['before'], ['before'], ['after'], ['after']]],
			['CREATE TRIGGER f1n BEFORE DELETE ON f1 NO2650', 1],
			['DELETE FROM f1 WHERE id = 3 OUTPUT id, inserted.v', [{id: 3, v: 3}]],
			[() => took(), [['before'], ['no', {id: 3, v: 3}], ['after']]],
			['SELECT * FROM f1', [{id: 4, v: 4}]],
			['DELETE FROM f1 OUTPUT *', [{id: 4, v: 4}]],
			[() => took(), []],
			['SELECT * FROM f1', []],
		]);
	});

	it('G) The order and arguments of BEFORE, INSTEAD OF and AFTER triggers', function () {
		check([
			['CREATE TABLE g1 (a INT, b INT)', 1],
			["CREATE TRIGGER g1bi BEFORE INSERT ON g1 CALL LOG2650('bi')", 1],
			['CREATE TRIGGER g1ai AFTER INSERT ON g1 CALL LOG2650()', 1],
			["CREATE TRIGGER g1bu BEFORE UPDATE ON g1 CALL LOG2650('bu')", 1],
			['CREATE TRIGGER g1au AFTER UPDATE ON g1 LOG2650', 1],
			['CREATE TRIGGER g1bd BEFORE DELETE ON g1 LOG2650', 1],
			['INSERT INTO g1 VALUES (1, 2), (3, 4)', 2],
			[() => took(), [['bi'], [{a: 1, b: 2}], ['bi'], [{a: 3, b: 4}]]],
			['UPDATE g1 SET b = 5 WHERE a = 1', 1],
			[
				() => took(),
				[
					['bu'],
					[
						{a: 1, b: 5},
						{a: 1, b: 5},
					],
				],
			],
			['DELETE FROM g1 WHERE a = 3', 1],
			[() => took(), [[{a: 3, b: 4}]]],
			['CREATE TABLE g2 (a INT, b INT)', 1],
			['CREATE TRIGGER g2i INSTEAD OF INSERT ON g2 LOG2650', 1],
			['CREATE TRIGGER g2u INSTEAD OF UPDATE ON g2 LOG2650', 1],
			['CREATE TRIGGER g2d INSTEAD OF DELETE ON g2 LOG2650', 1],
			[() => (alasql.inserted = undefined), undefined],
			['INSERT INTO g2 VALUES (1, 2) OUTPUT *', [{a: 1, b: 2}]],
			[() => took(), [[{a: 1, b: 2}]]],
			['SELECT * FROM g2', []],
			[t => t.g2.data.push({a: 1, b: 2}), 1],
			['UPDATE g2 SET b = 3 OUTPUT *', [{a: 1, b: 2}]],
			[
				() => took(),
				[
					[
						{a: 1, b: 2},
						{a: 1, b: 3},
					],
				],
			],
			['DELETE FROM g2 OUTPUT *', [{a: 1, b: 2}]],
			[() => took(), []],
			['SELECT * FROM g2', []],
			// The INSTEAD OF trigger took the row, and alasql.inserted is as before the INSERT (#3314)
			[() => alasql.inserted, undefined],
		]);
	});

	it('H) Triggers that write to the same table', function () {
		check([
			['CREATE TABLE h1 (a INT)', 1],
			['CREATE TRIGGER h1a AFTER INSERT ON h1 CALL SAME2650()', 1],
			['INSERT INTO h1 VALUES (1), (2)', 2],
			['SELECT * FROM h1', [{a: 1}, {a: 100}, {a: 2}, {a: 100}]],
			['CREATE TABLE h3 (a INT)', 1],
			['INSERT INTO h3 VALUES (1), (2)', 2],
			['CREATE TRIGGER h3a AFTER DELETE ON h3 INSERT INTO h3 VALUES (9)', 1],
			['DELETE FROM h3 WHERE a = 1', 0],
			['SELECT * FROM h3', [{a: 2}, {a: 9}]],
			['CREATE TABLE h4 (a INT)', 1],
			['INSERT INTO h4 VALUES (1), (2)', 2],
			['CREATE TRIGGER h4a AFTER UPDATE ON h4 INSERT INTO h4 VALUES (0)', 1],
			['UPDATE h4 SET a = a + 1', 2],
			['SELECT * FROM h4', [{a: 2}, {a: 3}, {a: 0}, {a: 0}]],
		]);
	});

	it('I) INSERT into a class gives the id of the last row', function () {
		check([
			['CREATE CLASS i1', 1],
			['INSERT INTO i1 VALUES {a: 1}, {a: 2}', 1],
			['INSERT INTO i1 VALUES {a: 3} OUTPUT a', [{a: 3}]],
			['SELECT a FROM i1', [{a: 1}, {a: 2}, {a: 3}]],
		]);
	});

	it('J) nocount', function () {
		check([
			['CREATE TABLE j1 (a INT DEFAULT 1)', 1],
			[() => (alasql.options.nocount = true), true],
			['INSERT INTO j1 VALUES (1)', undefined],
			['INSERT INTO j1 SELECT * FROM j1', undefined],
			['INSERT INTO j1 DEFAULT VALUES', undefined],
			['UPDATE j1 SET a = 2', 3],
			['DELETE FROM j1 WHERE a = 2', 3],
			['DELETE FROM j1', 0],
			[() => (alasql.options.nocount = false), false],
		]);
	});

	it('K) A table without rules, from a ? parameter or Transaction.rollback', function () {
		check([
			[
				() => {
					const rows = [{a: 1, b: 2}];
					return [alasql('INSERT INTO ? VALUES (3, 4)', [rows]), rows];
				},
				[1, [{a: 1, b: 2}, [3, 4]]],
			],
			[
				() => {
					const rows = [
						{a: 1, b: 2},
						{a: 3, b: 4},
					];
					return [alasql('UPDATE ? SET a = 5 WHERE b = 2 OUTPUT *', [rows]), rows];
				},
				[
					[{a: 5, b: 2}],
					[
						{a: 5, b: 2},
						{a: 3, b: 4},
					],
				],
			],
			[
				() => {
					const rows = [
						{a: 1, b: 2},
						{a: 3, b: 4},
					];
					return [alasql('DELETE FROM ? WHERE a = 1 OUTPUT *', [rows]), rows];
				},
				[[{a: 1, b: 2}], [{a: 3, b: 4}]],
			],
			['CREATE DATABASE test2650k', 1],
			['CREATE TABLE test2650k.k1 (id INT PRIMARY KEY, v INT DEFAULT 3)', 1],
			['INSERT INTO test2650k.k1 VALUES (1, 1)', 1],
			[
				() => {
					new alasql.Transaction('test2650k').rollback();
					return typeof alasql.databases.test2650k.tables.k1.insert;
				},
				'undefined',
			],
			['INSERT INTO test2650k.k1 VALUES (1, 2)', 1],
			['INSERT INTO test2650k.k1 (id) SELECT 1 AS id OUTPUT *', [{id: 1}]],
			[
				'UPDATE test2650k.k1 SET v = 4 OUTPUT *',
				[
					{v: 4, id: 1},
					{v: 4, id: 1},
					{id: 1, v: 4},
				],
			],
			['DELETE FROM test2650k.k1 WHERE v = 4', 3],
			['SELECT * FROM test2650k.k1', []],
		]);
	});

	it('L) table.insert, table.update and table.delete for one row', function () {
		check([
			['CREATE TABLE l1 (id INT PRIMARY KEY, v INT)', 1],
			[t => t.l1.insert({id: 1, v: 1}), undefined],
			[t => t.l1.insert({id: 1, v: 2}, false, true), false],
			[t => t.l1.insert({id: 1, v: 3}, true, false), undefined],
			[t => t.l1.update(r => (r.v = 4), 0, {}), undefined],
			['CREATE TRIGGER l1u BEFORE UPDATE ON l1 NO2650', 1],
			[t => t.l1.update(r => (r.v = 5), 0, {}), false],
			['CREATE TRIGGER l1d BEFORE DELETE ON l1 NO2650', 1],
			[t => t.l1.delete(0), false],
			['CREATE TRIGGER l1i BEFORE INSERT ON l1 NO2650', 1],
			[() => (alasql.inserted = undefined), undefined],
			[t => t.l1.insert({id: 2, v: 6}), undefined],
			// The BEFORE trigger stopped the row, and alasql.inserted is as before the insert (#3314)
			[() => alasql.inserted, undefined],
			[
				() => took(),
				[
					['no', {id: 1, v: 4}, {id: 1, v: 5}],
					['no', {id: 1, v: 4}],
					['no', {id: 2, v: 6}],
				],
			],
			['SELECT * FROM l1', [{id: 1, v: 4}]],
		]);
	});

	it('M) Pushed rows stay out of the key index, OR REPLACE takes the row of the last key', function () {
		check([
			['CREATE TABLE m1 (id INT PRIMARY KEY, u INT UNIQUE, v INT)', 1],
			['INSERT INTO m1 VALUES (1, 10, 1), (2, 20, 2)', 2],
			[t => t.m1.data.push({id: 3, u: 30, v: 3}), 3],
			['INSERT INTO m1 VALUES (3, 31, 4)', 1],
			['INSERT OR REPLACE INTO m1 VALUES (1, 20, 5)', 'ERR Record already exists'],
			[
				'SELECT * FROM m1 ORDER BY v',
				[
					{id: 1, u: 10, v: 1},
					{id: 2, u: 20, v: 2},
					{id: 3, u: 30, v: 3},
					{id: 3, u: 31, v: 4},
				],
			],
			['UPDATE m1 SET v = v + 1 WHERE id = 3', 2],
			[
				'SELECT * FROM m1 ORDER BY v',
				[
					{id: 1, u: 10, v: 1},
					{id: 2, u: 20, v: 2},
					{id: 3, u: 30, v: 4},
					{id: 3, u: 31, v: 5},
				],
			],
		]);
	});

	it('N) A trigger that drops and creates the table again mid INSERT', function () {
		check([
			[
				() => {
					let n = 0;
					alasql.fn.DDL2650 = () => {
						if (n++ === 0) {
							alasql('DROP TABLE n1');
							alasql('CREATE TABLE n1 (a INT)');
						}
					};
				},
				undefined,
			],
			['CREATE TABLE n1 (a INT)', 1],
			['CREATE TRIGGER n1a AFTER INSERT ON n1 CALL DDL2650()', 1],
			['INSERT INTO n1 VALUES (1), (2), (3)', 3],
			['SELECT * FROM n1', [{a: 2}, {a: 3}]],
		]);
	});

	it('O) INSERT, UPDATE and DELETE call the insert, update and delete functions of the table', function () {
		check([
			['CREATE TABLE o1 (id INT PRIMARY KEY, v INT)', 1],
			['INSERT INTO o1 VALUES (1, 1), (2, 2)', 2],
			[
				t =>
					['insert', 'update', 'delete'].forEach(k => {
						const f = t.o1[k];
						t.o1[k] = function (...args) {
							calls.push(
								[k].concat(args.filter(a => typeof a !== 'function' && !(a && a.databases)))
							);
							return f.apply(this, args);
						};
					}),
				undefined,
			],
			['INSERT INTO o1 VALUES (3, 3)', 1],
			['INSERT INTO o1 SELECT 4 AS id, 4 AS v', 1],
			['UPDATE o1 SET v = 0 WHERE id < 3', 2],
			['DELETE FROM o1 WHERE id = 2', 1],
			['INSERT OR REPLACE INTO o1 VALUES (1, 5)', 1],
			[
				() => took(),
				[
					['insert', {id: 3, v: 3}, false, false],
					['insert', {id: 4, v: 4}, undefined, undefined],
					['update', 0, []],
					['update', 1, []],
					['delete', 1, []],
					['insert', {id: 1, v: 5}, true, false],
					['update', 0, []],
				],
			],
			[
				'SELECT * FROM o1 ORDER BY id',
				[
					{id: 1, v: 5},
					{id: 3, v: 3},
					{id: 4, v: 4},
				],
			],
		]);
	});

	it('P) A table without update and delete functions writes the rows without rules', function () {
		check([
			['CREATE TABLE p1 (id INT PRIMARY KEY, v INT)', 1],
			['INSERT INTO p1 VALUES (1, 1), (2, 2)', 2],
			["CREATE TRIGGER p1d BEFORE DELETE ON p1 CALL LOG2650('d')", 1],
			[
				t => {
					delete t.p1.update;
					delete t.p1.delete;
				},
				undefined,
			],
			['UPDATE p1 SET id = 1 WHERE id = 2', 1],
			[
				'SELECT * FROM p1',
				[
					{id: 1, v: 1},
					{id: 1, v: 2},
				],
			],
			['DELETE FROM p1 WHERE v = 1', 1],
			[() => took(), []],
			['SELECT * FROM p1', [{id: 1, v: 2}]],
		]);
	});

	it('Q) A copy of a table, with its functions, keeps the rules', function () {
		check([
			['CREATE TABLE q1 (id INT PRIMARY KEY, v INT)', 1],
			['INSERT INTO q1 VALUES (1, 1)', 1],
			[
				t => {
					t.q2 = Object.assign({}, t.q1, {data: t.q1.data.slice()});
				},
				undefined,
			],
			[
				'INSERT INTO q2 VALUES (1, 2)',
				'ERR Cannot insert record, because it already exists in primary key index',
			],
			['INSERT INTO q2 VALUES (2, 2)', 1],
			[
				'SELECT * FROM q2',
				[
					{id: 1, v: 1},
					{id: 2, v: 2},
				],
			],
			['SELECT * FROM q1', [{id: 1, v: 1}]],
		]);
	});
});
