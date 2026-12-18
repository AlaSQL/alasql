if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
	var fs = require('fs');
}

let testId = '3243'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - INSERT INTO table SELECT from a file source`, function () {
	const filename = __dirname + '/test' + testId + '.csv';
	const src = "CSV('" + filename + "', {headers: true})";

	before(function () {
		fs.writeFileSync(filename, 'a,b\n1,2\n3,4\n');
		alasql('create database test' + testId);
		alasql('use test' + testId);
	});

	after(function () {
		alasql('drop database test' + testId);
		if (fs.existsSync(filename)) fs.unlinkSync(filename);
	});

	it('A) alasql.promise resolves with the row count and fills the table', async function () {
		alasql('CREATE TABLE z (a INT, b INT)');
		const res = await alasql.promise('INSERT INTO z SELECT * FROM ' + src);
		assert.deepStrictEqual(res, 2);
		assert.deepStrictEqual(alasql('SELECT * FROM z'), [
			{a: 1, b: 2},
			{a: 3, b: 4},
		]);
	});

	it('B) The callback gets the row count once', function (done) {
		alasql('CREATE TABLE y (a INT, b INT)');
		let calls = [];
		alasql('INSERT INTO y SELECT * FROM ' + src + ' WHERE b > 2', [], function (data, err) {
			calls.push([data, err]);
		});
		setTimeout(function () {
			assert.deepStrictEqual(calls, [[1, undefined]]);
			assert.deepStrictEqual(alasql('SELECT * FROM y'), [{a: 3, b: 4}]);
			done();
		}, 200);
	});

	it('C) An error reading the file rejects the promise', async function () {
		alasql('CREATE TABLE x (a INT, b INT)');
		await assert.rejects(
			alasql.promise("INSERT INTO x SELECT * FROM CSV('" + filename + ".missing')"),
			/ENOENT/
		);
		assert.deepStrictEqual(alasql('SELECT * FROM x'), []);
	});

	it('D) INSERT INTO table SELECT from a table still returns at once', function () {
		alasql('CREATE TABLE w (a INT, b INT)');
		alasql('INSERT INTO w VALUES (5,6)');
		alasql('CREATE TABLE v (a INT, b INT)');
		assert.deepStrictEqual(alasql('INSERT INTO v SELECT * FROM w'), 1);
		assert.deepStrictEqual(alasql('SELECT * FROM v'), [{a: 5, b: 6}]);
	});
});
