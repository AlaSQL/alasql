if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 2254 - RENAME as an identifier', function () {
	before(function () {
		alasql('CREATE DATABASE test2254');
		alasql('USE test2254');
	});

	after(function () {
		alasql('DROP DATABASE test2254');
	});

	it('A) Use rename as a column and an alias', function () {
		assert.deepStrictEqual(alasql('SELECT rename AS rename FROM ?', [[{rename: 1}]]), [
			{rename: 1},
		]);
	});

	it('B) Rename a table and column named rename', function () {
		alasql('CREATE TABLE rename (rename INT)');
		alasql('INSERT INTO rename VALUES (2)');
		assert.deepStrictEqual(alasql('SELECT rename FROM rename'), [{rename: 2}]);
		alasql('ALTER TABLE rename RENAME COLUMN rename TO x');
		alasql('RENAME TABLE rename TO t');
		alasql('ALTER TABLE t RENAME TO rename');
		assert.deepStrictEqual(alasql('SELECT x FROM rename'), [{x: 2}]);
	});
});
