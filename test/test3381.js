
const assert = require('assert');
const alasql = require('..');

describe('Test 3381 - Schema and database identifiers', function () {
    it('should allow table names starting with schema', function () {
        alasql('CREATE TABLE schema_name (id INT)');
        assert.deepStrictEqual(alasql('SELECT * FROM schema_name'), []);
        alasql('DROP TABLE schema_name');
    });

    it('should allow table names starting with database', function () {
        alasql('CREATE TABLE database_id (id INT)');
        assert.deepStrictEqual(alasql('SELECT * FROM database_id'), []);
        alasql('DROP TABLE database_id');
    });

    it('should allow aliases starting with schema', function () {
        alasql('CREATE TABLE test3381 (id INT)');
        assert.deepStrictEqual(
            alasql('SELECT schema_alias.id FROM test3381 AS schema_alias'),
            []
        );
        alasql('DROP TABLE test3381');
    });

    it('should allow aliases starting with database', function () {
        alasql('CREATE TABLE test3381 (id INT)');
        assert.deepStrictEqual(
            alasql('SELECT database_alias.id FROM test3381 AS database_alias'),
            []
        );
        alasql('DROP TABLE test3381');
    });

    it('should allow column names starting with schema and database', function () {
        alasql('CREATE TABLE test3381 (schema_name INT, database_id INT)');
        alasql('DROP TABLE test3381');
    });
});
