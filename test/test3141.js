if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 3141 - NULLS FIRST and LAST without a sort direction', function () {
	const data = [{v: 2}, {v: null}, {v: 1}];

	it('sorts ascending with NULLS FIRST', function () {
		const result = alasql('SELECT COLUMN v FROM ? ORDER BY v NULLS FIRST', [data]);
		assert.deepStrictEqual(result, [null, 1, 2]);
	});

	it('sorts ascending with NULLS LAST', function () {
		const result = alasql('SELECT COLUMN v FROM ? ORDER BY v NULLS LAST', [data]);
		assert.deepStrictEqual(result, [1, 2, null]);
	});

	it('keeps the column, direction and NULL placement when writing SQL back', function () {
		const sql = 'SELECT v FROM p ORDER BY v NULLS LAST, id DESC NULLS FIRST';
		assert.strictEqual(
			alasql.parse(sql).toString(),
			'SELECT v FROM p ORDER BY v ASC NULLS LAST, id DESC NULLS FIRST'
		);
	});
});
