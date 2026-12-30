if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
	var fs = require('fs');
}

describe('Test 3248 - CSV and TAB export of SELECT * takes the columns of all rows', function () {
	const data = [{a: 1}, {a: 2, b: 3}, {c: 'x'}];
	const tabFile = __dirname + '/test3248.tab';

	after(function () {
		if (fs.existsSync(tabFile)) fs.unlinkSync(tabFile);
	});

	it('INTO CSV lists the columns of every row', function () {
		const res = alasql('SELECT * INTO CSV({headers: true}) FROM ?', [data]);
		assert.strictEqual(res, '\ufeff"a";"b";"c"\r\n1;;\r\n2;3;\r\n;;"x"\r\n');
	});

	it('INTO TAB lists the columns of every row', function () {
		alasql(`SELECT * INTO TAB("${tabFile}", {headers: true}) FROM ?`, [data]);
		assert.strictEqual(
			fs.readFileSync(tabFile, 'utf8'),
			'\ufeff"a"\t"b"\t"c"\r\n1\t\t\r\n2\t3\t\r\n\t\t"x"\r\n'
		);
	});

	it('INTO CSV keeps "undefined" for a missing value of a named column (4.x)', function () {
		const res = alasql('SELECT a, b INTO CSV({headers: true}) FROM ?', [[{a: 1}, {a: 2, b: 3}]]);
		assert.strictEqual(res, '\ufeff"a";"b"\r\n1;"undefined"\r\n2;3\r\n');
	});

	it('keeps null values as before', function () {
		const res = alasql('SELECT * INTO CSV({headers: true}) FROM ?', [[{a: 1, b: null}]]);
		assert.strictEqual(res, '\ufeff"a";"b"\r\n1;"null"\r\n');
	});
});
