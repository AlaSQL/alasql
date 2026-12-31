if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '817B';

describe(`Test ${testId} - IFNULL evaluates its first argument once`, function () {
	after(function () {
		delete alasql.fn.next817;
	});

	it('A) Returns the value it checked, even when the next call would give NULL', function () {
		let calls = 0;
		alasql.fn.next817 = () => ++calls;
		const res = alasql('SELECT IFNULL(CASE WHEN next817() = 1 THEN 42 END, 99) AS v');
		assert.deepStrictEqual([res, calls], [[{v: 42}], 1]);
	});

	it('B) Evaluates the fallback only for null and missing values', function () {
		let calls = 0;
		alasql.fn.next817 = () => ++calls;
		const rows = [{a: 0}, {a: null}, {a: false}, {}];
		const res = alasql('SELECT COLUMN IFNULL(a, next817()) FROM ?', [rows]);
		assert.deepStrictEqual(res, [0, 1, false, 2]);
	});
});
