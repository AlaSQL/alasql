if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 3365 - a subquery in an expression needs its rows immediately', function () {
	const file = `JSON("${__dirname}/test2677.json")`;
	const error = /subquery in an expression cannot read an asynchronous source/i;
	let autocommit;

	before(function () {
		autocommit = alasql.options.autocommit;
		alasql('CREATE DATABASE test3365; CREATE TABLE test3365.t (a INT)');
		alasql.options.autocommit = true;
		alasql.databases.test3365.engineid = 'STORE3365';
		alasql.engines.STORE3365 = {};
	});

	after(function () {
		alasql.databases.test3365.engineid = undefined;
		delete alasql.engines.STORE3365;
		alasql.options.autocommit = autocommit;
		alasql('DROP DATABASE test3365');
	});

	for (const sql of [
		`SELECT a, (SELECT MAX(a) FROM ${file}) AS m FROM ?`,
		`SELECT a FROM ? WHERE a IN (SELECT a FROM ${file})`,
		`SELECT a FROM ? WHERE EXISTS(SELECT a FROM ${file})`,
		`SELECT a FROM ? WHERE a = ANY(SELECT a FROM ${file})`,
		`UPDATE ? SET a = (SELECT MAX(a) FROM ${file})`,
	]) {
		it(sql, async function () {
			const rows = [{a: 1}, {a: 7}];
			await assert.rejects(alasql.promise(sql, [rows]), error);
			assert.deepStrictEqual(rows, [{a: 1}, {a: 7}]);
		});
	}

	it('uses the callback, not the return value of the storage engine', function () {
		const select = alasql.compile('SELECT (SELECT a FROM test3365.t) AS a');
		let answer;
		let read = false;
		const row = {
			get a() {
				read = true;
				return 1;
			},
		};
		alasql.engines.STORE3365.fromTable = (db, table, cb, idx, query) => {
			answer = () => cb([row], idx, query);
			return null;
		};
		assert.throws(() => select(), error);
		answer();
		assert.strictEqual(read, false);

		alasql.engines.STORE3365.fromTable = (db, table, cb, idx, query) => {
			cb([{a: 2}], idx, query);
		};
		assert.deepStrictEqual(select(), [{a: 2}]);
	});
});
