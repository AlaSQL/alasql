if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

// A quote in the argument used to store the finished value under another name (#3406).
describe('Test 3406 - Aggregate with a quoted string', function () {
	var rows = [
		{h: 'a', b: 7},
		{h: 'b', b: 1},
		{h: 'c', b: 4},
	];

	it('MEDIAN, STDEV and QUART finish instead of returning their state', function (done) {
		var median = alasql("SELECT MEDIAN(CASE WHEN h <> 'z' THEN b END) AS m FROM ?", [rows]);
		var stdev = alasql("SELECT STDEV(CASE WHEN h <> 'z' THEN b END) AS s FROM ?", [rows]);
		var quart = alasql("SELECT QUART(CASE WHEN h <> 'z' THEN b END) AS q FROM ?", [rows]);
		var plain = alasql('SELECT QUART(b) AS q FROM ?', [rows]);
		var sum = alasql("SELECT SUM(CASE WHEN h <> 'z' THEN b END) AS s FROM ?", [rows]);
		var noQuote = alasql('SELECT MEDIAN(CASE WHEN b <> 99 THEN b END) AS m FROM ?', [rows]);

		assert.deepStrictEqual(median, [{m: 4}]);
		assert.deepStrictEqual(stdev, [{s: 3}]);
		assert.deepStrictEqual(quart, plain);
		assert.deepStrictEqual(sum, [{s: 12}]);
		assert.deepStrictEqual(noQuote, [{m: 4}]);
		done();
	});
});
