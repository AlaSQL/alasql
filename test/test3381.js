if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 3381 - identifiers starting with schema or database', function () {
	it('1. CREATE DATABASE', function () {
		alasql('CREATE DATABASE test3381;USE test3381');
	});

	it('2. Table names', function () {
		alasql('CREATE TABLE schema_name (id INT)');
		alasql('CREATE TABLE database_id (id INT)');
		assert.deepStrictEqual(alasql('SELECT * FROM schema_name'), []);
		assert.deepStrictEqual(alasql('SELECT * FROM database_id'), []);
	});

	it('3. Table aliases', function () {
		alasql('CREATE TABLE one (id INT);INSERT INTO one VALUES (1)');
		assert.deepStrictEqual(alasql('SELECT schema_alias.id FROM one AS schema_alias'), [{id: 1}]);
		assert.deepStrictEqual(alasql('SELECT database_alias.id FROM one AS database_alias'), [
			{id: 1},
		]);
	});

	it('4. Column names', function () {
		alasql('CREATE TABLE two (schema_name INT, database_id INT);INSERT INTO two VALUES (1,2)');
		assert.deepStrictEqual(alasql('SELECT schema_name, database_id FROM two'), [
			{schema_name: 1, database_id: 2},
		]);
	});

	it('5. Keywords still work', function () {
		alasql('CREATE SCHEMA test3381s');
		assert.deepStrictEqual(alasql('SHOW SCHEMAS'), alasql('SHOW DATABASES'));
		alasql('DROP SCHEMA test3381s');
	});

	it('99. DROP DATABASE', function () {
		alasql('DROP DATABASE test3381');
	});
});
