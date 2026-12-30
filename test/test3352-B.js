if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3352'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - SELECT INTO ? with a parameter that is not an array`, function () {
	const expected = /^Error: SELECT INTO requires an array for parameter 0$/;
	const targets = [{}, 5, 'x', null, undefined];

	it('A) Throws an AlaSQL error', function () {
		for (const target of targets) {
			assert.throws(() => alasql('SELECT 1 AS a INTO ? FROM ?', [target, [{x: 1}]]), expected);
		}
	});

	it('B) The callback gets the error once', function () {
		for (const target of targets) {
			const calls = [];
			alasql('SELECT 1 AS a INTO ? FROM ?', [target, [{x: 1}]], function (data, err) {
				calls.push([data, String(err)]);
			});
			assert.deepStrictEqual(calls, [
				[null, 'Error: SELECT INTO requires an array for parameter 0'],
			]);
		}
	});

	it('C) The promise is rejected with the error', async function () {
		await assert.rejects(alasql.promise('SELECT 1 AS a INTO ? FROM ?', [{}, [{x: 1}]]), expected);
	});

	it('D) The message names the position of the parameter', function () {
		assert.throws(
			() => alasql('SELECT ? AS a INTO ? FROM ?', [7, {}, [{x: 1}]]),
			/^Error: SELECT INTO requires an array for parameter 1$/
		);
	});

	it('E) An array still gets the rows', function () {
		const rows = [{a: 0}];
		assert.deepStrictEqual(alasql('SELECT x AS a INTO ? FROM ?', [rows, [{x: 1}, {x: 2}]]), 2);
		assert.deepStrictEqual(rows, [{a: 0}, {a: 1}, {a: 2}]);
	});

	it('F) Statements that ran before keep their result', function () {
		// No rows to write
		assert.deepStrictEqual(alasql('SELECT x INTO ? FROM ?', [{}, []]), 0);
		// A target with a push of its own
		const seen = [];
		const target = {push: row => seen.push(row)};
		assert.deepStrictEqual(alasql('SELECT x INTO ? FROM ?', [target, [{x: 1}]]), 1);
		assert.deepStrictEqual(seen, [{x: 1}]);
	});
});
