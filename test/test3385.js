if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3385'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - an async function in alasql.from that rejects`, function () {
	const rows = [{a: 1}];
	const functions = {
		async REJECTS3385() {
			throw new Error('no');
		},
		async REJECTSLATER3385() {
			await new Promise(resolve => setTimeout(resolve, 2));
			throw new Error('later');
		},
		TEXT3385() {
			return Promise.reject('text');
		},
		async NOW3385(arg, opts, cb, idx, query) {
			return cb(rows, idx, query);
		},
		async LATER3385(arg, opts, cb, idx, query) {
			await null;
			return cb(rows, idx, query);
		},
	};

	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
		alasql('CREATE TABLE t (a INT); INSERT INTO t VALUES (1)');
		alasql('CREATE VIEW v AS SELECT * FROM REJECTS3385()');
		alasql.fn.boom3385 = function () {
			throw new Error('boom');
		};
		Object.assign(alasql.from, functions);
	});

	after(function () {
		delete alasql.fn.boom3385;
		for (const name in functions) delete alasql.from[name];
		alasql('drop database test' + testId);
	});

	// Fail instead of hanging when the statement never answers
	function settle(promise) {
		return Promise.race([
			promise,
			new Promise((resolve, reject) => setTimeout(() => reject(new Error('did not settle')), 500)),
		]);
	}

	const statements = {
		'one source': 'SELECT * FROM REJECTS3385()',
		'a JOIN': 'SELECT * FROM t JOIN REJECTS3385() r USING a',
		'a subquery': 'SELECT * FROM (SELECT * FROM REJECTS3385())',
		'a view': 'SELECT * FROM v',
		'CROSS APPLY': 'SELECT * FROM t CROSS APPLY (SELECT * FROM REJECTS3385()) r',
		'INSERT SELECT': 'INSERT INTO t SELECT * FROM REJECTS3385()',
		'several statements': 'SELECT * FROM t; SELECT * FROM REJECTS3385(); SELECT * FROM t',
	};

	for (const name in statements) {
		it(`A) alasql.promise rejects with its error: ${name}`, async function () {
			await assert.rejects(settle(alasql.promise(statements[name])), {message: 'no'});
		});
	}

	it('B) alasql.promise with a list and the promise of a compiled statement reject', async function () {
		const sql = statements['one source'];
		await assert.rejects(settle(alasql.promise(['SELECT * FROM t', sql])), {message: 'no'});
		await assert.rejects(settle(alasql.compile(sql).promise()), {message: 'no'});
	});

	it('C) A reason that is not an Error is given as one', async function () {
		await assert.rejects(settle(alasql.promise('SELECT * FROM TEXT3385()')), err => {
			return err instanceof Error && err.message === 'text';
		});
	});

	it('D) Two functions that reject call the callback once, with the first error', async function () {
		const calls = [];
		alasql('SELECT * FROM REJECTS3385() r JOIN REJECTSLATER3385() s USING a', [], (data, err) =>
			calls.push([data, err.message])
		);
		await new Promise(resolve => setTimeout(resolve, 20));
		assert.deepStrictEqual(calls, [[null, 'no']]);
	});

	it('E) An error of the query itself rejects, when the function calls back at once or later', async function () {
		for (const name of ['NOW3385', 'LATER3385']) {
			const promise = alasql.promise(`SELECT boom3385() AS b FROM ${name}()`);
			await assert.rejects(settle(promise), {message: 'boom'}, name);
		}
	});

	it('F) An error that the callback throws is not sent back to it', async function () {
		for (const name of ['NOW3385', 'LATER3385', 'REJECTS3385']) {
			let calls = 0;
			const returned = alasql(`SELECT * FROM ${name}()`, [], () => {
				calls++;
				throw new Error('of the callback');
			});
			await assert.rejects(settle(returned), {message: 'of the callback'}, name);
			assert.strictEqual(calls, 1, name);
		}
	});

	it('G) Without a callback the statement returns the promise of the function', async function () {
		await assert.rejects(settle(alasql('SELECT * FROM REJECTS3385()')), {message: 'no'});
		assert.deepStrictEqual(await settle(alasql('SELECT * FROM LATER3385()')), rows);
	});

	it('H) A function that calls back still gives its rows', async function () {
		for (const name of ['NOW3385', 'LATER3385']) {
			assert.deepStrictEqual(await settle(alasql.promise(`SELECT * FROM ${name}()`)), rows, name);
		}
	});
});
