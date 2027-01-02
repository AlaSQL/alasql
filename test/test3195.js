if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3195'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - RECORDSET column descriptor keys`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	it('A) Named column and star forms return identical descriptors', function () {
		alasql('create table one (a int)');
		let named = alasql('select recordset a from one').columns;
		let star = alasql('select recordset * from one').columns;
		assert.deepStrictEqual(named, star);
	});

	it('B) Named column descriptor uses dbprecision (not dbpecision)', function () {
		let named = alasql('select recordset a from one').columns;
		assert.deepStrictEqual(Object.keys(named[0]), [
			'columnid',
			'dbtypeid',
			'dbsize',
			'dbprecision',
			'dbenum',
		]);
		assert.deepStrictEqual(named[0], {
			columnid: 'a',
			dbtypeid: 'INT',
			dbsize: undefined,
			dbprecision: undefined,
			dbenum: undefined,
		});
	});
});
