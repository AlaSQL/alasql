if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 3248 - INTO CSV and TAB export the columns of all rows', function () {
	const data = [{a: 1}, {a: 2, b: 3}, {c: 'x', a: 4}];

	it('A) SELECT * INTO CSV has a column that the first row does not have', function () {
		assert.strictEqual(
			alasql('SELECT * INTO CSV({headers: true, utf8Bom: false}) FROM ?', [data]),
			'"a";"b";"c"\r\n1;;\r\n2;3;\r\n4;;"x"\r\n'
		);
	});

	it('B) SELECT * INTO TAB does too', function () {
		assert.strictEqual(
			alasql('SELECT * INTO TAB({headers: false}) FROM ?', [data]),
			alasql('SELECT * INTO CSV({headers: false}) FROM ?', [data])
		);
	});

	it('C) Rows that all have the same columns are exported as before', function () {
		assert.strictEqual(
			alasql('SELECT * INTO CSV({headers: true, utf8Bom: false}) FROM ?', [
				[
					{b: 1, a: 0},
					{a: 'y', b: ''},
				],
			]),
			'"b";"a"\r\n1;0\r\n;"y"\r\n'
		);
	});

	it('D) A listed column that a row does not have is empty', function () {
		assert.strictEqual(
			alasql('SELECT a, b INTO CSV({headers: true, utf8Bom: false}) FROM ?', [data]),
			'"a";"b"\r\n1;\r\n2;3\r\n4;\r\n'
		);
	});

	it('E) No rows give no columns', function () {
		assert.strictEqual(alasql('SELECT * INTO CSV({headers: false}) FROM ?', [[]]), '');
	});
});
