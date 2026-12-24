// Stateless, so other modules import it directly; install() also keeps it on alasql.utils, where users reach it.

export var dateRegexp = /^\d{4}\.\d{2}\.\d{2} \d{2}:\d{2}:\d{2}/;

export function newDate(d) {
	if (typeof d === 'string') {
		if (dateRegexp.test(d)) {
			d = d.replace('.', '-').replace('.', '-');
		}
	}
	return new Date(d);
}

export default function install(alasql) {
	var stdfn = alasql.stdfn;
	//
	// Date functions
	//
	// (c) 2014, Andrey Gershun
	//

	/** Standard JavaScript data types */

	alasql.fn.Date = Object;
	alasql.fn.Date = Date;
	alasql.fn.Number = Number;
	alasql.fn.String = String;
	alasql.fn.Boolean = Boolean;

	/** Extend Object with properties */
	stdfn.EXTEND = alasql.utils.extend;

	stdfn.CHAR = String.fromCharCode.bind(String);
	stdfn.ASCII = function (a) {
		return a.charCodeAt(0);
	};

	/**
 Return first non-null argument
 See https://msdn.microsoft.com/en-us/library/ms190349.aspx
*/
	stdfn.COALESCE = function () {
		for (var i = 0; i < arguments.length; i++) {
			if (arguments[i] === null) continue;
			if (typeof arguments[i] == 'undefined') continue;
			if (typeof arguments[i] == 'number' && isNaN(arguments[i])) continue;
			return arguments[i];
		}
		return undefined;
	};

	stdfn.USER = function () {
		return 'alasql';
	};

	stdfn.OBJECT_ID = function (objid) {
		return !!alasql.tables[objid];
	};

	stdfn.DATE = function (d) {
		if (!isNaN(d) && d.length === 8)
			return new Date(+d.substr(0, 4), +d.substr(4, 2) - 1, +d.substr(6, 2));
		return newDate(d);
	};

	stdfn.NOW = function () {
		if (alasql.options.dateAsString) {
			var d = new Date();
			var s =
				d.getFullYear() +
				'-' +
				('0' + (d.getMonth() + 1)).substr(-2) +
				'-' +
				('0' + d.getDate()).substr(-2);
			s +=
				' ' +
				('0' + d.getHours()).substr(-2) +
				':' +
				('0' + d.getMinutes()).substr(-2) +
				':' +
				('0' + d.getSeconds()).substr(-2);
			s += '.' + ('00' + d.getMilliseconds()).substr(-3);
			return s;
		}
		return new Date();
	};

	stdfn.GETDATE = stdfn.NOW;
	stdfn.CURRENT_TIMESTAMP = stdfn.NOW;
	stdfn.LOCALTIMESTAMP = stdfn.NOW;

	function timeAsString(d) {
		return (
			('0' + d.getHours()).substr(-2) +
			':' +
			('0' + d.getMinutes()).substr(-2) +
			':' +
			('0' + d.getSeconds()).substr(-2) +
			'.' +
			('00' + d.getMilliseconds()).substr(-3)
		);
	}

	/**
	 * Returns the current local time, without time zone.
	 * @returns string as hh:mm:ss.mmm, as JavaScript has no type for a time without a date
	 */
	stdfn.LOCALTIME = function () {
		return timeAsString(new Date());
	};

	/**
	 * Returns the current local time with the offset of the time zone.
	 * @returns string as hh:mm:ss.mmm+hh:mm
	 */
	stdfn.CURRENT_TIME = function () {
		var d = new Date();
		var offset = -d.getTimezoneOffset();
		var minutes = Math.abs(offset);
		return (
			timeAsString(d) +
			(offset < 0 ? '-' : '+') +
			('0' + Math.floor(minutes / 60)).substr(-2) +
			':' +
			('0' + (minutes % 60)).substr(-2)
		);
	};

	/**
	 * Returns the current date, without time component.
	 * @returns date object without time component
	 */
	stdfn.CURDATE = stdfn.CURRENT_DATE = function () {
		var date = new Date();
		date.setHours(0, 0, 0, 0);
		if (alasql.options.dateAsString) {
			var s =
				date.getFullYear() +
				'-' +
				('0' + (date.getMonth() + 1)).substr(-2) +
				'-' +
				('0' + date.getDate()).substr(-2);
			return s;
		}
		return date;
	};

	// 	stdfn.GETDATE = function(){
	// 		var d = new Date();
	// 		var s = d.getFullYear()+"."+("0"+(d.getMonth()+1)).substr(-2)+"."+("0"+d.getDate()).substr(-2);
	// 		return s;
	// 	}

	stdfn.SECOND = function (d) {
		var d = newDate(d);
		return d.getSeconds();
	};

	stdfn.MINUTE = function (d) {
		var d = newDate(d);
		return d.getMinutes();
	};

	stdfn.HOUR = function (d) {
		var d = newDate(d);
		return d.getHours();
	};

	stdfn.DAYOFWEEK = stdfn.WEEKDAY = function (d) {
		var d = newDate(d);
		return d.getDay();
	};

	stdfn.DAY = stdfn.DAYOFMONTH = function (d) {
		var d = newDate(d);
		return d.getDate();
	};

	stdfn.MONTH = function (d) {
		var d = newDate(d);
		return d.getMonth() + 1;
	};

	stdfn.YEAR = function (d) {
		var d = newDate(d);
		return d.getFullYear();
	};

	var PERIODS = {
		year: 1000 * 3600 * 24 * 365,
		quarter: (1000 * 3600 * 24 * 365) / 4,
		month: 1000 * 3600 * 24 * 30,
		week: 1000 * 3600 * 24 * 7,
		day: 1000 * 3600 * 24,
		dayofyear: 1000 * 3600 * 24,
		weekday: 1000 * 3600 * 24,
		hour: 1000 * 3600,
		minute: 1000 * 60,
		second: 1000,
		millisecond: 1,
		microsecond: 0.001,
	};

	// T-SQL abbreviations of the date parts in PERIODS
	var PERIOD_ABBREVIATIONS = {
		yy: 'year',
		yyyy: 'year',
		qq: 'quarter',
		q: 'quarter',
		mm: 'month',
		m: 'month',
		dy: 'dayofyear',
		y: 'dayofyear',
		dd: 'day',
		d: 'day',
		wk: 'week',
		ww: 'week',
		dw: 'weekday',
		w: 'weekday',
		hh: 'hour',
		mi: 'minute',
		n: 'minute',
		ss: 'second',
		s: 'second',
		ms: 'millisecond',
		mcs: 'microsecond',
	};

	function datePart(period) {
		period = period.toLowerCase();
		return PERIOD_ABBREVIATIONS.hasOwnProperty(period) ? PERIOD_ABBREVIATIONS[period] : period;
	}

	function periodLength(period) {
		if (!PERIODS.hasOwnProperty(period)) {
			throw new Error('Unknown date part: ' + period);
		}
		return PERIODS[period];
	}

	alasql.stdfn.DATEDIFF = function (period, d1, d2) {
		var interval = newDate(d2).getTime() - newDate(d1).getTime();
		return (interval / periodLength(datePart(period))) | 0;
	};

	alasql.stdfn.DATEADD = function (period, interval, d) {
		var nd = newDate(d);
		var period = datePart(period);

		switch (period) {
			case 'year':
				nd.setFullYear(nd.getFullYear() + interval);
				break;
			case 'quarter':
				nd.setMonth(nd.getMonth() + interval * 3);
				break;
			case 'month':
				nd.setMonth(nd.getMonth() + interval);
				break;
			default:
				nd = new Date(nd.getTime() + interval * periodLength(period));
				break;
		}

		return nd;
	};

	alasql.stdfn.INTERVAL = function (interval, period) {
		return interval * PERIODS[period.toLowerCase()];
	};

	alasql.stdfn.DATE_ADD = alasql.stdfn.ADDDATE = function (d, interval) {
		var nd = newDate(d).getTime() + interval;
		return new Date(nd);
	};

	alasql.stdfn.DATE_SUB = alasql.stdfn.SUBDATE = function (d, interval) {
		var nd = newDate(d).getTime() - interval;
		return new Date(nd);
	};
}
