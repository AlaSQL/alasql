if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 3351 - INTO CSV and TAB write empty fields for null and undefined', function () {
	it('writes empty fields for null, missing keys, and SQL NULL in CSV', function () {
		var data = [{a: 1, b: null}, {a: 2}, {a: 3, b: 'null'}, {a: 4, b: 0}];
		var res = alasql('SELECT a, b INTO CSV({headers:true, utf8Bom:false}) FROM ?', [data]);
		assert.equal(res, '"a";"b"\r\n1;\r\n2;\r\n3;"null"\r\n4;0\r\n');

		var nullExpr = alasql('SELECT a, NULL AS b INTO CSV({headers:true, utf8Bom:false}) FROM ?', [
			[{a: 1}],
		]);
		assert.equal(nullExpr, '"a";"b"\r\n1;\r\n');
	});

	it('writes empty fields for null and missing keys with TAB and tab separator', function () {
		var data = [{a: 1, b: null}, {a: 2}];
		var tabRes = alasql(
			'SELECT a, b INTO CSV({headers:true, utf8Bom:false, separator:"\\t"}) FROM ?',
			[data]
		);
		assert.equal(tabRes, '"a"\t"b"\r\n1\t\r\n2\t\r\n');

		var viaTab = alasql('SELECT a, b INTO TAB({headers:true, utf8Bom:false}) FROM ?', [data]);
		assert.equal(viaTab, '"a";"b"\r\n1;\r\n2;\r\n');
	});
});
