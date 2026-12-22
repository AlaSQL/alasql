if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3157'; // Use the ID of the issue being fixed by this PR

// Each option in the statement cache key is switched between two runs of the same SQL text,
// and the second run must match a run with the cache off
describe(`Test ${testId} - statement cache keyed on every compile option`, function () {
	const options = ['cache', 'joinstar', 'casesensitive', 'valueof', 'autocommit'];
	let saved;

	before(function () {
		saved = {};
		options.forEach(function (name) {
			saved[name] = alasql.options[name];
		});
		alasql('create database test' + testId);
		alasql('use test' + testId);
		alasql('CREATE TABLE one (a INT, b INT)');
		alasql('CREATE TABLE two (a INT, c INT)');
		alasql('INSERT INTO one VALUES (1, 10), (2, 20)');
		alasql('INSERT INTO two VALUES (1, 100), (2, 200)');
	});

	after(function () {
		options.forEach(function (name) {
			alasql.options[name] = saved[name];
		});
		alasql('drop database test' + testId);
	});

	// Runs sql with the option set to each value in turn: once with the cache on, where the
	// same SQL text was already run with the value before, and once with the cache off
	function check(option, values, sql, params) {
		const run = function (value, cache) {
			alasql.options.cache = cache;
			alasql.options[option] = value;
			return alasql(sql, params);
		};
		const res = [];
		const expected = [];
		values.forEach(function (value) {
			res.push(run(value, true));
		});
		values.forEach(function (value) {
			expected.push(run(value, false));
		});
		alasql.options.cache = saved.cache;
		alasql.options[option] = saved[option];
		assert.deepStrictEqual(res, expected);
		return res;
	}

	it('A) casesensitive', function () {
		const res = check('casesensitive', [false, true, false], 'SELECT Name FROM ?', [[{Name: 'x'}]]);
		assert.deepStrictEqual(res[1], [{Name: 'x'}]);
	});

	it('B) joinstar', function () {
		const res = check(
			'joinstar',
			['overwrite', 'json', 'underscore', 'overwrite'],
			'SELECT * FROM one JOIN two USING a ORDER BY a'
		);
		assert.deepStrictEqual(res[1][0], {one: {a: 1, b: 10}, two: {a: 1, c: 100}});
	});

	it('C) valueof', function () {
		const d = function (n) {
			return new Date(Date.UTC(2020, 0, n));
		};
		check('valueof', [false, true, false], 'SELECT COLUMN a FROM ? ORDER BY a', [
			[{a: d(3)}, {a: d(1)}, {a: d(2)}],
		]);
	});

	it('D) autocommit', function () {
		check('autocommit', [false, true, false], 'SELECT a, b FROM one ORDER BY a');
	});

	it('E) Two options changed between the runs', function () {
		const sql = 'SELECT * FROM one JOIN two USING a ORDER BY a';
		const run = function (joinstar, valueof) {
			alasql.options.joinstar = joinstar;
			alasql.options.valueof = valueof;
			return Object.keys(alasql(sql)[0]);
		};
		const res = [run('overwrite', false), run('json', true), run('overwrite', true)];
		alasql.options.joinstar = saved.joinstar;
		alasql.options.valueof = saved.valueof;
		assert.deepStrictEqual(res, [
			['a', 'b', 'c'],
			['one', 'two'],
			['a', 'b', 'c'],
		]);
	});
});
