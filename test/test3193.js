if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3193'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - modifier in a later SELECT of a set operation`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
		alasql('CREATE TABLE A (a INT); INSERT INTO A VALUES (3), (1)');
		alasql('CREATE TABLE C (a INT); INSERT INTO C VALUES (5), (4)');
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	['VALUE', 'ROW', 'COLUMN', 'MATRIX', 'INDEX', 'TEXTSTRING'].forEach(function (modifier) {
		it(`UNION ALL with ${modifier} in the later SELECT`, function () {
			assert.deepEqual(alasql(`SELECT a FROM A UNION ALL SELECT ${modifier} a FROM C`), [
				{a: 3},
				{a: 1},
				{a: 5},
				{a: 4},
			]);
		});
	});

	it('UNION ALL with COLUMN and LIMIT in parentheses', function () {
		assert.deepEqual(alasql('SELECT a FROM A UNION ALL (SELECT COLUMN a FROM C LIMIT 1)'), [
			{a: 3},
			{a: 1},
			{a: 5},
		]);
	});

	it('UNION, EXCEPT and INTERSECT with VALUE in the later SELECT', function () {
		assert.deepEqual(
			alasql('SELECT a FROM A UNION SELECT VALUE a FROM C'),
			alasql('SELECT a FROM A UNION SELECT a FROM C')
		);
		assert.deepEqual(alasql('SELECT a FROM A EXCEPT SELECT VALUE a FROM C'), [{a: 3}, {a: 1}]);
		assert.deepEqual(alasql('SELECT a FROM A INTERSECT SELECT VALUE a FROM A'), [{a: 3}, {a: 1}]);
	});
});
