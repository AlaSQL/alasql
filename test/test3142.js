if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
} else {
	__dirname = '.';
}

let testId = '3142';

describe(`Test ${testId} - file source errors reject the promise`, function () {
	// Fail instead of hanging when the promise never settles
	function settle(promise) {
		return Promise.race([
			promise,
			new Promise((resolve, reject) =>
				setTimeout(() => reject(new Error('promise did not settle')), 1000)
			),
		]);
	}

	it('A) TXT with a missing file rejects', async function () {
		await assert.rejects(
			settle(alasql.promise('SELECT * FROM TXT("' + __dirname + '/test3142-missing.txt")')),
			error => error instanceof Error && error.code === 'ENOENT'
		);
	});

	it('B) JSONL with a bad line rejects', async function () {
		await assert.rejects(
			settle(alasql.promise('SELECT * FROM JSONL("' + __dirname + '/test3142.jsonl")')),
			/Could not parse JSON at line 1/
		);
	});

	it('C) NDJSON with a bad line rejects', async function () {
		await assert.rejects(
			settle(alasql.promise('SELECT * FROM NDJSON("' + __dirname + '/test3142.jsonl")')),
			/Could not parse JSON at line 1/
		);
	});

	it('D) TXT with a missing file passes the error to the callback', function (done) {
		alasql(
			'SELECT * FROM TXT("' + __dirname + '/test3142-missing.txt")',
			[],
			function (result, error) {
				assert.strictEqual(result, null);
				assert.strictEqual(error.code, 'ENOENT');
				done();
			}
		);
	});

	it('E) JSONL with a bad line passes the error to the callback', function (done) {
		alasql('SELECT * FROM JSONL("' + __dirname + '/test3142.jsonl")', [], function (result, error) {
			assert.strictEqual(result, null);
			assert.match(error.message, /Could not parse JSON at line 1/);
			done();
		});
	});
});
