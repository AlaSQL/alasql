if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 2980 - yielding between async statements', function () {
	const queries = ['SELECT VALUE 1', 'SELECT VALUE 2', 'SELECT VALUE 3'];
	const sql = queries.join('; ');
	const callback = text =>
		new Promise((resolve, reject) =>
			alasql(text, [], (res, err) => (err ? reject(err) : resolve(res)))
		);
	const options = alasql.options;
	let saved;

	beforeEach(function () {
		saved = {
			yieldIntervalMs: options.yieldIntervalMs,
			yieldFn: options.yieldFn,
			progress: options.progress,
		};
	});

	afterEach(function () {
		Object.assign(options, saved);
	});

	it('leaves the default batch ahead of timers', async function () {
		let fired = false;
		const timer = setTimeout(() => (fired = true), 0);
		try {
			assert.deepStrictEqual(await alasql.promise(queries), [1, 2, 3]);
			assert.deepStrictEqual(await alasql.promise(sql), [1, 2, 3]);
			assert.strictEqual(fired, false);
		} finally {
			clearTimeout(timer);
		}
	});

	it('waits between each two statements in all async forms, never for a single statement', async function () {
		let yields = 0;
		options.yieldIntervalMs = 0;
		options.yieldFn = () =>
			new Promise(resolve =>
				setTimeout(() => {
					yields++;
					resolve();
				}, 0)
			);
		for (const run of [
			() => alasql.promise(queries),
			() => alasql.promise(sql),
			() => callback(sql),
		]) {
			yields = 0;
			assert.deepStrictEqual(await run(), [1, 2, 3]);
			assert.strictEqual(yields, 2);
		}
		yields = 0;
		await alasql.promise([queries[0]]);
		await alasql.promise(queries[0]);
		await callback(queries[0]);
		assert.deepStrictEqual(alasql(sql), [1, 2, 3]);
		assert.strictEqual(yields, 0);
	});

	it('lets the event loop run without a custom yield', async function () {
		const order = [];
		options.yieldIntervalMs = 0;
		const schedule = typeof setImmediate === 'function' ? setImmediate : setTimeout;
		const turn = new Promise(resolve =>
			schedule(() => {
				order.push('turn');
				resolve();
			}, 0)
		);
		await alasql.promise(queries);
		order.push('done');
		await turn;
		assert.deepStrictEqual(order, ['turn', 'done']);
	});

	it('only uses the hook after the interval, and preserves progress callbacks', async function () {
		const order = [];
		options.progress = (a, b) => order.push([a, b]);
		options.yieldFn = async () => order.push('yield');
		options.yieldIntervalMs = 60000;
		await alasql.promise(queries);
		assert.deepStrictEqual(order, [
			[1, 3],
			[2, 3],
		]);
		order.length = 0;
		options.yieldIntervalMs = 0;
		await callback(sql);
		assert.deepStrictEqual(order, [[3, 0], [3, 1], 'yield', [3, 2], 'yield', [3, 3]]);
	});

	it('restores the database selected by the batch after a yield', async function () {
		const original = alasql.useid;
		alasql('CREATE DATABASE db2980');
		try {
			alasql('USE db2980; CREATE TABLE t2980 (n INT); INSERT INTO t2980 VALUES (42)');
			const batch = ['USE db2980', 'SELECT VALUE n FROM t2980'];
			options.yieldIntervalMs = 0;
			options.yieldFn = async () => alasql.use(original);
			for (const input of [batch, batch.join('; ')]) {
				alasql.use(original);
				assert.strictEqual((await alasql.promise(input))[1], 42);
			}
		} finally {
			alasql.use(original);
			alasql('DROP DATABASE db2980');
		}
	});

	it('stops on a statement error after yielding', async function () {
		options.yieldIntervalMs = 0;
		const bad = ['SELECT VALUE 1', 'SELECT * FROM missing2980', 'SELECT VALUE 3'];
		for (const batch of [bad, bad.join('; ')]) {
			await assert.rejects(alasql.promise(batch), /missing2980/);
		}
	});

	it('keeps the yield count and selected database local to overlapping batches', async function () {
		const original = alasql.useid;
		let yields = 0;
		try {
			for (const id of [1, 2]) {
				alasql('CREATE DATABASE d2980_' + id + '; USE d2980_' + id);
				alasql('CREATE TABLE t (n INT); INSERT INTO t VALUES (' + id + ')');
			}
			options.yieldIntervalMs = 0;
			options.yieldFn = async () => {
				yields++;
			};
			const run = id =>
				alasql.promise(['USE d2980_' + id, 'SELECT VALUE n FROM t', 'SELECT VALUE n FROM t']);
			const rows = await Promise.all([run(1), run(2)]);
			assert.deepStrictEqual(
				rows.map(row => row.slice(1)),
				[
					[1, 1],
					[2, 2],
				]
			);
			assert.strictEqual(yields, 4);
		} finally {
			alasql.use(original);
			alasql('DROP DATABASE IF EXISTS d2980_1; DROP DATABASE IF EXISTS d2980_2');
		}
	});

	it('resumes in the batch database after an asynchronous source returns', async function () {
		const original = alasql.useid;
		const other = 'other2980';
		options.yieldIntervalMs = 0;
		options.yieldFn = async () => {};
		// Hold a query open while another caller selects a different database.
		alasql.from.WAIT2980 = (arg, opts, cb, idx, query) => {
			setTimeout(() => {
				alasql.use(other);
				cb([{n: 0}], idx, query);
			}, 0);
			return null;
		};
		try {
			for (const [id, n] of [
				['first2980', 1],
				[other, 2],
			]) {
				alasql('CREATE DATABASE ' + id + '; USE ' + id);
				alasql('CREATE TABLE nums (n INT); INSERT INTO nums VALUES (' + n + ')');
			}
			const wait = 'SELECT VALUE n FROM WAIT2980(1)';
			const results = [];
			for (const statement of [wait, 'IF 1=1 ' + wait, 'BEGIN ' + wait + '; END']) {
				const batch = ['USE first2980', statement, 'SELECT VALUE n FROM nums'];
				const text = batch.join('; ');
				results.push(await alasql.promise(batch), await alasql.promise(text), await callback(text));
			}
			for (const row of results) assert.strictEqual(row[2], 1);
		} finally {
			delete alasql.from.WAIT2980;
			alasql.use(original);
			alasql('DROP DATABASE IF EXISTS first2980; DROP DATABASE IF EXISTS other2980');
		}
	});

	it('reports a rejected yield to the callback', async function () {
		const error = new Error('stop here');
		options.yieldIntervalMs = 0;
		options.yieldFn = () => Promise.reject(error);
		await assert.rejects(callback(sql), error);
	});

	it('stops the array batch on a rejected yield', async function () {
		const error = new Error('stop here');
		options.yieldIntervalMs = 0;
		options.yieldFn = () => Promise.reject(error);
		await assert.rejects(alasql.promise(queries), error);
	});
});
