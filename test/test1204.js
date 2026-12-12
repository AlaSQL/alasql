if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
} else {
	__dirname = '.';
}

describe('Test 1204 - Date values compare by time in =, <>, ==, !== and IN', function () {
	var may = function () {
		return new Date(Date.UTC(2016, 4, 20));
	};
	var data;

	beforeEach(function () {
		data = [
			{sdate: may(), sales: 82},
			{sdate: new Date(Date.UTC(2015, 9, 22)), sales: 99},
		];
	});

	var sales = function (sql, params) {
		return alasql(sql, params).map(function (row) {
			return row.sales;
		});
	};

	it('1. = finds the row with an equal Date parameter', function () {
		assert.deepEqual(sales('SELECT sales FROM ? WHERE sdate = ?', [data, may()]), [82]);
	});

	it('2. <> keeps only the rows with a different Date', function () {
		assert.deepEqual(sales('SELECT sales FROM ? WHERE sdate <> ?', [data, may()]), [99]);
	});

	it('3. == finds the row with an equal Date parameter', function () {
		assert.deepEqual(sales('SELECT sales FROM ? WHERE sdate == ?', [data, may()]), [82]);
	});

	it('4. !== keeps only the rows with a different Date', function () {
		assert.deepEqual(sales('SELECT sales FROM ? WHERE sdate !== ?', [data, may()]), [99]);
	});

	it('5. IN finds a row whose Date is listed', function () {
		assert.deepEqual(sales('SELECT sales FROM ? WHERE sdate IN (?)', [data, may()]), [82]);
	});

	it('6. NOT IN drops a row whose Date is listed', function () {
		assert.deepEqual(sales('SELECT sales FROM ? WHERE sdate NOT IN (?)', [data, may()]), [99]);
	});

	it('7. = on two columns holding equal Dates', function () {
		var rows = [
			{a: may(), b: may(), n: 1},
			{a: may(), b: new Date(Date.UTC(2015, 9, 22)), n: 2},
		];
		assert.deepEqual(
			alasql('SELECT n FROM ? WHERE a = b', [rows]).map(function (r) {
				return r.n;
			}),
			[1]
		);
	});

	it('8. a Date is still not equal to a different type', function () {
		assert.deepEqual(sales('SELECT sales FROM ? WHERE sdate = ?', [data, 'x']), []);
		assert.deepEqual(sales('SELECT sales FROM ? WHERE sdate = ?', [data, 5]), []);
	});

	it('9. an invalid Date equals nothing, not even itself', function () {
		var rows = [{sdate: new Date(NaN), sales: 1}];
		assert.deepEqual(sales('SELECT sales FROM ? WHERE sdate = ?', [rows, new Date(NaN)]), []);
	});
});
