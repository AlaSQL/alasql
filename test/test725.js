if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
} else {
	__dirname = '.';
}

describe('Test 725 - set operations over files', function () {
	var file = __dirname + '/test725-rows.txt';

	it('1. UNION of two SELECTs over a file', function (done) {
		alasql(
			'SELECT COUNT(*) AS n FROM JSON("' +
				file +
				'") UNION SELECT COUNT(*) AS n FROM JSON("' +
				file +
				'")',
			[],
			function (res, err) {
				assert.ifError(err);
				assert.deepEqual(res, [{n: 3}]);
				done();
			}
		);
	});

	it('2. UNION ALL of two SELECTs over a file', function (done) {
		alasql(
			'SELECT a FROM JSON("' + file + '") UNION ALL SELECT a FROM JSON("' + file + '")',
			[],
			function (res, err) {
				assert.ifError(err);
				assert.deepEqual(
					res.map(r => r.a),
					[1, 2, 3, 1, 2, 3]
				);
				done();
			}
		);
	});

	it('3. EXCEPT and INTERSECT of two SELECTs over a file', async function () {
		var sql = 'SELECT a FROM JSON("' + file + '") ';
		var except = await alasql.promise(
			sql + 'EXCEPT SELECT a FROM JSON("' + file + '") WHERE a > 1'
		);
		assert.deepEqual(except, [{a: 1}]);
		var intersect = await alasql.promise(
			sql + 'INTERSECT SELECT a FROM JSON("' + file + '") WHERE a > 1'
		);
		assert.deepEqual(intersect, [{a: 2}, {a: 3}]);
	});

	it('4. UNION ALL of a SELECT over a file and one over a parameter', async function () {
		var res = await alasql.promise('SELECT a FROM JSON("' + file + '") UNION ALL SELECT a FROM ?', [
			[{a: 9}],
		]);
		assert.deepEqual(
			res.map(r => r.a),
			[1, 2, 3, 9]
		);
	});
});
