if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
	var fs = require('fs');
}

describe('Test 3238 - APPLY over a SELECT that reads a file', function () {
	const fileA = __dirname + '/test3238a.csv';
	const fileB = __dirname + '/test3238b.csv';
	const csvA = `CSV("${fileA}", {headers: true})`;
	const csvB = `CSV("${fileB}", {headers: true})`;

	before(function () {
		fs.writeFileSync(fileA, 'a,b\n1,2\n3,4\n');
		fs.writeFileSync(fileB, 'b,c\n2,x\n4,y\n');
		alasql('CREATE DATABASE test3238; USE test3238');
		alasql('CREATE TABLE t (a INT); INSERT INTO t VALUES (1),(3),(5)');
		alasql('CREATE TABLE f (a INT, b INT); INSERT INTO f VALUES (1,2),(3,4)');
	});

	after(function () {
		alasql('DROP DATABASE test3238');
		[fileA, fileB].forEach(function (file) {
			if (fs.existsSync(file)) fs.unlinkSync(file);
		});
	});

	// Fail instead of hanging when the promise never settles
	function settle(promise) {
		return Promise.race([
			promise,
			new Promise((resolve, reject) =>
				setTimeout(() => reject(new Error('promise did not settle')), 1000)
			),
		]);
	}

	it('A) CROSS APPLY gives the rows of the file, as over a table that holds them', async function () {
		const expected = alasql('SELECT t.a, s.b FROM t CROSS APPLY (SELECT b FROM f WHERE a = t.a) s');
		assert.deepStrictEqual(expected, [
			{a: 1, b: 2},
			{a: 3, b: 4},
		]);
		const res = await settle(
			alasql.promise(`SELECT t.a, s.b FROM t CROSS APPLY (SELECT b FROM ${csvA} WHERE a = t.a) s`)
		);
		assert.deepStrictEqual(res, expected);
	});

	it('B) OUTER APPLY keeps an outer row the file has no rows for, as over a table', async function () {
		const expected = alasql('SELECT t.a, s.b FROM t OUTER APPLY (SELECT b FROM f WHERE a = t.a) s');
		assert.deepStrictEqual(expected, [
			{a: 1, b: 2},
			{a: 3, b: 4},
			{a: 5, b: undefined},
		]);
		const res = await settle(
			alasql.promise(`SELECT t.a, s.b FROM t OUTER APPLY (SELECT b FROM ${csvA} WHERE a = t.a) s`)
		);
		assert.deepStrictEqual(res, expected);
	});

	it('C) Rows keep the order of the outer rows, and ORDER BY and a second APPLY still apply', async function () {
		const all = await settle(
			alasql.promise(`SELECT t.a, s.b FROM t CROSS APPLY (SELECT b FROM ${csvA}) s`)
		);
		assert.deepStrictEqual(all, [
			{a: 1, b: 2},
			{a: 1, b: 4},
			{a: 3, b: 2},
			{a: 3, b: 4},
			{a: 5, b: 2},
			{a: 5, b: 4},
		]);
		const ordered = await settle(
			alasql.promise(
				`SELECT t.a, s.b FROM t CROSS APPLY (SELECT b FROM ${csvA} WHERE a = t.a) s ORDER BY t.a DESC`
			)
		);
		assert.deepStrictEqual(ordered, [
			{a: 3, b: 4},
			{a: 1, b: 2},
		]);
		const twice = await settle(
			alasql.promise(
				`SELECT t.a, s.b, u.c FROM t CROSS APPLY (SELECT b FROM ${csvA} WHERE a = t.a) s ` +
					`CROSS APPLY (SELECT c FROM ${csvB} WHERE b = s.b) u`
			)
		);
		assert.deepStrictEqual(twice, [
			{a: 1, b: 2, c: 'x'},
			{a: 3, b: 4, c: 'y'},
		]);
	});

	it('D) A file that cannot be read rejects the promise', async function () {
		await assert.rejects(
			settle(
				alasql.promise(
					`SELECT t.a, s.b FROM t CROSS APPLY (SELECT b FROM CSV("${__dirname}/test3238-missing.csv", {headers: true}) WHERE a = t.a) s`
				)
			),
			/ENOENT/
		);
	});
});
