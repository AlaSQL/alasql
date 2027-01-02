if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3167';

describe(`Test ${testId} - set operations look rows up by a key, with the results of today`, function () {
	const early = new Date(1000);
	const late = new Date(2000);

	// [UNION, EXCEPT, INTERSECT] of two parameters
	const setOperations = (left, right) =>
		['UNION', 'EXCEPT', 'INTERSECT'].map(op =>
			alasql(`SELECT * FROM ? ${op} SELECT * FROM ?`, [left, right])
		);

	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	it("A) 1 and '1' are different rows", function () {
		assert.deepStrictEqual(setOperations([{a: 1}, {a: '1'}], [{a: '1'}]), [
			[{a: '1'}, {a: 1}],
			[{a: 1}],
			[{a: '1'}],
		]);
	});

	it("B) NULL and 'null' are different rows", function () {
		assert.deepStrictEqual(setOperations([{a: null}, {a: 'null'}], [{a: 'null'}]), [
			[{a: 'null'}, {a: null}],
			[{a: null}],
			[{a: 'null'}],
		]);
	});

	it('C) NaN is not the same as NaN', function () {
		assert.deepStrictEqual(setOperations([{a: NaN}, {a: 1}], [{a: NaN}]), [
			[{a: NaN}, {a: NaN}, {a: 1}],
			[{a: NaN}, {a: 1}],
			[],
		]);
	});

	it('D) Two dates with different times are the same row', function () {
		assert.deepStrictEqual(setOperations([{a: early}, {a: 1}], [{a: late}]), [
			[{a: late}, {a: 1}],
			[{a: 1}],
			[{a: early}],
		]);
	});

	it('E) A date is the same as {}', function () {
		assert.deepStrictEqual(setOperations([{a: early}, {a: 1}], [{a: {}}]), [
			[{a: {}}, {a: 1}],
			[{a: 1}],
			[{a: early}],
		]);
	});

	it('F) An undefined value on the left matches a missing key on the right', function () {
		const left = [
			{a: 1, u: undefined},
			{a: 2, u: undefined},
		];
		assert.deepStrictEqual(setOperations(left, [{a: 1, q: 5}]), [
			[
				{a: 1, q: 5},
				{a: 2, u: undefined},
			],
			[{a: 2, u: undefined}],
			[{a: 1, u: undefined}],
		]);
	});

	it('G) A missing key on the left does not match an undefined value on the right', function () {
		const left = [
			{a: 1, q: 5},
			{a: 2, q: 5},
		];
		assert.deepStrictEqual(setOperations(left, [{a: 1, u: undefined}]), [
			[
				{a: 1, u: undefined},
				{a: 1, q: 5},
				{a: 2, q: 5},
			],
			[
				{a: 1, q: 5},
				{a: 2, q: 5},
			],
			[],
		]);
	});

	it('H) Rows with the same keys in another order are the same row', function () {
		const left = [
			{a: 1, b: 2},
			{a: 3, b: 4},
		];
		assert.deepStrictEqual(setOperations(left, [{b: 2, a: 1}]), [
			[
				{b: 2, a: 1},
				{a: 3, b: 4},
			],
			[{a: 3, b: 4}],
			[{a: 1, b: 2}],
		]);
	});

	it('I) Text with the characters of the key, numbers of every kind and booleans', function () {
		const left = [
			{a: 'x', b: 'y'},
			{a: 'x1:', b: 'y'},
			{a: 0, b: true},
			{a: 10n, b: false},
			{a: 10, b: false},
		];
		const right = [
			{a: 'x1:y', b: ''},
			{a: -0, b: true},
			{a: 10n, b: false},
			{a: '10', b: false},
		];
		assert.deepStrictEqual(setOperations(left, right), [
			[...right, {a: 'x', b: 'y'}, {a: 'x1:', b: 'y'}, {a: 10, b: false}],
			[
				{a: 'x', b: 'y'},
				{a: 'x1:', b: 'y'},
				{a: 10, b: false},
			],
			[
				{a: 0, b: true},
				{a: 10n, b: false},
			],
		]);
	});

	it('J) Duplicates of the right side of UNION and of the left side of EXCEPT and INTERSECT stay', function () {
		const rows = (...values) => values.map(a => ({a}));
		assert.deepStrictEqual(setOperations(rows(1, 1, 2, 2, 3), rows(2, 2, 4, 4)), [
			rows(2, 2, 4, 4, 1, 3),
			rows(1, 1, 3),
			rows(2, 2),
		]);
	});

	it('K) A chain of three set operations runs from the right', function () {
		const rows = (...values) => values.map(a => ({a}));
		const chain = (first, second, params) =>
			alasql(`SELECT * FROM ? ${first} SELECT * FROM ? ${second} SELECT * FROM ?`, params);
		assert.deepStrictEqual(
			[
				chain('UNION', 'EXCEPT', [rows(1, 2, 2), rows(2, 3, 3), rows(3)]),
				chain('EXCEPT', 'UNION', [rows(1, 2, 2, 5), rows(2, 3, 3), rows(3, 2)]),
				chain('INTERSECT', 'UNION', [rows(1, 2, 2, 5), rows(2, 3, 3), rows(5, 5)]),
			],
			[rows(2, 1), rows(1, 5), rows(2, 2, 5)]
		);
	});

	it('L) Both SELECTs with their own ORDER BY', function () {
		alasql('CREATE TABLE e1 (a INT); INSERT INTO e1 VALUES (1),(2),(3),(4),(2)');
		alasql('CREATE TABLE e2 (a INT); INSERT INTO e2 VALUES (1),(5),(5)');
		const res = ['UNION', 'EXCEPT', 'INTERSECT'].map(op =>
			alasql(`(SELECT a FROM e1 ORDER BY a DESC) ${op} (SELECT a FROM e2 ORDER BY a LIMIT 2)`)
		);
		const rows = (...values) => values.map(a => ({a}));
		assert.deepStrictEqual(res, [rows(1, 5, 4, 3, 2), rows(4, 3, 2, 2), rows(1)]);
	});

	it('M) Tables with columns, with NULL and missing values', function () {
		alasql('CREATE TABLE n1 (a INT, b STRING); CREATE TABLE n2 (a INT, b STRING)');
		alasql("INSERT INTO n1 VALUES (1, 'x'), (2, NULL), (3, 'z'); INSERT INTO n1 (a) VALUES (4)");
		alasql("INSERT INTO n2 VALUES (1, 'x'), (2, NULL); INSERT INTO n2 (a) VALUES (4), (5)");
		const res = ['UNION', 'EXCEPT', 'INTERSECT'].map(op =>
			alasql(`SELECT a, b FROM n1 ${op} SELECT a, b FROM n2`)
		);
		assert.deepStrictEqual(res, [
			[
				{a: 1, b: 'x'},
				{a: 2, b: undefined},
				{a: 4, b: undefined},
				{a: 5, b: undefined},
				{a: 3, b: 'z'},
			],
			[{a: 3, b: 'z'}],
			[
				{a: 1, b: 'x'},
				{a: 2, b: undefined},
				{a: 4, b: undefined},
			],
		]);
	});
});
