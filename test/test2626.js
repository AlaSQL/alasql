if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 2626 - writing dbversion and resetSqlCache() compile all SQL again', function () {
	before(function () {
		alasql('CREATE DATABASE test2626');
		alasql('USE test2626');
	});

	after(function () {
		alasql('DROP DATABASE test2626');
		alasql('USE alasql');
	});

	// Change a table by hand, which AlaSQL can not see. SELECT * keeps its columns until it is
	// compiled again
	function check(name, recompile) {
		alasql('CREATE TABLE ' + name + ' (a INT)');
		alasql('INSERT INTO ' + name + ' VALUES (1)');
		alasql('CREATE VIEW v' + name + ' AS SELECT * FROM ' + name);
		const sql = 'SELECT * FROM ' + name;
		const compiled = alasql.compile(sql);
		const queries = [() => alasql(sql), () => compiled(), () => alasql('SELECT * FROM v' + name)];
		queries.forEach(query => assert.deepStrictEqual(query(), [{a: 1}]));

		const table = alasql.databases.test2626.tables[name];
		table.columns.push({columnid: 'b', dbtypeid: 'INT'});
		table.xcolumns.b = table.columns[1];
		table.data[0].b = 2;

		recompile(alasql.databases.test2626);

		queries.forEach(query => assert.deepStrictEqual(query(), [{a: 1, b: 2}]));
	}

	it('A) Writing db.dbversion', function () {
		check('one', db => db.dbversion++);
	});

	it('B) db.resetSqlCache()', function () {
		check('two', db => db.resetSqlCache());
	});

	it('C) dbversion is still an enumerable number that can be read', function () {
		const db = alasql.databases.test2626;
		assert.strictEqual(typeof db.dbversion, 'number');
		assert(Object.keys(db).includes('dbversion'));
	});
});
