if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 3370 - a statement over a table function returns its own result', function () {
	const rows = [{a: 1}, {a: 2}];
	const functions = {
		ROWS3370: (arg, opts, cb, idx, query) => {
			cb(rows, idx, query);
			return rows;
		},
		NOTHING3370: (arg, opts, cb, idx, query) => {
			cb(rows, idx, query);
		},
		RESULT3370: (arg, opts, cb, idx, query) => cb(rows, idx, query),
	};

	before(function () {
		Object.assign(alasql.from, functions);
	});

	after(function () {
		for (const name in functions) delete alasql.from[name];
	});

	for (const name in functions) {
		it(`returns the result and gives it to the callback: ${name}`, function (done) {
			const sql = `SELECT COUNT(*) AS c FROM ${name}()`;
			assert.deepStrictEqual(alasql(sql), [{c: 2}]);
			let answer;
			const returned = alasql(sql, [], function (data) {
				answer = data;
			});
			assert.deepStrictEqual(returned, [{c: 2}]);
			assert.deepStrictEqual(answer, [{c: 2}]);
			done();
		});
	}

	it('returns the result when several sources answer at once', function () {
		const res = alasql('SELECT COUNT(*) AS c FROM ROWS3370() AS x, NOTHING3370() AS y');
		assert.deepStrictEqual(res, [{c: 4}]);
	});

	it('returns the result of a set operation and a subquery over a function', function () {
		assert.deepStrictEqual(alasql('SELECT 3 AS a UNION ALL SELECT a FROM ROWS3370()'), [
			{a: 3},
			{a: 1},
			{a: 2},
		]);
		assert.deepStrictEqual(alasql('SELECT (SELECT MAX(a) FROM NOTHING3370()) AS m'), [{m: 2}]);
	});

	for (const from of [
		'JSON("test2677.json")',
		'JSONL("test2677.jsonl")',
		'NDJSON("test1919.ndjson")',
	]) {
		const [source, name] = from.split('"');
		const file = `${source}"${__dirname}/${name}")`;
		it(`returns undefined without a callback while the file is read: ${from}`, function () {
			assert.strictEqual(alasql(`SELECT * FROM ${file}`), undefined);
		});

		it(`gives the rows to a promise: ${from}`, async function () {
			const data = await alasql.promise(`SELECT * FROM ${file}`);
			assert(data.length > 0);
		});
	}
});
