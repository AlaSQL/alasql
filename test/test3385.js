if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3385'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - an async table function that rejects before it calls back`, function () {
	const rows = [{a: 1}, {a: 2}];
	const functions = {
		async REJECTS3385() {
			throw new Error('no');
		},
		async LATER3385() {
			await new Promise(resolve => setTimeout(resolve, 1));
			throw new Error('no');
		},
		async TEXT3385() {
			throw 'a text';
		},
		async NOTHING3385() {
			throw undefined;
		},
		async ROWS3385(arg, opts, cb, idx, query) {
			await null;
			return cb(rows, idx, query);
		},
	};

	before(function () {
		alasql('CREATE DATABASE test3385; USE test3385');
		alasql('CREATE TABLE t (a INT); INSERT INTO t VALUES (1), (2)');
		Object.assign(alasql.from, functions);
	});

	after(function () {
		for (const name in functions) delete alasql.from[name];
		alasql('DROP DATABASE test3385');
	});

	// Fail instead of hanging when the statement never answers
	function settle(promise) {
		let timer;
		const late = new Promise((resolve, reject) => {
			timer = setTimeout(() => reject(new Error('did not settle')), 1000);
		});
		return Promise.race([promise, late]).finally(() => clearTimeout(timer));
	}

	// Every call of the callback, some time after the first one
	function calls(sql) {
		const seen = [];
		return settle(
			new Promise(resolve => {
				alasql(sql, [], (data, err) => {
					seen.push(err ? [data, err.message] : [data]);
					if (seen.length === 1) setTimeout(() => resolve(seen), 20);
				});
			})
		);
	}

	for (const sql of [
		'SELECT * FROM REJECTS3385()',
		'SELECT * FROM LATER3385()',
		'SELECT * FROM t JOIN REJECTS3385() r ON t.a = r.a',
		'SELECT * FROM REJECTS3385() r JOIN t ON t.a = r.a',
		'SELECT * FROM ROWS3385() x JOIN LATER3385() y ON x.a = y.a',
		'SELECT * FROM REJECTS3385() x JOIN LATER3385() y ON x.a = y.a',
		'SELECT * FROM (SELECT * FROM REJECTS3385()) q',
		'SELECT * FROM t CROSS APPLY (SELECT * FROM REJECTS3385()) q',
		'INSERT INTO t SELECT * FROM REJECTS3385()',
		'SELECT * FROM t; SELECT * FROM REJECTS3385(); SELECT * FROM t',
	]) {
		it(sql + ' gives the error once', async function () {
			await assert.rejects(settle(alasql.promise(sql)), {message: 'no'});
			assert.deepStrictEqual(await calls(sql), [[null, 'no']]);
		});
	}

	it('rejects the promise of a compiled statement', async function () {
		const statement = alasql.compile('SELECT * FROM REJECTS3385()');
		await assert.rejects(settle(statement.promise()), {message: 'no'});
		await assert.rejects(settle(statement.promise()), {message: 'no'});
	});

	it('rejects a list of statements', async function () {
		const list = ['SELECT * FROM t', 'SELECT * FROM REJECTS3385()'];
		await assert.rejects(settle(alasql.promise(list)), {message: 'no'});
	});

	it('rejects also when the function rejects with a text or with nothing', async function () {
		await assert.rejects(settle(alasql.promise('SELECT * FROM TEXT3385()')), err => {
			return err === 'a text';
		});
		await assert.rejects(settle(alasql.promise('SELECT * FROM NOTHING3385()')), Error);
	});

	it('gives the promise of the function to a caller without a callback', async function () {
		await assert.rejects(settle(alasql('SELECT * FROM REJECTS3385()')), {message: 'no'});
	});

	it('gives the error of a storage engine', async function () {
		const {autocommit} = alasql.options;
		alasql.options.autocommit = true; // Without it a table is not read from its engine
		alasql.engines.E3385 = {fromTable: functions.REJECTS3385};
		alasql('CREATE DATABASE engine3385; CREATE TABLE engine3385.t (a INT)');
		alasql.databases.engine3385.engineid = 'E3385';
		try {
			const sql = 'SELECT * FROM engine3385.t';
			await assert.rejects(settle(alasql.promise(sql)), {message: 'no'});
		} finally {
			alasql.options.autocommit = autocommit;
			delete alasql.databases.engine3385.engineid;
			delete alasql.engines.E3385;
			alasql('DROP DATABASE engine3385');
		}
	});

	it('answers a run after a failed one', async function () {
		await assert.rejects(settle(alasql.promise('SELECT * FROM LATER3385()')), {message: 'no'});
		assert.deepStrictEqual(await settle(alasql.promise('SELECT * FROM ROWS3385()')), rows);
	});
});
