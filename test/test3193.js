if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3193';

describe(`Test ${testId} - a modifier on a later SELECT of a set operation`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
		alasql('CREATE TABLE A (a INT); INSERT INTO A VALUES (3), (1)');
		alasql('CREATE TABLE C (a INT); INSERT INTO C VALUES (5), (4), (1)');
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	const modifiers = ['VALUE', 'ROW', 'COLUMN', 'MATRIX', 'INDEX', 'TEXTSTRING', 'RECORDSET'];

	it('A) UNION ALL reads every row of the later SELECT, whatever its modifier', function () {
		const res = modifiers.map(m => alasql(`SELECT a FROM A UNION ALL SELECT ${m} a FROM C`));
		const rows = [{a: 3}, {a: 1}, {a: 5}, {a: 4}, {a: 1}];
		assert.deepStrictEqual(
			res,
			modifiers.map(() => rows)
		);
	});

	it('B) A later SELECT in parentheses with a LIMIT', function () {
		const res = alasql('SELECT a FROM A UNION ALL (SELECT COLUMN a FROM C LIMIT 1)');
		assert.deepStrictEqual(res, [{a: 3}, {a: 1}, {a: 5}]);
	});

	it('C) UNION, EXCEPT and INTERSECT give the rows they give without the modifier', function () {
		const queries = [
			'SELECT a FROM A UNION SELECT %s a FROM C',
			'SELECT a FROM A EXCEPT SELECT %s a FROM C',
			'SELECT a FROM A INTERSECT SELECT %s a FROM C',
		];
		const res = queries.map(q => modifiers.map(m => alasql(q.replace('%s', m))));
		assert.deepStrictEqual(
			res,
			queries.map(q => modifiers.map(() => alasql(q.replace('%s', ''))))
		);
		assert.deepStrictEqual(res[1][0], [{a: 3}]);
		assert.deepStrictEqual(res[2][0], [{a: 1}]);
	});

	it('D) The modifier of the first SELECT still applies to the whole result', function () {
		const res = [
			alasql('SELECT COLUMN a FROM A UNION ALL SELECT VALUE a FROM C'),
			alasql('SELECT VALUE a FROM A UNION ALL SELECT COLUMN a FROM C'),
		];
		assert.deepStrictEqual(res, [[3, 1, 5, 4, 1], 3]);
	});

	it('E) With CORRESPONDING', function () {
		const queries = [
			'SELECT a FROM A UNION ALL CORRESPONDING SELECT %s a FROM C',
			'SELECT a FROM A UNION CORRESPONDING SELECT %s a FROM C',
			'SELECT a FROM A EXCEPT CORRESPONDING SELECT %s a FROM C',
			'SELECT a FROM A INTERSECT CORRESPONDING SELECT %s a FROM C',
		];
		const res = queries.map(q => modifiers.map(m => alasql(q.replace('%s', m))));
		assert.deepStrictEqual(
			res,
			queries.map(q => modifiers.map(() => alasql(q.replace('%s', ''))))
		);
		assert.deepStrictEqual(res[0][0], [{a: 3}, {a: 1}, {a: 5}, {a: 4}, {a: 1}]);
	});
});
