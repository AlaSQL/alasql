if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
	var fs = require('fs');
}

let testId = '3155'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - error after a file source reaches the caller`, function () {
	const filename = __dirname + '/test' + testId + '.json';
	const src = 'JSON("' + filename + '")';

	before(function () {
		fs.writeFileSync(filename, JSON.stringify([{a: 2}, {a: 1}]));
		alasql.fn.boom3155 = function () {
			throw new Error('boom');
		};
	});

	after(function () {
		delete alasql.fn.boom3155;
		if (fs.existsSync(filename)) fs.unlinkSync(filename);
	});

	// Settles with the outcome of the promise, or 'never settled' after a time limit
	function settle(promise) {
		return Promise.race([
			promise.then(
				res => ({res}),
				err => ({err: err.message})
			),
			new Promise(resolve => setTimeout(() => resolve('never settled'), 2000)),
		]);
	}

	it('A) alasql.promise rejects when a user function throws', async function () {
		const res = await settle(alasql.promise('SELECT boom3155(a) FROM ' + src));
		assert.deepStrictEqual(res, {err: 'boom'});
	});

	it('B) alasql.promise rejects when ORDER BY throws', async function () {
		const res = await settle(alasql.promise('SELECT a FROM ' + src + ' ORDER BY boom3155(a)'));
		assert.deepStrictEqual(res, {err: 'boom'});
	});

	it('C) The callback gets the error once', function (done) {
		let calls = [];
		alasql('SELECT boom3155(a) FROM ' + src, [], function (data, err) {
			calls.push([data, err && err.message]);
		});
		setTimeout(function () {
			assert.deepStrictEqual(calls, [[null, 'boom']]);
			done();
		}, 500);
	});

	it('D) A query without error still resolves', async function () {
		const res = await settle(alasql.promise('SELECT a FROM ' + src + ' ORDER BY a'));
		assert.deepStrictEqual(res, {res: [{a: 1}, {a: 2}]});
	});

	it('E) A table source still throws synchronously without a callback', function () {
		alasql('CREATE TABLE IF NOT EXISTS t' + testId + ' (a INT)');
		alasql('INSERT INTO t' + testId + ' VALUES (1)');
		assert.throws(() => alasql('SELECT boom3155(a) FROM t' + testId), /boom/);
		alasql('DROP TABLE t' + testId);
	});
});
