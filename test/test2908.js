if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
	var fs = require('fs');
	var path = require('path');
}

describe('Test 2908 the callback of alasql() and Database.exec() gets the data first', function () {
	it('A) alasql() calls the callback with the data, then the error', function (done) {
		alasql('SELECT 1 AS v', [], function (data, err) {
			assert.deepStrictEqual(data, [{v: 1}]);
			assert.strictEqual(err, undefined);
			done();
		});
	});

	it('B) Database.exec() calls the callback with the data, then the error', function (done) {
		new alasql.Database().exec('SELECT 1 AS v', [], function (data, err) {
			assert.deepStrictEqual(data, [{v: 1}]);
			assert.strictEqual(err, undefined);
			done();
		});
	});

	it('C) AlaSQLCallback declares the same order', function () {
		var types = fs.readFileSync(path.join(__dirname, '..', 'types', 'alasql.d.ts'), 'utf8');
		var callback = types.match(/interface AlaSQLCallback<T = unknown> \{\s*(.*)\s*\}/)[1];
		assert.strictEqual(callback, '(data: T | null, err?: Error): void;');
	});
});
