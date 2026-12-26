if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3352'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - SELECT INTO ? with a parameter that is not an array`, function () {
	const sql = 'SELECT 1 AS a INTO ? FROM ?';
	const message = 'SELECT INTO requires an array for parameter 0';

	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	it('A) Throws a clear error when the parameter is not an array', function () {
		[{}, 5, 'x', null, undefined].forEach(function (target) {
			assert.throws(() => alasql(sql, [target, [{x: 1}]]), {message: message});
		});
	});

	it('B) Gives the error to the callback', function (done) {
		alasql(sql, [{}, [{x: 1}]], function (res, err) {
			assert.strictEqual(res, null);
			assert.strictEqual(err.message, message);
			done();
		});
	});

	it('C) Rejects the promise', async function () {
		await assert.rejects(alasql.promise(sql, [{}, [{x: 1}]]), {message: message});
	});

	it('D) Names the position of the parameter', function () {
		assert.throws(() => alasql('SELECT ? AS a INTO ? FROM ?', [7, {}, [{x: 1}]]), {
			message: 'SELECT INTO requires an array for parameter 1',
		});
	});

	it('E) Still adds the rows to an array', function () {
		const target = [{a: 0}];
		assert.strictEqual(alasql(sql, [target, [{x: 1}, {x: 2}]]), 2);
		assert.deepStrictEqual(target, [{a: 0}, {a: 1}, {a: 1}]);
	});

	it('F) Still returns 0 when there are no rows to add', function () {
		assert.strictEqual(alasql(sql, [{}, []]), 0);
	});
});
