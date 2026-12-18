if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '2649'; // OUTPUT ... INTO and expressions in OUTPUT

describe(`Test ${testId} - OUTPUT with INTO and expressions`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	beforeEach(function () {
		alasql('drop table if exists t; drop table if exists log');
		alasql('create table t (a int); create table log (a int)');
	});

	it('A) INSERT VALUES ... OUTPUT INTO a table', function () {
		var res = alasql('insert into t values (3), (4) output inserted.a into log');
		assert.deepStrictEqual(res, [{a: 3}, {a: 4}]);
		assert.deepStrictEqual(alasql('select * from log'), [{a: 3}, {a: 4}]);
	});

	it('B) INSERT SELECT ... OUTPUT INTO a table with a column list', function () {
		alasql('create table log2 (x int)');
		var res = alasql('insert into t select 5 as a output inserted.a into log2 (x)');
		assert.deepStrictEqual(res, [{a: 5}]);
		assert.deepStrictEqual(alasql('select * from log2'), [{x: 5}]);
		alasql('drop table log2');
	});

	it('C) DELETE ... OUTPUT INTO a variable', function () {
		alasql('insert into t values (1), (2)');
		var res = alasql('delete from t where a = 1 output deleted.a into @v');
		assert.deepStrictEqual(res, [{a: 1}]);
		assert.deepStrictEqual(alasql.vars.v, [{a: 1}]);
	});

	it('D) UPDATE ... OUTPUT INTO a table', function () {
		alasql('insert into t values (1), (2)');
		var res = alasql('update t set a = a * 10 where a = 2 output deleted.a into log');
		assert.deepStrictEqual(res, [{a: 2}]);
		res[0].a = 99;
		assert.deepStrictEqual(alasql('select * from log'), [{a: 2}]);
	});

	it('E) An expression in OUTPUT of INSERT', function () {
		var res = alasql('insert into t values (5) output inserted.a + 1 as b');
		assert.deepStrictEqual(res, [{b: 6}]);
	});

	it('F) Expressions over INSERTED and DELETED in OUTPUT of UPDATE', function () {
		alasql('insert into t values (5)');
		var res = alasql(
			'update t set a = a * 10 output deleted.a as old, inserted.a - deleted.a as diff'
		);
		assert.deepStrictEqual(res, [{old: 5, diff: 45}]);
	});

	it('G) An expression in OUTPUT of DELETE and of INSERT SELECT', function () {
		var res = [];
		res.push(alasql('insert into t select 7 as a output inserted.a * 2 as d'));
		res.push(alasql('delete from t output deleted.a % 4 as m'));
		assert.deepStrictEqual(res, [[{d: 14}], [{m: 3}]]);
	});

	it('H) A missing INTO table is an error before the target table changes', function () {
		alasql('insert into t values (1)');
		var sqls = [
			'insert into t values (2) output inserted.a into nosuch',
			'insert into t select 2 as a output inserted.a into nosuch',
			'update t set a = 2 output inserted.a into nosuch',
			'delete from t output deleted.a into nosuch',
			'delete from t where a = 1 output deleted.a into nosuch',
		];
		sqls.forEach(function (sql) {
			assert.throws(() => alasql(sql), /nosuch/);
		});
		// The same after the table was there when the statement was first run
		alasql('create table nosuch (a int)');
		alasql('delete from t where a = 5 output deleted.a into nosuch');
		alasql('drop table nosuch');
		assert.throws(() => alasql('delete from t where a = 1 output deleted.a into nosuch'), /nosuch/);
		assert.deepStrictEqual(alasql('select * from t'), [{a: 1}]);
	});
});
