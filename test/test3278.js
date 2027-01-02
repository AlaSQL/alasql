if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3278'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - INTO @variable and INTO $name leave the global scope alone`, function () {
	const hadRes = 'res' in globalThis;
	const previousRes = globalThis.res;
	const rows = () => [{a: 1}, {a: 2}];

	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
	});

	beforeEach(function () {
		delete globalThis.res;
		alasql.vars = {};
	});

	after(function () {
		if (hadRes) globalThis.res = previousRes;
		else delete globalThis.res;
		alasql('drop database test' + testId);
	});

	// What the statement returns, what its callback gets, what it leaves in its target
	// and the global variable res after it
	const run = (sql, target, withCallback) => {
		const params = [rows()];
		let got = 'no callback';
		const returned = withCallback
			? alasql(sql, params, count => {
					got = count;
				})
			: alasql(sql, params);
		const stored = target === '@v' ? alasql.vars.v : params.out;
		return [returned, got, stored, 'res' in globalThis, globalThis.res];
	};

	for (const target of ['@v', '$out']) {
		it(`INTO ${target} creates no global variable res`, function () {
			const got = run(`SELECT * INTO ${target} FROM ?`, target, false);
			assert.deepStrictEqual(got, [2, 'no callback', [{a: 1}, {a: 2}], false, undefined]);
		});

		it(`INTO ${target} with a callback creates no global variable res`, function () {
			const got = run(`SELECT * INTO ${target} FROM ?`, target, true);
			assert.deepStrictEqual(got, [2, 2, [{a: 1}, {a: 2}], false, undefined]);
		});

		it(`INTO ${target} keeps a global variable res of the page`, function () {
			globalThis.res = 'mine';
			const got = run(`SELECT * INTO ${target} FROM ?`, target, false);
			assert.deepStrictEqual(got, [2, 'no callback', [{a: 1}, {a: 2}], true, 'mine']);
		});

		it(`INTO ${target} with a callback keeps a global variable res of the page`, function () {
			globalThis.res = 'mine';
			const got = run(`SELECT * INTO ${target} FROM ?`, target, true);
			assert.deepStrictEqual(got, [2, 2, [{a: 1}, {a: 2}], true, 'mine']);
		});

		it(`INTO ${target} puts an empty list there when no row matches`, function () {
			const got = run(`SELECT * INTO ${target} FROM ? WHERE a > 9`, target, false);
			assert.deepStrictEqual(got, [0, 'no callback', [], false, undefined]);
		});
	}
});
