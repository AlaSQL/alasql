if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3367'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - INSERT on an array given as a parameter adds only the new rows`, function () {
	// VALUES, SET and SELECT, each with the row it adds
	const inserts = [
		['INSERT INTO ? VALUES (3)', [3]],
		['INSERT INTO ? SET a = 3', {a: 3}],
		['INSERT INTO ? SELECT 3 AS a', {a: 3}],
	];

	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
		alasql.fn.FAIL3367 = function () {
			throw new Error('no value');
		};
		alasql.from.LATER3367 = function (a, opts, cb, idx, query) {
			setTimeout(() => cb([{a}], idx, query), 1);
			return null;
		};
	});

	after(function () {
		alasql('drop database test' + testId);
		delete alasql.fn.FAIL3367;
		delete alasql.from.LATER3367;
	});

	it('A) an empty slot of the array stays empty', function () {
		inserts.forEach(function ([sql, added]) {
			const rows = [{a: 1}, , {a: 2}];
			assert.strictEqual(alasql(sql, [rows]), 1);
			assert.ok(!(1 in rows));
			assert.deepStrictEqual(rows, [{a: 1}, , {a: 2}, added]);
		});
	});

	it('B) an array that cannot grow keeps its rows, and the error is thrown or goes to the callback once', function () {
		[Object.freeze, Object.seal, Object.preventExtensions].forEach(function (close) {
			inserts.forEach(function ([sql]) {
				const rows = close([{a: 1}, {a: 2}]);
				assert.throws(() => alasql(sql, [rows]), TypeError);
				assert.deepStrictEqual(rows, [{a: 1}, {a: 2}]);

				const calls = [];
				alasql(sql, [rows], (res, err) => calls.push([res, err instanceof TypeError]));
				assert.deepStrictEqual(calls, [[null, true]]);
				assert.deepStrictEqual(rows, [{a: 1}, {a: 2}]);
			});
		});
	});

	it('C) an array that cannot grow keeps its rows when the source answers later', async function () {
		const rows = Object.preventExtensions([{a: 1}]);
		await assert.rejects(
			alasql.promise('INSERT INTO ? SELECT * FROM LATER3367(?)', [rows, 2]),
			TypeError
		);
		assert.deepStrictEqual(rows, [{a: 1}]);
	});

	it('D) an error while the rows or the OUTPUT are built leaves the array as it was', function () {
		[
			['INSERT INTO ? VALUES (1), (FAIL3367())'],
			['INSERT INTO ? SELECT FAIL3367() AS a FROM ?', [{a: 1}]],
			['INSERT INTO ? VALUES ? OUTPUT a', null],
		].forEach(function ([sql, param]) {
			const rows = [{a: 1}, , {a: 2}];
			assert.throws(() => alasql(sql, [rows, param]));
			assert.deepStrictEqual(rows, [{a: 1}, , {a: 2}]);

			const calls = [];
			alasql(sql, [rows, param], (res, err) => calls.push([res, err instanceof Error]));
			assert.deepStrictEqual(calls, [[null, true]]);
			assert.deepStrictEqual(rows, [{a: 1}, , {a: 2}]);
		});
	});
});
