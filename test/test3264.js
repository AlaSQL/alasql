if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3264';

describe(`Test ${testId} - LEN and LENGTH of NULL from an array parameter`, function () {
	const data = [{v: 'b'}, {v: null}, {v: 'a'}];

	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	it('A) LEN of NULL in a row from an array parameter', function () {
		const res = alasql('SELECT LEN(v) AS l FROM ?', [data]);
		assert.deepStrictEqual(res, [{l: 1}, {l: undefined}, {l: 1}]);
	});

	it('B) LENGTH of NULL in a row from an array parameter', function () {
		const res = alasql('SELECT LENGTH(v) AS l FROM ?', [data]);
		assert.deepStrictEqual(res, [{l: 1}, {l: undefined}, {l: 1}]);
	});

	it('C) LEN of a missing property', function () {
		const res = alasql('SELECT LEN(v) AS l FROM ?', [[{v: 'abc'}, {}]]);
		assert.deepStrictEqual(res, [{l: 3}, {l: undefined}]);
	});

	it('D) ORDER BY LEN of NULL', function () {
		const res = alasql('SELECT v FROM ? ORDER BY LEN(v)', [[{v: 'ccc'}, {v: null}, {v: 'a'}]]);
		assert.deepStrictEqual(res, [{v: null}, {v: 'a'}, {v: 'ccc'}]);
	});

	it('E) the same values from a table', function () {
		alasql('CREATE TABLE T (v STRING)');
		alasql("INSERT INTO T VALUES ('b'), (NULL), ('a')");
		const res = alasql('SELECT LEN(v) AS l FROM T');
		assert.deepStrictEqual(res, [{l: 1}, {l: undefined}, {l: 1}]);
	});
});
