if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3387';

describe(`Test ${testId} - NATURAL keeps the type of the join`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
		alasql('CREATE TABLE n1 (a INT, b INT)');
		alasql('INSERT INTO n1 VALUES (1, 1), (2, 2)');
		alasql('CREATE TABLE n2 (a INT, c INT)');
		alasql('INSERT INTO n2 VALUES (1, 9), (3, 7)');
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	it('A) NATURAL LEFT JOIN keeps the rows without a match', function () {
		const expected = [
			{a: 1, b: 1, c: 9},
			{a: 2, b: 2, c: undefined},
		];
		assert.deepStrictEqual(alasql('SELECT * FROM n1 NATURAL LEFT JOIN n2'), expected);
		assert.deepStrictEqual(alasql('SELECT * FROM n1 NATURAL LEFT OUTER JOIN n2'), expected);
	});

	it('B) Every join gives the same rows as with USING', function () {
		[
			'JOIN',
			'INNER JOIN',
			'LEFT JOIN',
			'LEFT OUTER JOIN',
			'RIGHT JOIN',
			'RIGHT OUTER JOIN',
			'OUTER JOIN',
			'FULL OUTER JOIN',
			'SEMI JOIN',
			'ANTI JOIN',
			'CROSS JOIN',
		].forEach(join => {
			assert.deepStrictEqual(
				alasql(`SELECT * FROM n1 NATURAL ${join} n2`),
				alasql(`SELECT * FROM n1 ${join} n2 USING a`),
				join
			);
		});
	});

	it('C) toString() keeps NATURAL and the type of the join', function () {
		const sql = alasql.parse('SELECT * FROM n1 NATURAL LEFT JOIN n2').toString();
		assert.strictEqual(sql, 'SELECT * FROM n1 NATURAL LEFT JOIN n2');
		assert.strictEqual(alasql.parse(sql).toString(), sql);
	});
});
