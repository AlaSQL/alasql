if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 3154 - INSERT SELECT from an asynchronous file source', function () {
	const insertIntoArray = 'INSERT INTO ? SELECT * FROM JSON(?)';
	let originalLoadFile;
	let reads;

	before(function () {
		alasql('CREATE DATABASE test3154; USE test3154; CREATE TABLE target (a INT)');
	});

	after(function () {
		alasql('DROP DATABASE test3154');
	});

	beforeEach(function () {
		originalLoadFile = alasql.utils.loadFile;
		reads = new Map();
		alasql.utils.loadFile = function (path, async, success, error) {
			reads.set(path, {success, error});
		};
	});

	afterEach(function () {
		alasql.utils.loadFile = originalLoadFile;
	});

	it('inserts into separate parameter arrays when reads complete out of order', async function () {
		const first = [{a: 0}];
		const second = [];
		const done = Promise.all([
			alasql.promise(insertIntoArray, [first, 'first.json']),
			alasql.promise(insertIntoArray, [second, 'second.json']),
		]);

		reads.get('second.json').success('[{"a":3}]');
		reads.get('first.json').success('[{"a":1},{"a":2}]');

		assert.deepStrictEqual(await done, [2, 1]);
		assert.deepStrictEqual(first, [{a: 0}, {a: 1}, {a: 2}]);
		assert.deepStrictEqual(second, [{a: 3}]);
	});

	it('reports the read error without changing the array or leaving a temporary table', async function () {
		const tables = () => Object.keys(alasql.databases.test3154.tables);
		const before = tables();
		const rows = [{a: 0}];
		const readError = new Error('could not read JSON');
		const done = alasql.promise(insertIntoArray, [rows, 'missing.json']).then(
			() => null,
			error => error
		);
		reads.get('missing.json').error(readError);

		assert.strictEqual(await done, readError);
		assert.deepStrictEqual(rows, [{a: 0}]);
		assert.deepStrictEqual(tables(), before);
	});

	it('also inserts asynchronously into a named table', async function () {
		const done = alasql.promise('INSERT INTO target SELECT * FROM JSON(?)', ['named.json']);
		reads.get('named.json').success('[{"a":4}]');

		assert.strictEqual(await done, 1);
		assert.deepStrictEqual(alasql('SELECT * FROM target'), [{a: 4}]);
	});

	it('updates the caller array before a synchronous SELECT calls back', function () {
		const rows = [{a: 0}];
		let callCount = 0;
		const count = alasql('INSERT INTO ? SELECT * FROM ?', [rows, [{a: 1}]], function (result) {
			callCount++;
			assert.strictEqual(result, 1);
			assert.deepStrictEqual(rows, [{a: 0}, {a: 1}]);
		});
		assert.strictEqual(count, 1);
		assert.strictEqual(callCount, 1);
	});

	it('throws an error raised before the SELECT returns, also with a callback, as in 4.x', function () {
		alasql('CREATE TABLE pk (a INT PRIMARY KEY); INSERT INTO pk VALUES (1)');
		let callCount = 0;
		assert.throws(function () {
			alasql('INSERT INTO pk SELECT * FROM ?', [[{a: 1}]], function () {
				callCount++;
			});
		});
		assert.strictEqual(callCount, 0);
		assert.deepStrictEqual(alasql('SELECT * FROM pk'), [{a: 1}]);
	});
});
