if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3279'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - a statement returns what its INTO function returns`, function () {
	const src = [{id: 1}, {id: 2}, {id: 3}];

	let autocommit;

	before(function () {
		// intoTable of an engine is only used with AUTOCOMMIT on
		autocommit = alasql.options.autocommit;
		alasql.options.autocommit = true;
		alasql.into.T3279 = function (filename, opts, data, columns, cb) {
			let res = data;
			if (cb) res = cb(res);
			return res;
		};
		alasql.engines.T3279 = {
			intoTable: function (databaseid, tableid, value, columns, cb) {
				if (cb) cb(value);
				return value;
			},
		};
		alasql('CREATE DATABASE test' + testId + '; USE test' + testId);
		alasql('CREATE TABLE ext');
	});

	after(function () {
		delete alasql.into.T3279;
		delete alasql.engines.T3279;
		alasql.options.autocommit = autocommit;
		alasql('DROP DATABASE test' + testId);
	});

	it('A) Returns the list of the INTO function, with a FROM', function () {
		const res = alasql('SELECT id INTO T3279() FROM ?', [src]);
		assert.deepStrictEqual(res, src);
	});

	it('B) Returns the list of the INTO function, without a FROM', function () {
		const res = alasql('SELECT 1 AS a INTO T3279()');
		assert.deepStrictEqual(res, [{a: 1}]);
	});

	it('C) Returns the same value the callback gets', function () {
		let got;
		const res = alasql('SELECT id INTO T3279() FROM ?', [src], function (data) {
			got = data;
			return data;
		});
		assert.deepStrictEqual(got, src);
		assert.deepStrictEqual(res, src);
	});

	it('D) Returns the list of intoTable of an external database', function () {
		const db = alasql.databases['test' + testId];
		db.engineid = 'T3279';
		try {
			const res = alasql('SELECT id INTO ext FROM ?', [src]);
			assert.deepStrictEqual(res, src);
		} finally {
			delete db.engineid;
		}
	});
});
