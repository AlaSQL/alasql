if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

/*
	Test for issue #379

	The files are served by the test itself, so no internet is needed. In the browser they come
	from the server of browserTestRunner.js.
*/

var test = 418;

describe.skip('Test ' + test + ' Load data from a URL', function () {
	var server, baseUrl;

	before(function (done) {
		alasql('CREATE DATABASE test' + test + '; USE test' + test);
		if (typeof exports !== 'object') {
			baseUrl = location.origin + '/test/';
			return done();
		}
		var fs = require('fs');
		var path = require('path');
		server = require('http').createServer(function (req, res) {
			fs.readFile(path.join(__dirname, path.basename(req.url)), function (err, data) {
				res.statusCode = err ? 404 : 200;
				res.end(err ? 'Not found' : data);
			});
		});
		// Port 0 is a free port picked by the system. ALASQL_TEST_PORT is for a sandbox with one open port.
		server.listen(Number(process.env.ALASQL_TEST_PORT) || 0, '127.0.0.1', function () {
			baseUrl = 'http://127.0.0.1:' + server.address().port + '/';
			done();
		});
	});

	after(function (done) {
		alasql('DROP DATABASE test' + test);
		if (!server) return done();
		if (server.closeAllConnections) server.closeAllConnections();
		server.close(function () {
			done();
		});
	});

	async function count(file, headers) {
		var type = file.split('.').pop().toUpperCase();
		return alasql.promise(
			'VALUE OF SELECT COUNT(*) FROM ' + type + '(?,{headers:' + headers + '})',
			[baseUrl + file]
		);
	}

	it('A) .xlsx', async function () {
		assert.equal(await count('test411.xlsx', true), 4);
	});

	it('B) .xls', async function () {
		assert.equal(await count('test168.xls', true), 5);
	});

	it('C) .json', async function () {
		assert.equal(await count('test157.json', false), 3);
	});

	it('D) .txt', async function () {
		assert.equal(await count('test157.txt', false), 8);
	});

	it('E) .csv', async function () {
		assert.equal(await count('test157a.csv', false), 5);
	});

	it('F) loadBinaryFile', async function () {
		var data = await new Promise(function (resolve, reject) {
			alasql.utils.loadBinaryFile(baseUrl + 'test2112.dat', true, resolve, reject);
		});
		assert.equal(data, 'ï¿½');
	});

	// The server does not speak TLS, so the request connects to it, fails, and the error is passed on
	if (typeof exports === 'object') {
		it('G) https is fetched too and its error is passed on', async function () {
			var connected = false;
			server.once('connection', function () {
				connected = true;
			});
			var url = baseUrl.replace('http:', 'https:') + 'test157.json';
			await assert.rejects(alasql.promise('SELECT * FROM JSON(?)', [url]));
			assert.equal(connected, true);
		});
	}
});
