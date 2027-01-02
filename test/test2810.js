if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 2810 - bare and qualified columns in a comma join', function () {
	before(function () {
		alasql('CREATE DATABASE test2810');
		alasql('USE test2810');
		alasql('CREATE TABLE staff (empnum INT)');
		alasql('CREATE TABLE works (wnum INT)');
		alasql('INSERT INTO staff VALUES (1), (2)');
		alasql('INSERT INTO works VALUES (1), (1), (3)');
	});

	after(function () {
		alasql('DROP DATABASE test2810');
	});

	['empnum = works.wnum', 'staff.empnum = wnum'].forEach(function (condition) {
		it(condition, function () {
			assert.deepStrictEqual(alasql('SELECT * FROM staff, works WHERE ' + condition), [
				{empnum: 1, wnum: 1},
				{empnum: 1, wnum: 1},
			]);
		});
	});
});
