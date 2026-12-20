if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3166';

describe(`Test ${testId} - GROUP_CONCAT sorts by the expressions of its ORDER BY`, function () {
	const people = [
		{name: 'ann', age: 30, team: 'x'},
		{name: 'bob', age: 20, team: 'y'},
		{name: 'cid', age: 25, team: 'x'},
		{name: 'dan', age: 20, team: 'y'},
	];

	const concat = (inside, data = people) =>
		alasql(`SELECT VALUE GROUP_CONCAT(${inside}) FROM ?`, [data]);

	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	it('A) ORDER BY another column', function () {
		assert.deepStrictEqual(concat('name ORDER BY age'), 'bob,dan,cid,ann');
	});

	it('B) DESC, with ties kept in row order', function () {
		assert.deepStrictEqual(concat('name ORDER BY age DESC'), 'ann,cid,bob,dan');
	});

	it('C) Two ORDER BY items', function () {
		assert.deepStrictEqual(concat('name ORDER BY age, name DESC'), 'dan,bob,cid,ann');
		assert.deepStrictEqual(concat('name ORDER BY team DESC, age DESC'), 'bob,dan,ann,cid');
	});

	it('D) ORDER BY an expression', function () {
		assert.deepStrictEqual(concat('name ORDER BY 0 - age'), 'ann,cid,bob,dan');
	});

	it('E) ORDER BY the value itself stays as it was', function () {
		assert.deepStrictEqual(concat('name ORDER BY name'), 'ann,bob,cid,dan');
		assert.deepStrictEqual(concat('name ORDER BY name DESC'), 'dan,cid,bob,ann');
		assert.deepStrictEqual(concat('age ORDER BY age DESC'), '30,25,20,20');
	});

	it('F) ORDER BY 1 is the value itself', function () {
		assert.deepStrictEqual(concat('age ORDER BY 1'), '20,20,25,30');
		assert.deepStrictEqual(concat('name ORDER BY 1 DESC'), 'dan,cid,bob,ann');
	});

	it('G) A number that is no argument of the aggregate is an error', function () {
		assert.throws(() => concat('name ORDER BY 2'), /ORDER BY 2/);
		assert.throws(() => concat('name ORDER BY 0'), /ORDER BY 0/);
	});

	it('H) NULL keys are last in both directions, and first with NULLS FIRST', function () {
		const data = [
			{name: 'ann', age: 30},
			{name: 'bob', age: null},
			{name: 'cid', age: 25},
			{name: 'dan'},
		];
		assert.deepStrictEqual(concat('name ORDER BY age', data), 'cid,ann,bob,dan');
		assert.deepStrictEqual(concat('name ORDER BY age DESC', data), 'ann,cid,bob,dan');
		assert.deepStrictEqual(concat('name ORDER BY age NULLS FIRST', data), 'bob,dan,cid,ann');
		assert.deepStrictEqual(concat('name ORDER BY age DESC NULLS LAST', data), 'ann,cid,bob,dan');
	});

	it('I) A NULL value is left out, whatever its key', function () {
		const data = [
			{name: 'ann', age: 3},
			{name: null, age: 1},
			{name: 'cid', age: 2},
		];
		assert.deepStrictEqual(concat('name ORDER BY age', data), 'cid,ann');
	});

	it('J) COLLATE NOCASE', function () {
		const data = [
			{name: 'ann', nick: 'b'},
			{name: 'bob', nick: 'C'},
			{name: 'cid', nick: 'a'},
			{name: 'dan', nick: 'B'},
		];
		assert.deepStrictEqual(concat('name ORDER BY nick COLLATE NOCASE', data), 'cid,ann,dan,bob');
		assert.deepStrictEqual(
			concat('name ORDER BY nick COLLATE NOCASE DESC', data),
			'bob,ann,dan,cid'
		);
	});

	it('K) SEPARATOR', function () {
		assert.deepStrictEqual(
			concat("name ORDER BY age DESC SEPARATOR ' < '"),
			'ann < cid < bob < dan'
		);
	});

	it('L) DISTINCT keeps the first row of each value, with its keys', function () {
		const data = [
			{team: 'x', age: 30},
			{team: 'y', age: 20},
			{team: 'x', age: 10},
			{team: 'z', age: 25},
		];
		assert.deepStrictEqual(concat('DISTINCT team ORDER BY age', data), 'y,z,x');
		assert.deepStrictEqual(concat('DISTINCT team ORDER BY team DESC', data), 'z,y,x');
	});

	it('M) GROUP BY with several groups', function () {
		const res = alasql(
			'SELECT team, GROUP_CONCAT(name ORDER BY age DESC) AS names, GROUP_CONCAT(age ORDER BY name DESC) AS ages ' +
				'FROM ? GROUP BY team ORDER BY team',
			[people]
		);
		assert.deepStrictEqual(res, [
			{team: 'x', names: 'ann,cid', ages: '25,30'},
			{team: 'y', names: 'bob,dan', ages: '20,20'},
		]);
	});

	it('N) Two aggregates that differ only in the ORDER BY expression do not share one result', function () {
		const res = alasql(
			'SELECT GROUP_CONCAT(name ORDER BY age) AS a, GROUP_CONCAT(name ORDER BY name DESC) AS b, GROUP_CONCAT(name) AS c FROM ?',
			[people]
		);
		assert.deepStrictEqual(res, [
			{a: 'bob,dan,cid,ann', b: 'dan,cid,bob,ann', c: 'ann,bob,cid,dan'},
		]);
	});

	it('O) ORDER BY a column of a table with columns, in a join', function () {
		alasql('CREATE TABLE person (id INT, name STRING)');
		alasql('CREATE TABLE score (person INT, points INT)');
		alasql("INSERT INTO person VALUES (1, 'ann'), (2, 'bob'), (3, 'cid')");
		alasql('INSERT INTO score VALUES (1, 5), (2, 9), (3, 7)');
		const res = alasql(
			'SELECT VALUE GROUP_CONCAT(person.name ORDER BY score.points DESC) ' +
				'FROM person JOIN score ON score.person = person.id'
		);
		assert.deepStrictEqual(res, 'bob,cid,ann');
	});

	it('P) A direct call with five arguments sorts by the value', function () {
		const run = (values, separator, direction) => {
			let s = alasql.aggr.GROUP_CONCAT(values[0], undefined, 1, separator, direction);
			for (const v of values.slice(1)) s = alasql.aggr.GROUP_CONCAT(v, s, 2, separator, direction);
			return alasql.aggr.GROUP_CONCAT(undefined, s, 3, separator, direction);
		};
		assert.deepStrictEqual(
			[
				run(['b', null, 'c', 'a']),
				run(['b', null, 'c', 'a'], ';'),
				run(['b', null, 'c', 'a'], undefined, 'ASC'),
				run(['b', null, 'c', 'a'], '-', 'DESC'),
				run([10, 9, 100], undefined, 'ASC'),
				run([null, null]),
			],
			['b,c,a', 'b;c;a', 'a,b,c', 'c-b-a', '9,10,100', undefined]
		);
	});
});
