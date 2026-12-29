if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '2885';

describe(`Test ${testId} - A schema change compiles only the statements that read the database again`, function () {
	const a = 'test' + testId + 'a';
	const b = 'test' + testId + 'b';
	const c = 'test' + testId + 'c';
	const classes = ['Select', 'Insert', 'Update', 'Delete'];
	const compile = {};
	let compiles = 0;
	let previousJoinstar;

	// Count the statements that are compiled. A subquery is part of the statement around it
	before(function () {
		let depth = 0;
		classes.forEach(function (name) {
			const original = (compile[name] = alasql.yy[name].prototype.compile);
			alasql.yy[name].prototype.compile = function (...args) {
				if (!depth) compiles++;
				depth++;
				try {
					return original.apply(this, args);
				} finally {
					depth--;
				}
			};
		});
	});

	after(function () {
		classes.forEach(name => (alasql.yy[name].prototype.compile = compile[name]));
	});

	// a is in use. Statements read a.t and b.s, which have the same row, and only test C reads c.r
	beforeEach(function () {
		previousJoinstar = alasql.options.joinstar;
		alasql.options.joinstar = 'overwrite';
		alasql(`create database ${a}; create database ${b}; create database ${c}; use ${a}`);
		alasql('create table t (x int); insert into t values (1)');
		alasql(`create table ${b}.s (x int); insert into ${b}.s values (1)`);
		alasql(`create table ${c}.r (x int)`);
	});

	afterEach(function () {
		alasql.options.joinstar = previousJoinstar;
		alasql('use alasql');
		alasql(`drop database if exists ${a}`);
		alasql(`drop database if exists ${b}`);
		alasql(`drop database if exists ${c}`);
	});

	function compilesOf(fn) {
		const start = compiles;
		fn();
		return compiles - start;
	}

	// Give b.s another column, so that a stale statement gives another result
	function changeS() {
		alasql(`drop table ${b}.s; create table ${b}.s (x int, y int)`);
		alasql(`insert into ${b}.s values (1,2)`);
	}

	// Statements that read a.t and b.s
	const statements = {
		join: `select t.x, s.* from t join ${b}.s on t.x = s.x`,
		'subquery in where': `select * from t where x in (select x from ${b}.s)`,
		'subquery in select': `select x, (select max(x) from ${b}.s) as m from t`,
		'subquery in from': `select * from t, (select * from ${b}.s) as q`,
		'union all': `select x from t union all select x from ${b}.s`,
		'insert select': `insert into t select x from ${b}.s where x > 5`,
		'insert into the other database': `insert into ${b}.s (x) values (5)`,
		'update with a subquery': `update t set x = 1 where x = (select max(x) from ${b}.s)`,
		'delete with a subquery': `delete from t where x > (select max(x) from ${b}.s)`,
	};

	const changes = {
		'create table': d => alasql(`create table ${d}.n (x int)`),
		'drop table': d => alasql(`drop table ${d}.extra`),
		'alter table': d => alasql(`alter table ${d}.extra add column y int`),
		'create view': d => alasql(`create view ${d}.v2 as select * from extra`),
		'create index': d => alasql(`create index i on ${d}.extra (x)`),
		'commit of a transaction': d => new alasql.Transaction(d).commit(),
		'rollback of a transaction': d => new alasql.Transaction(d).rollback(),
		'dbversion++': d => alasql.databases[d].dbversion++,
	};

	it('A) A table that comes and goes in another database compiles nothing again', function () {
		const run = () => alasql(`select * from ${a}.t where x = 1`);
		run();
		const n = compilesOf(function () {
			for (let i = 0; i < 10; i++) {
				assert.deepStrictEqual(run(), [{x: 1}]);
				alasql(`create table ${b}.tmp (x int); drop table ${b}.tmp`);
			}
		});
		assert.strictEqual(n, 0);
	});

	Object.keys(changes).forEach(function (change) {
		it(`B) After ${change} only the statements that read the database are compiled again`, function () {
			alasql(`create table ${b}.extra (x int); create table ${c}.extra (x int)`);
			alasql(`create view v as select * from ${b}.s`);
			const runs = Object.keys(statements).map(name => [name, () => alasql(statements[name])]);
			runs.push(['view', () => alasql('select * from v')]);
			runs.push(['alasql.compile()', alasql.compile(`select * from ${b}.s`)]);
			runs.forEach(([, run]) => run());

			changes[change](c);
			runs.forEach(([name, run]) => assert.strictEqual(compilesOf(run), 0, name + ', other'));
			changes[change](b);
			runs.forEach(([name, run]) => assert.strictEqual(compilesOf(run), 1, name + ', read'));
			runs.forEach(([name, run]) => assert.strictEqual(compilesOf(run), 0, name + ', again'));
		});
	});

	it('C) A statement over several databases sees the change in each of them', function () {
		const sql = `select * from t join ${b}.s using x join ${c}.r using x`;
		alasql(`insert into ${c}.r values (1)`);
		assert.deepStrictEqual(alasql(sql), [{x: 1}]);
		changeS();
		assert.deepStrictEqual(alasql(sql), [{x: 1, y: 2}]);
		alasql(`drop table ${c}.r; create table ${c}.r (x int, z int)`);
		alasql(`insert into ${c}.r values (1,3)`);
		assert.deepStrictEqual(alasql(sql), [{x: 1, y: 2, z: 3}]);
		alasql('drop table t; create table t (x int, w int); insert into t values (1,4)');
		assert.deepStrictEqual(alasql(sql), [{x: 1, w: 4, y: 2, z: 3}]);
	});

	it('D) A view sees a change in the database that its SELECT reads, also through another view', function () {
		alasql(`create view ${b}.v1 as select * from s`);
		alasql(`create view ${c}.v2 as select * from ${b}.v1`);
		const sql = `select * from ${c}.v2`;
		const compiled = alasql.compile(sql);
		assert.deepStrictEqual([alasql(sql), compiled()], [[{x: 1}], [{x: 1}]]);
		changeS();
		assert.deepStrictEqual([alasql(sql), compiled()], [[{x: 1, y: 2}], [{x: 1, y: 2}]]);
		alasql(`drop view ${b}.v1; create view ${b}.v1 as select y from s`);
		assert.deepStrictEqual([alasql(sql), compiled()], [[{y: 2}], [{y: 2}]]);
	});

	// Each of these ends with a database of the same name and the same dbversion
	const replacements = {
		'drop database and create database': () => alasql(`drop database ${b}; create database ${b}`),
		'new alasql.Database()': () => new alasql.Database(b),
		'delete and new alasql.Database()': function () {
			delete alasql.databases[b];
			new alasql.Database(b);
		},
		'alasql.Database()': () => alasql.Database(b),
	};
	Object.keys(replacements).forEach(function (name) {
		it(`E) A database replaced by ${name} is another database`, function () {
			const sql = `select * from ${b}.s`;
			const compiled = alasql.compile(sql);
			alasql(`create view v as ${sql}`);
			const run = () => [alasql(sql), compiled(), alasql('select * from v')];
			assert.deepStrictEqual(run(), [[{x: 1}], [{x: 1}], [{x: 1}]]);
			replacements[name]();
			alasql(`create table ${b}.s (x int, y int); insert into ${b}.s values (1,2)`);
			assert.deepStrictEqual(run(), [[{x: 1, y: 2}], [{x: 1, y: 2}], [{x: 1, y: 2}]]);
		});
	});

	it('F) A statement that reads a dropped database fails, and works again with a new one', function () {
		const sql = `select * from ${b}.s`;
		const compiled = alasql.compile(sql);
		alasql(sql);
		alasql(`drop database ${b}`);
		assert.throws(() => alasql(sql));
		assert.throws(() => compiled());
		alasql(`create database ${b}`);
		assert.throws(() => alasql(sql));
		assert.throws(() => compiled());
		alasql(`create table ${b}.s (y int); insert into ${b}.s values (3)`);
		assert.deepStrictEqual([alasql(sql), compiled()], [[{y: 3}], [{y: 3}]]);
	});

	it('G) A statement of alasql.compile() belongs to its database, whichever is in use', function () {
		const compiled = alasql.compile('select * from s', b);
		assert.deepStrictEqual(compiled(), [{x: 1}]);
		alasql(`use ${c}`);
		changeS();
		assert.deepStrictEqual(compiled(), [{x: 1, y: 2}]);
		assert.strictEqual(compilesOf(compiled), 0);
	});

	it('H) dbversion++ of the database in use compiles each of its statements again', function () {
		const runs = ['select 1 as x', `select * from ${b}.s`].map(sql => () => alasql(sql));
		runs.forEach(run => run());
		alasql.databases[a].dbversion++;
		runs.forEach(run => assert.strictEqual(compilesOf(run), 1));
	});

	it('I) DROP DATABASE compiles every statement again, CREATE DATABASE none', function () {
		const run = () => alasql('select * from t');
		run();
		alasql(`create database ${c}2`);
		assert.strictEqual(compilesOf(run), 0);
		alasql(`drop database ${c}2`);
		assert.strictEqual(compilesOf(run), 1);
	});
});
