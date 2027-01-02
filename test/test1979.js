if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

/*
  Test for issue #1979
*/

var test = '1979'; // insert test file number

describe('Test ' + test + ' - date functions in the parser', function () {
	var dateAsString = alasql.options.dateAsString;

	before(function () {
		alasql('CREATE DATABASE test' + test + '; USE test' + test);
		alasql.options.dateAsString = true;
	});

	after(function () {
		alasql.options.dateAsString = dateAsString;
		alasql('DROP DATABASE test' + test);
	});

	function funcid(sql) {
		return alasql.parse(sql).statements[0].columns[0].funcid.toUpperCase();
	}

	it('1. The current date and time', function () {
		var timestamp = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}$/;
		assert.match(alasql('SELECT VALUE NOW()'), timestamp);
		assert.match(alasql('SELECT VALUE GETDATE()'), timestamp);
		assert.match(alasql('SELECT VALUE CURRENT_TIMESTAMP'), timestamp);
		assert.match(alasql('SELECT VALUE CURRENT_TIMESTAMP()'), timestamp);

		var date = /^\d{4}-\d{2}-\d{2}$/;
		assert.match(alasql('SELECT VALUE CURRENT_DATE'), date);
		assert.match(alasql('SELECT VALUE CURRENT_DATE()'), date);
		assert.match(alasql('SELECT VALUE CURDATE()'), date);
	});

	it('2. CURRENT_TIMESTAMP() is the same as CURRENT_TIMESTAMP', function () {
		assert.equal(funcid('SELECT CURRENT_TIMESTAMP()'), 'CURRENT_TIMESTAMP');
		assert.deepStrictEqual(Object.keys(alasql('SELECT CURRENT_TIMESTAMP()')[0]), [
			'CURRENT_TIMESTAMP',
		]);
		alasql('CREATE TABLE log (id INT, at DATETIME DEFAULT CURRENT_TIMESTAMP())');
		alasql('INSERT INTO log (id) VALUES (1)');
		assert.ok(alasql('SELECT VALUE at FROM log'));
		assert.equal(funcid('SELECT CURRENT_TIMESTAMP ( )'), 'CURRENT_TIMESTAMP');

		// It is still free as the name of a table
		alasql('CREATE TABLE current_timestamp (a INT)');
		assert.deepStrictEqual(alasql('SELECT a FROM current_timestamp'), []);
	});

	it('3. The parts of a date', function () {
		var sql = function (name) {
			return 'SELECT VALUE ' + name + "('2008-10-12 13:14:15')";
		};
		assert.equal(alasql(sql('YEAR')), 2008);
		assert.equal(alasql(sql('MONTH')), 10);
		assert.equal(alasql(sql('DAY')), 12);
		assert.equal(alasql(sql('DAYOFMONTH')), 12);
		assert.equal(alasql(sql('DAYOFWEEK')), 0);
		assert.equal(alasql(sql('WEEKDAY')), 0);
		assert.equal(alasql(sql('HOUR')), 13);
		assert.equal(alasql(sql('MINUTE')), 14);
		assert.equal(alasql(sql('SECOND')), 15);
	});

	it('4. The name of a date function is free as an alias', function () {
		[
			'NOW',
			'GETDATE',
			'SECOND',
			'MINUTE',
			'HOUR',
			'DAY',
			'DAYOFWEEK',
			'DAYOFMONTH',
			'WEEK',
			'MONTH',
			'QUARTER',
			'YEAR',
			'DATE',
		].forEach(function (name) {
			assert.deepStrictEqual(alasql('SELECT 1 AS ' + name), [{[name]: 1}]);
			assert.deepStrictEqual(alasql('SELECT 1 AS ' + name.toLowerCase()), [
				{[name.toLowerCase()]: 1},
			]);
		});
		assert.equal(alasql("SELECT YEAR('2008-10-12') AS year")[0].year, 2008);
	});

	it('5. The name of a date function is free as a table and a column, also before a parenthesis', function () {
		alasql('CREATE TABLE month (year INT, day INT, second INT)');
		alasql('INSERT INTO month (year, day, second) VALUES (2008, 12, 15)');
		assert.deepStrictEqual(alasql('SELECT year, day, second FROM month WHERE day = 12'), [
			{year: 2008, day: 12, second: 15},
		]);
	});

	it('6. INTERVAL takes each unit', function () {
		var ms = {
			microsecond: 0.001,
			millisecond: 1,
			second: 1000,
			minute: 60000,
			hour: 3600000,
			day: 86400000,
			weekday: 86400000,
			week: 604800000,
			month: 2592000000,
			quarter: 7884000000,
			year: 31536000000,
		};
		for (var unit in ms) {
			assert.equal(alasql('SELECT VALUE INTERVAL 1 ' + unit), ms[unit]);
			assert.equal(alasql('SELECT VALUE INTERVAL 1 ' + unit.toUpperCase()), ms[unit]);
		}
	});

	it('7. Add and subtract an interval', function () {
		var day = function (sql) {
			return alasql('SELECT VALUE ' + sql).getDate();
		};
		assert.equal(day('DATE_ADD(DATE("20081012"), INTERVAL 10 DAY)'), 22);
		assert.equal(day('ADDDATE(DATE("20081012"), INTERVAL 10 DAY)'), 22);
		assert.equal(day('DATE_SUB(DATE("20081012"), INTERVAL 10 DAY)'), 2);
		assert.equal(day('SUBDATE(DATE("20081012"), INTERVAL 10 DAY)'), 2);
		assert.equal(day('DATE_ADD(DATE("20081012"), 24 * 3600 * 1000)'), 13);
	});

	it('8. A name that is not an interval unit is a syntax error', function () {
		['nosuch', 'DAYS', 'DAYOFYEAR', 'DAYOFMONTH'].forEach(function (unit) {
			assert.throws(function () {
				alasql.parse('SELECT DATE_ADD(NOW(), INTERVAL 10 ' + unit + ')');
			}, /Unknown interval unit/);
		});
		// The error leaves nothing behind for the next statement
		assert.equal(alasql('SELECT VALUE 1'), 1);
	});

	it('9. DAYOFYEAR is still a date part of DATEADD', function () {
		assert.equal(alasql("SELECT VALUE DATEADD(DAYOFYEAR, 10, '2008-10-12 12:00')").getDate(), 22);
	});
});
