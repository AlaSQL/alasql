if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
} else {
	__dirname = '.';
}

let testId = '2677';

describe(`Test ${testId} - file sources report read and parse errors in one place`, function () {
	const rows = [
		{a: 1, b: 'x'},
		{a: 2, b: 'y'},
	];
	const cities = [
		{City: 'Moscow', Population: 11500000},
		{City: 'Minsk', Population: 2500000},
		{City: 'Kyoto', Population: 3000000},
		{City: 'Tokyo', Population: 7000000},
		{City: 'Mexico', Population: 12000000},
	];
	const lines = [{0: 'one'}, {0: 2}, {0: 'three'}];

	const sources = [
		{from: 'JSON', file: 'test2677.json', rows, bad: 'test2677-bad.json', error: /JSON/},
		{from: 'JSONL', file: 'test2677.jsonl', rows, bad: 'test2677-bad.jsonl', error: /line 1/},
		{from: 'NDJSON', file: 'test2677.jsonl', rows, bad: 'test2677-bad.jsonl', error: /line 1/},
		{from: 'TXT', file: 'test2677.txt', rows: lines},
		{from: 'CSV', file: 'test2677.csv', rows},
		{from: 'TSV', file: 'test2677.tab', rows},
		{from: 'XLSX', file: 'test168.xlsx', rows: cities, bad: 'test2677-bad.xlsx', error: /ZIP/},
	];

	const sql = (from, file) => `SELECT * FROM ${from}("${__dirname}/${file}")`;

	// Fail instead of hanging when the query never answers
	function settle(promise) {
		return Promise.race([
			promise,
			new Promise((resolve, reject) => setTimeout(() => reject(new Error('did not settle')), 1000)),
		]);
	}

	function callback(sql) {
		return settle(
			new Promise((resolve, reject) =>
				alasql(sql, [], (res, err) => (err ? reject(err) : resolve(res)))
			)
		);
	}

	const isMissing = err => err.code === 'ENOENT';

	sources.forEach(({from, file, rows, bad, error}) => {
		it(`${from} gives the rows of a file`, async function () {
			assert.deepStrictEqual(await settle(alasql.promise(sql(from, file))), rows);
			assert.deepStrictEqual(await callback(sql(from, file)), rows);
		});

		it(`${from} rejects a missing file`, async function () {
			await assert.rejects(settle(alasql.promise(sql(from, 'test2677-missing.x'))), isMissing);
			await assert.rejects(callback(sql(from, 'test2677-missing.x')), isMissing);
		});

		if (bad) {
			it(`${from} rejects content that cannot be parsed`, async function () {
				await assert.rejects(settle(alasql.promise(sql(from, bad))), error);
				await assert.rejects(callback(sql(from, bad)), error);
			});
		}
	});

	it('A file source called directly reads synchronously', function () {
		assert.deepStrictEqual(alasql.from.JSON(__dirname + '/test2677.json'), rows);
		assert.deepStrictEqual(alasql.from.CSV(__dirname + '/test2677.csv'), rows);
		assert.throws(() => alasql.from.TXT(__dirname + '/test2677-missing.txt'), isMissing);
		assert.throws(() => alasql.from.CSV(__dirname + '/test2677-missing.csv'), isMissing);
	});

	it('CSV text with a line break is read as content', function () {
		assert.deepStrictEqual(alasql('SELECT * FROM CSV(?)', ['a,b\n1,x\n2,y']), rows);
		assert.deepStrictEqual(alasql('SELECT * FROM TSV(?)', ['a\tb\n1\tx\n2\ty']), rows);
	});
});
