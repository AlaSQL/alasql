if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test NULLIF and ISNULL', function () {
	after(function () {
		delete alasql.fn.nextnullif;
	});

	for (const name of ['NULLIF', 'ISNULL']) {
		it(`${name} evaluates each argument once and returns the value it compared`, function () {
			let calls = 0;
			alasql.fn.nextnullif = () => ++calls;
			const res = alasql(`SELECT ${name}(nextnullif(), nextnullif()) AS v`);
			assert.deepStrictEqual([res, calls], [[{v: 1}], 2]);
		});

		it(`${name} keeps the existing comparison and null handling`, function () {
			const rows = [{a: 1, b: '1'}, {a: 0, b: 2}, {a: false, b: 1}, {a: null, b: 9}, {b: 9}];
			const res = alasql(`SELECT COLUMN ${name}(a, b) FROM ?`, [rows]);
			assert.deepStrictEqual(res, [undefined, 0, false, null, undefined]);
		});
	}
});
