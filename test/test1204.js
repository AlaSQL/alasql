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
		assert.deepEqual(sales('SELECT sales FROM ? WHERE sdate = ?', [rows, rows[0].sdate]), []);
		assert.deepEqual(sales('SELECT sales FROM ? WHERE sdate == ?', [rows, rows[0].sdate]), []);
	});

	[true, false].forEach(function (cache) {
		describe('with cache ' + cache, function () {
			var previous;
			beforeEach(function () {
				previous = alasql.options.cache;
				alasql.options.cache = cache;
			});
			afterEach(function () {
				alasql.options.cache = previous;
			});

			it('preserves Dates in scalar subqueries and comparisons', function () {
				var rows = [{sdate: may()}];
				var chosen = alasql('SELECT (SELECT sdate FROM ?) AS chosen', [rows])[0].chosen;
				assert.ok(chosen instanceof Date);
				assert.strictEqual(chosen.getTime(), may().getTime());
				assert.deepEqual(
					sales('SELECT sales FROM ? WHERE sdate = (SELECT sdate FROM ?)', [data, rows]),
					[82]
				);
			});

			['IN', 'NOT IN'].forEach(function (op) {
				it(op + ' compares dates in ordinary and correlated subqueries', function () {
					var rows = [{sdate: may(), sales: 82}];
					// The last row has the same time as the first but must miss the correlated lookup.
					var outer = data.concat([{sdate: may(), sales: 100}]);
					var sql = 'SELECT a.sales FROM ? a WHERE a.sdate ' + op + ' (SELECT b.sdate FROM ? b';
					assert.deepEqual(sales(sql + ')', [outer, rows]), op === 'IN' ? [82, 100] : [99]);
					assert.deepEqual(
						sales(sql + ' WHERE b.sales = a.sales)', [outer, rows]),
						op === 'IN' ? [82] : [99, 100]
					);
				});

				it(op + ' does not match invalid dates', function () {
					var rows = [{sdate: new Date(NaN), sales: 1}];
					var sql = 'SELECT sales FROM ? WHERE sdate ' + op;
					var expected = op === 'IN' ? [] : [1];
					assert.deepEqual(sales(sql + ' (?)', [rows, new Date(NaN)]), expected);
					assert.deepEqual(sales(sql + ' (SELECT sdate FROM ?)', [rows, rows]), expected);
				});
			});
		});
	});
});
