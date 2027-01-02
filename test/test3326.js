if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3326';

describe(`Test ${testId} - INSERT keeps the parameters of CREATE INDEX`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	function keys(table, name) {
		return Object.keys(table.indices[table.inddefs[name].hh]);
	}

	it('A) Existing rows, INSERT and INSERT OR REPLACE use the same parameter', function () {
		alasql('CREATE TABLE pt (a INT)', [100]);
		alasql('INSERT INTO pt VALUES (1)');
		alasql('CREATE INDEX ix ON pt (a + ?)', [5]);
		alasql('INSERT INTO pt VALUES (2)', [7]);
		alasql('INSERT OR REPLACE INTO pt VALUES (4)', [11]);
		assert.deepStrictEqual(keys(alasql.tables.pt, 'ix'), ['6', '7', '9']);
	});

	it('B) Two indexes on the same expression keep their own named parameters', function () {
		alasql('CREATE TABLE nt (a INT)');
		alasql('INSERT INTO nt VALUES (1)');
		const params = {shiftBy: 10};
		alasql('CREATE INDEX first_ix ON nt (a + $shiftBy)', params);
		params.shiftBy = 20;
		alasql('CREATE INDEX second_ix ON nt (a + $shiftBy)', params);
		params.shiftBy = 30;
		alasql('INSERT INTO nt VALUES (2)', params);
		assert.deepStrictEqual(keys(alasql.tables.nt, 'first_ix'), ['11', '12']);
		assert.deepStrictEqual(keys(alasql.tables.nt, 'second_ix'), ['21', '22']);
	});
});
