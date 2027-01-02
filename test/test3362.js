if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3362'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - INSERT into a target without defaults`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	it('A) INSERT INTO ? DEFAULT VALUES adds an empty row', function () {
		const rows = [];
		assert.deepStrictEqual(alasql('INSERT INTO ? DEFAULT VALUES', [rows]), 1);
		assert.deepStrictEqual(rows, [{}]);
	});

	it('B) INSERT INTO ? SELECT adds only the selected columns', function () {
		const rows = [];
		assert.deepStrictEqual(alasql('INSERT INTO ? SELECT * FROM ?', [rows, [{a: 1}]]), 1);
		assert.deepStrictEqual(rows, [{a: 1}]);
	});

	it('C) DEFAULT VALUES still fills the defaults of a table', function () {
		alasql('CREATE TABLE one (a INT DEFAULT 1, b INT)');
		alasql('INSERT INTO one DEFAULT VALUES');
		assert.deepStrictEqual(alasql('SELECT * FROM one'), [{a: 1, b: undefined}]);
	});
});
