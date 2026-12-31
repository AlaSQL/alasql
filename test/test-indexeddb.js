if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');

	describe('SHOW INDEXEDDB DATABASES', function () {
		const sql = 'SHOW INDEXEDDB DATABASES';
		const original = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');

		afterEach(function () {
			if (original) Object.defineProperty(globalThis, 'indexedDB', original);
			else delete globalThis.indexedDB;
		});

		it('passes a failed listing to the callback', async function () {
			const error = new Error('Cannot list databases');
			globalThis.indexedDB = {databases: () => Promise.reject(error)};
			const result = await new Promise(resolve => {
				alasql(sql, (rows, err) => resolve([rows, err]));
			});
			assert.deepStrictEqual(result, [null, error]);
		});

		it('rejects alasql.promise with the original error', async function () {
			const error = new Error('Cannot list databases');
			globalThis.indexedDB = {databases: () => Promise.reject(error)};
			await assert.rejects(alasql.promise(sql), err => err === error);
		});

		it('reports an unsupported listing when IndexedDB is absent', async function () {
			delete globalThis.indexedDB;
			await assert.rejects(alasql.promise(sql), /SHOW DATABASE is not supported/);
		});

		it('filters the available databases with LIKE', async function () {
			globalThis.indexedDB = {databases: async () => [{name: 'east'}, {name: 'west'}]};
			assert.deepStrictEqual(await alasql.promise(sql + " LIKE 'ea%'"), [{databaseid: 'east'}]);
		});
	});
}
