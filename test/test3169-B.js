if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3169-B'; // Use the ID of the issue being fixed by this PR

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

// table.schema with each parsed expression written as SQL
function schemaOf(table) {
	const schema = table.schema;
	const sql = e => e && e.toString();
	const withExpression = entry => Object.assign({}, entry, {expression: sql(entry.expression)});
	return {
		tableid: schema.tableid,
		columns: schema.columns,
		pk: schema.pk,
		uniques: schema.uniques.map(u =>
			Object.assign({}, u, {
				expressions: u.expressions && u.expressions.map(x => sql(x.expression)),
			})
		),
		foreignKeys: schema.foreignKeys,
		checks: schema.checks.map(withExpression),
		defaults: schema.defaults && schema.defaults.map(withExpression),
		onupdate: schema.onupdate && schema.onupdate.map(withExpression),
		identity: schema.identity,
		triggers: schema.triggers.map(t => Object.assign({}, t, {statement: sql(t.statement)})),
	};
}

describe(`Test ${testId} - table.schema holds the definition of a table as data`, function () {
	before(function () {
		alasql('create database test3169b');
		alasql('use test3169b');
		alasql.fn.LOG3169B = function () {};
	});

	after(function () {
		alasql('drop database test3169b');
		delete alasql.fn.LOG3169B;
	});

	it('A) Columns, keys, checks, foreign keys, defaults, ON UPDATE and identity as data', function () {
		check([
			['CREATE TABLE p0 (id INT PRIMARY KEY, k INT)', 1],
			[
				'CREATE TABLE a1 (id INT IDENTITY(5,2) PRIMARY KEY, u STRING(10) UNIQUE NOT NULL, c INT CHECK (c > 0) DEFAULT 5, r INT REFERENCES p0(id), m INT ON UPDATE 7, s SERIAL)',
				1,
			],
			[
				t => schemaOf(t.a1),
				{
					tableid: 'a1',
					columns: [
						{
							columnid: 'id',
							dbtypeid: 'INT',
							dbsize: undefined,
							dbprecision: undefined,
							notnull: undefined,
						},
						{columnid: 'u', dbtypeid: 'STRING', dbsize: 10, dbprecision: undefined, notnull: true},
						{
							columnid: 'c',
							dbtypeid: 'INT',
							dbsize: undefined,
							dbprecision: undefined,
							notnull: undefined,
						},
						{
							columnid: 'r',
							dbtypeid: 'INT',
							dbsize: undefined,
							dbprecision: undefined,
							notnull: undefined,
						},
						{
							columnid: 'm',
							dbtypeid: 'INT',
							dbsize: undefined,
							dbprecision: undefined,
							notnull: undefined,
						},
						{
							columnid: 's',
							dbtypeid: 'SERIAL',
							dbsize: undefined,
							dbprecision: undefined,
							notnull: undefined,
						},
					],
					pk: {columns: ['id'], prefixes: [undefined], name: undefined},
					uniques: [{columns: ['u'], expressions: null, name: undefined, column: 'u'}],
					foreignKeys: [
						{
							order: 1,
							columns: ['r'],
							table: {databaseid: 'test3169b', tableid: 'p0'},
							refColumns: ['id'],
							name: undefined,
							column: 'r',
						},
					],
					checks: [{order: 0, name: undefined, expression: 'c > 0', column: 'c'}],
					defaults: [{columnid: 'c', expression: '5'}],
					onupdate: [{columnid: 'm', expression: '7'}],
					identity: [
						{columnid: 'id', seed: 5, step: 2},
						{columnid: 's', seed: 1, step: 1},
					],
					triggers: [],
				},
			],
			[
				'CREATE TABLE a2 (a NUMBER(10, 2), b STRING, CONSTRAINT uq1 UNIQUE (ROUND(a)), UNIQUE (a, b), CONSTRAINT ck1 CHECK (a < 9), CONSTRAINT fk1 FOREIGN KEY (a, b) REFERENCES p0(id, k), PRIMARY KEY (a, b(3)))',
				1,
			],
			[
				t => schemaOf(t.a2),
				{
					tableid: 'a2',
					columns: [
						{columnid: 'a', dbtypeid: 'NUMBER', dbsize: 10, dbprecision: 2, notnull: undefined},
						{
							columnid: 'b',
							dbtypeid: 'STRING',
							dbsize: undefined,
							dbprecision: undefined,
							notnull: undefined,
						},
					],
					pk: {columns: ['a', 'b'], prefixes: [undefined, 3], name: undefined},
					uniques: [
						{columns: [null], expressions: ['ROUND(a)'], name: 'uq1'},
						{columns: ['a', 'b'], expressions: ['a', 'b'], name: undefined},
					],
					foreignKeys: [
						{
							order: 1,
							columns: ['a', 'b'],
							table: {databaseid: 'test3169b', tableid: 'p0'},
							refColumns: ['id', 'k'],
							name: 'fk1',
						},
					],
					checks: [{order: 0, name: 'ck1', expression: 'a < 9'}],
					defaults: [],
					onupdate: [],
					identity: [],
					triggers: [],
				},
			],
			['CREATE TABLE a3 (a INT, FOREIGN KEY (a) REFERENCES p0)', 1],
			[
				t => schemaOf(t.a3),
				{
					tableid: 'a3',
					columns: [
						{
							columnid: 'a',
							dbtypeid: 'INT',
							dbsize: undefined,
							dbprecision: undefined,
							notnull: undefined,
						},
					],
					pk: null,
					uniques: [],
					foreignKeys: [
						{
							order: 0,
							columns: ['a'],
							table: {databaseid: 'test3169b', tableid: 'p0'},
							refColumns: ['id'],
							name: undefined,
						},
					],
					checks: [],
					defaults: [],
					onupdate: [],
					identity: [],
					triggers: [],
				},
			],
		]);
	});

	it('B) The schema is not enumerable, so JSON and the storage engines see the table as before', function () {
		check([
			['CREATE TABLE b1 (a INT PRIMARY KEY)', 1],
			[t => Object.keys(t.b1).includes('schema'), false],
			[t => 'schema' in JSON.parse(JSON.stringify(t.b1)), false],
			[
				t => Object.keys(t.b1.schema),
				[
					'tableid',
					'columns',
					'pk',
					'uniques',
					'foreignKeys',
					'checks',
					'defaults',
					'onupdate',
					'identity',
					'triggers',
				],
			],
		]);
	});

	it('C) ALTER TABLE changes the columns of the schema, and leaves out the rules as 4.x does', function () {
		check([
			['CREATE TABLE c1 (a INT PRIMARY KEY, b INT DEFAULT 1, c INT)', 1],
			['ALTER TABLE c1 ADD COLUMN d INT NOT NULL DEFAULT 5', 1],
			['ALTER TABLE c1 RENAME COLUMN a TO x', 0],
			['ALTER TABLE c1 MODIFY COLUMN b STRING NOT NULL', 1],
			['ALTER TABLE c1 DROP COLUMN c', 0],
			[
				t => schemaOf(t.c1),
				{
					tableid: 'c1',
					columns: [
						{
							columnid: 'x',
							dbtypeid: 'INT',
							dbsize: undefined,
							dbprecision: undefined,
							notnull: undefined,
						},
						{
							columnid: 'b',
							dbtypeid: 'STRING',
							dbsize: undefined,
							dbprecision: undefined,
							notnull: undefined,
						},
						{
							columnid: 'd',
							dbtypeid: 'INT',
							dbsize: undefined,
							dbprecision: undefined,
							notnull: undefined,
						},
					],
					pk: {columns: ['a'], prefixes: [undefined], name: undefined},
					uniques: [],
					foreignKeys: [],
					checks: [],
					defaults: [{columnid: 'b', expression: '1'}],
					onupdate: [],
					identity: [],
					triggers: [],
				},
			],
			['ALTER TABLE c1 RENAME TO c2', 1],
			[t => t.c2.schema.tableid, 'c1'],
		]);
	});

	it('D) CREATE UNIQUE INDEX adds a unique key, and DROP INDEX keeps it as 4.x does', function () {
		check([
			['CREATE TABLE d1 (a INT, b INT)', 1],
			['CREATE UNIQUE INDEX di1 ON d1 (a, b)', 1],
			['CREATE INDEX di2 ON d1 (b)', 1],
			['DROP INDEX di1', 1],
			[
				t => schemaOf(t.d1).uniques,
				[{columns: ['a', 'b'], expressions: ['a', 'b'], name: 'di1', index: true}],
			],
		]);
	});

	it('E) CREATE and DROP TRIGGER', function () {
		check([
			['CREATE TABLE e1 (a INT)', 1],
			['CREATE TABLE e2 (a INT)', 1],
			['CREATE TRIGGER et1 BEFORE INSERT ON e1 CALL LOG3169B()', 1],
			['CREATE TRIGGER et2 AFTER UPDATE ON e1 INSERT INTO e2 VALUES (1)', 1],
			['CREATE TRIGGER et1 BEFORE INSERT ON e1 CALL LOG3169B(1)', 1],
			[
				t => schemaOf(t.e1).triggers,
				[
					{
						name: 'et1',
						when: 'BEFORE',
						action: 'INSERT',
						statement: 'LOG3169B(1)',
						funcid: undefined,
					},
					{
						name: 'et2',
						when: 'AFTER',
						action: 'UPDATE',
						statement: 'INSERT INTO e2 VALUES (1)',
						funcid: undefined,
					},
				],
			],
			['DROP TRIGGER et1', 1],
			[
				t => schemaOf(t.e1).triggers,
				[
					{
						name: 'et2',
						when: 'AFTER',
						action: 'UPDATE',
						statement: 'INSERT INTO e2 VALUES (1)',
						funcid: undefined,
					},
				],
			],
		]);
	});

	it('F) A CREATE TABLE that throws leaves no table, so the next one has only its own schema', function () {
		check([
			['CREATE TABLE f0 (x INT)', 1],
			[
				'CREATE TABLE f1 (a INT PRIMARY KEY DEFAULT 1, b INT CHECK (b > 0), c INT REFERENCES f0, d INT DEFAULT 2)',
				'ERR FOREIGN KEY allowed only to tables with PRIMARY KEYs',
			],
			[t => t.f1, undefined],
			['CREATE TABLE f1 (a INT PRIMARY KEY, b INT CHECK (b > 0))', 1],
			[
				t => schemaOf(t.f1),
				{
					tableid: 'f1',
					columns: [
						{
							columnid: 'a',
							dbtypeid: 'INT',
							dbsize: undefined,
							dbprecision: undefined,
							notnull: undefined,
						},
						{
							columnid: 'b',
							dbtypeid: 'INT',
							dbsize: undefined,
							dbprecision: undefined,
							notnull: undefined,
						},
					],
					pk: {columns: ['a'], prefixes: [undefined], name: undefined},
					uniques: [],
					foreignKeys: [],
					checks: [{order: 0, name: undefined, expression: 'b > 0', column: 'b'}],
					defaults: [],
					onupdate: [],
					identity: [],
					triggers: [],
				},
			],
		]);
	});
});
