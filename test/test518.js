if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '518'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - RIGHT and OUTER JOIN after other joins`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
		alasql('CREATE TABLE customers (id INT, name STRING)');
		alasql("INSERT INTO customers VALUES (1,'Ann'),(2,'Bob')");
		alasql('CREATE TABLE orders (id INT, customer INT, product INT)');
		alasql('INSERT INTO orders VALUES (10,1,100),(11,2,101)');
		alasql('CREATE TABLE products (id INT, title STRING, maker INT)');
		alasql("INSERT INTO products VALUES (100,'pen',7),(101,'cup',8),(102,'hat',8)");
		alasql('CREATE TABLE makers (id INT, label STRING)');
		alasql("INSERT INTO makers VALUES (7,'Acme'),(8,'Bolt'),(9,'Core')");
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	it('A) Three OUTER JOIN tables, the last joined to either of the others', function () {
		var colors = [{name: 'red'}, {name: 'blue'}, {name: 'orange'}];
		var fruits = [{name: 'apple'}, {name: 'grape'}, {name: 'orange'}, {name: 'peaches'}];
		var mascots = [{name: 'redsox'}, {name: 'whitesox'}, {name: 'orange'}, {name: 'peaches'}];
		var res = alasql(
			`SELECT t0.name t0n, t1.name t1n, t2.name t2n FROM ? t0
			OUTER JOIN ? t1 ON t1.name = t0.name
			OUTER JOIN ? t2 ON t2.name = t0.name OR t2.name = t1.name`,
			[colors, fruits, mascots]
		);
		assert.deepStrictEqual(res, [
			{t0n: 'red', t1n: undefined, t2n: undefined},
			{t0n: 'blue', t1n: undefined, t2n: undefined},
			{t0n: 'orange', t1n: 'orange', t2n: 'orange'},
			{t0n: undefined, t1n: 'apple', t2n: undefined},
			{t0n: undefined, t1n: 'grape', t2n: undefined},
			{t0n: undefined, t1n: 'peaches', t2n: 'peaches'},
			{t0n: undefined, t1n: undefined, t2n: 'redsox'},
			{t0n: undefined, t1n: undefined, t2n: 'whitesox'},
		]);
	});

	['INNER', 'LEFT'].forEach(function (first) {
		['RIGHT', 'FULL OUTER'].forEach(function (second) {
			it(`B) ${first} JOIN, then ${second} JOIN`, function () {
				var res = alasql(
					`SELECT c.name, o.id AS oid, p.title FROM customers c
					${first} JOIN orders o ON o.customer = c.id
					${second} JOIN products p ON p.id = o.product`
				);
				assert.deepStrictEqual(res, [
					{name: 'Ann', oid: 10, title: 'pen'},
					{name: 'Bob', oid: 11, title: 'cup'},
					{name: undefined, oid: undefined, title: 'hat'},
				]);
			});
		});
	});

	it('C) Four tables, with a row that only the last one has', function () {
		var res = alasql(
			`SELECT c.name, o.id AS oid, p.title, m.label FROM customers c
			JOIN orders o ON o.customer = c.id
			RIGHT JOIN products p ON p.id = o.product
			RIGHT JOIN makers m ON m.id = p.maker`
		);
		assert.deepStrictEqual(res, [
			{name: 'Ann', oid: 10, title: 'pen', label: 'Acme'},
			{name: 'Bob', oid: 11, title: 'cup', label: 'Bolt'},
			{name: undefined, oid: undefined, title: 'hat', label: 'Bolt'},
			{name: undefined, oid: undefined, title: undefined, label: 'Core'},
		]);
	});

	it('D) Four tables, INNER and LEFT before the RIGHT JOIN', function () {
		var res = alasql(
			`SELECT c.name, o.id AS oid, p.title, m.label FROM customers c
			JOIN orders o ON o.customer = c.id
			LEFT JOIN products p ON p.id = o.product
			RIGHT JOIN makers m ON m.id = p.maker`
		);
		assert.deepStrictEqual(res, [
			{name: 'Ann', oid: 10, title: 'pen', label: 'Acme'},
			{name: 'Bob', oid: 11, title: 'cup', label: 'Bolt'},
			{name: undefined, oid: undefined, title: undefined, label: 'Core'},
		]);
	});

	it('E) Tables listed in FROM before the RIGHT JOIN', function () {
		var res = alasql(
			`SELECT c.name, o.id AS oid, p.title FROM customers c, orders o
			RIGHT JOIN products p ON p.id = o.product AND o.customer = c.id`
		);
		assert.deepStrictEqual(res, [
			{name: 'Ann', oid: 10, title: 'pen'},
			{name: 'Bob', oid: 11, title: 'cup'},
			{name: undefined, oid: undefined, title: 'hat'},
		]);
	});

	it('F) An unmatched row is not counted in the group of another row', function () {
		var res = alasql(
			`SELECT c.name, COUNT(*) AS cnt FROM customers c
			JOIN orders o ON o.customer = c.id
			RIGHT JOIN products p ON p.id = o.product
			GROUP BY c.name`
		);
		assert.deepStrictEqual(res, [
			{name: 'Ann', cnt: 1},
			{name: 'Bob', cnt: 1},
			{name: undefined, cnt: 1},
		]);
	});
});
