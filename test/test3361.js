if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
	var DOMStorage = require('dom-storage');
}

describe('Test 3361 - array parameters in a storage database', function () {
	let previousStorage;
	let previousAutocommit;

	before(function () {
		if (typeof exports === 'object') {
			previousStorage = global.localStorage;
			global.localStorage = new DOMStorage(null, {strict: false});
		}
		previousAutocommit = alasql.options.autocommit;
		alasql.options.autocommit = true;
		alasql('CREATE LOCALSTORAGE DATABASE ls3361');
		alasql('ATTACH LOCALSTORAGE DATABASE ls3361 AS test3361');
		alasql('USE test3361');
		alasql('CREATE TABLE source3361 (a INT)');
		alasql('INSERT INTO source3361 VALUES (3)');
	});

	after(function () {
		alasql('USE alasql');
		alasql('DETACH DATABASE test3361');
		alasql('DROP LOCALSTORAGE DATABASE ls3361');
		alasql.options.autocommit = previousAutocommit;
		if (typeof exports === 'object') global.localStorage = previousStorage;
	});

	for (const [sql, count, expected] of [
		['INSERT INTO ? VALUES (3)', 1, [{a: 1}, {a: 2}, [3]]],
		['INSERT INTO ? SELECT * FROM source3361', 1, [{a: 1}, {a: 2}, {a: 3}]],
		['UPDATE ? SET a = 5 WHERE a = 2', 1, [{a: 1}, {a: 5}]],
		['DELETE FROM ? WHERE a = 1', 1, [{a: 2}]],
		['DELETE FROM ?', 2, []],
	]) {
		it(sql + ' changes only the caller array', function () {
			const rows = [{a: 1}, {a: 2}];
			const keys = Object.keys(localStorage);
			const result = alasql(sql, [rows]);
			assert.deepStrictEqual([result, rows, Object.keys(localStorage)], [count, expected, keys]);
		});
	}

	it('inserts SELECT results into the array with autocommit off', function () {
		alasql.options.autocommit = false;
		const rows = [];
		const keys = Object.keys(localStorage);
		const result = alasql('INSERT INTO ? SELECT * FROM ?', [rows, [{a: 4}]]);
		assert.deepStrictEqual([result, rows, Object.keys(localStorage)], [1, [{a: 4}], keys]);
	});
});
