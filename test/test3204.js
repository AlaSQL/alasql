if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3204'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId} - CASE in an argument of a table function in FROM`, function () {
	it('CASE WHEN in an argument of RANGE', function () {
		assert.deepEqual(
			alasql('SELECT COLUMN _ FROM RANGE(1, CASE WHEN 1 = 1 THEN 3 ELSE 2 END)'),
			[1, 2, 3]
		);
	});

	it('CASE with an else branch taken', function () {
		assert.deepEqual(
			alasql('SELECT COLUMN _ FROM RANGE(1, CASE WHEN 1 = 2 THEN 3 ELSE 2 END)'),
			[1, 2]
		);
	});

	it('CASE expression WHEN in an argument of RANGE', function () {
		assert.deepEqual(
			alasql('SELECT COLUMN _ FROM RANGE(1, CASE 2 WHEN 2 THEN 3 ELSE 1 END)'),
			[1, 2, 3]
		);
	});

	it('CASE in an argument of a table function in JOIN', function () {
		assert.deepEqual(
			alasql(
				'SELECT COLUMN b._ FROM RANGE(1, 1) a JOIN RANGE(1, CASE WHEN 1 = 1 THEN 2 ELSE 1 END) b'
			),
			[1, 2]
		);
	});
});
