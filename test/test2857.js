if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '2857'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - a subquery without FROM reads a bare column of the outer query`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
		alasql('create table t1 (a int, s string)');
		alasql('insert into t1 values (1, "x"), (2, "y"), (3, null)');
		alasql('create table t2 (a int, b int)');
		alasql('insert into t2 values (2, 20), (3, 30)');
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	it('A) In the select list, alone and in an expression', function () {
		assert.deepStrictEqual(alasql('select a, (select a + 1) as x from t1'), [
			{a: 1, x: 2},
			{a: 2, x: 3},
			{a: 3, x: 4},
		]);
		assert.deepStrictEqual(alasql('select (select a) as x from t1'), [{x: 1}, {x: 2}, {x: 3}]);
		assert.deepStrictEqual(alasql('select (select t1.a) as x from t1'), [{x: 1}, {x: 2}, {x: 3}]);
		assert.deepStrictEqual(alasql('select (select upper(s)) as x from t1 where a < 3'), [
			{x: 'X'},
			{x: 'Y'},
		]);
	});

	it('B) In WHERE: scalar, IN, EXISTS, ANY and ALL', function () {
		assert.deepStrictEqual(alasql('select a from t1 where (select a) = 2'), [{a: 2}]);
		assert.deepStrictEqual(alasql('select a from t1 where 2 in (select a)'), [{a: 2}]);
		assert.deepStrictEqual(alasql('select a from t1 where 2 not in (select a)'), [{a: 1}, {a: 3}]);
		assert.deepStrictEqual(alasql('select a from t1 where exists (select 1 where a = 2)'), [
			{a: 2},
		]);
		assert.deepStrictEqual(alasql('select a from t1 where 2 = any (select a)'), [{a: 2}]);
		assert.deepStrictEqual(alasql('select a from t1 where 2 > all (select a)'), [{a: 1}]);
	});

	it('C) In a grouped query, HAVING and ORDER BY', function () {
		assert.deepStrictEqual(alasql('select a, (select a + 1) as x from t1 group by a'), [
			{a: 1, x: 2},
			{a: 2, x: 3},
			{a: 3, x: 4},
		]);
		assert.deepStrictEqual(
			alasql('select a, count(*) as n from t1 group by a having (select a) > 1'),
			[
				{a: 2, n: 1},
				{a: 3, n: 1},
			]
		);
		assert.deepStrictEqual(alasql('select a from t1 order by (select 0 - a)'), [
			{a: 3},
			{a: 2},
			{a: 1},
		]);
	});

	it('D) With a join in the outer query', function () {
		const join = ' from t1 left join t2 on t1.a = t2.a';
		assert.deepStrictEqual(alasql('select t1.a, (select b + 1) as x' + join), [
			{a: 1, x: undefined},
			{a: 2, x: 21},
			{a: 3, x: 31},
		]);
		// a is in both tables, as in a plain expression of the outer query
		assert.throws(() => alasql('select (select a + 1) as x' + join), /exists in two source tables/);
		assert.throws(() => alasql('select (select a) as x' + join), /exists in two source tables/);
	});

	it('E) When the outer source has no column definitions', function () {
		assert.deepStrictEqual(alasql('select (select k + 1) as x from ?', [[{k: 1}, {k: 5}]]), [
			{x: 2},
			{x: 6},
		]);
		assert.deepStrictEqual(alasql('select (select d.a * 2) as x from (select a from t1) d'), [
			{x: 2},
			{x: 4},
			{x: 6},
		]);
		assert.deepStrictEqual(alasql('select (select a * 2) as x from (select a from t1) d'), [
			{x: 2},
			{x: 4},
			{x: 6},
		]);
		assert.deepStrictEqual(
			alasql('select (select k + m) as x from ? p join ? q on p.i = q.i', [
				[{i: 1, k: 1}],
				[{i: 1, m: 5}],
			]),
			[{x: 6}]
		);
	});

	it('F) Nested, in a UNION and with FROM DUAL', function () {
		const expected = [{x: 2}, {x: 3}, {x: 4}];
		assert.deepStrictEqual(alasql('select (select (select a + 1)) as x from t1'), expected);
		assert.deepStrictEqual(
			alasql('select (select a + 1 union select a + 1) as x from t1'),
			expected
		);
		assert.deepStrictEqual(alasql('select (select a + 1 from dual) as x from t1'), expected);
	});

	it('G) An aggregate of an outer column is an error and not a value per row', function () {
		const text = /Cannot aggregate column "a" of an outer query in a subquery without FROM/;
		assert.throws(() => alasql('select (select sum(a)) as s from t1'), text);
		assert.throws(() => alasql('select (select max(a + 1)) as s from t1'), text);
		// without a column it still works
		assert.deepStrictEqual(alasql('select (select sum(4)) as s from t1 where a = 1'), [{s: 4}]);
		assert.deepStrictEqual(alasql('select (select count(*)) as n from t1 where a = 1'), [{n: 1}]);
	});
});
