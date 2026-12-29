if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
	var fs = require('fs');
	var path = require('path');
	var vm = require('vm');

	let testId = '3129'; // Use the ID of the issue being fixed by this PR

	describe(`Test ${testId} - import and export files in a browser`, function () {
		const root = path.join(__dirname, '..');
		const scripts = ['modules/xlsx/xlsx.js', 'dist/alasql.js'].map(
			file => new vm.Script(fs.readFileSync(path.join(root, file), 'utf8'))
		);

		// The browser build in a page with stubs for what saving and picking a file needs
		function openPage(extra) {
			const page = {
				clicks: [],
				revoked: [],
				timers: [],
				console,
				ArrayBuffer,
				Uint8Array,
				Blob,
				location: {reload: function () {}.bind(null)},
				btoa,
				navigator: {userAgent: ''},
				setTimeout: (run, delay = 0) => page.timers.push({run, delay}),
				MouseEvent: class {
					constructor(type) {
						this.type = type;
					}
				},
				Event: class {
					constructor(file) {
						this.target = {files: [file]};
					}
				},
				FileReader: class {
					readAsArrayBuffer(file) {
						this.onload({target: {result: file.data}});
					}
				},
				URL: {
					blobs: [],
					createObjectURL: blob => 'blob:' + page.URL.blobs.push(blob),
					revokeObjectURL: url => page.revoked.push(url),
				},
				document: {
					getElementsByTagName: () => [],
					createElement: () => ({
						download: '',
						dispatchEvent(event) {
							const {href, download} = this;
							page.clicks.push({type: event.type, href, download});
						},
					}),
					createElementNS: () => page.document.createElement(),
				},
				...extra,
			};
			page.window = page.self = page;
			vm.createContext(page);
			scripts.forEach(script => script.runInContext(page));
			return page;
		}

		// Timers that are added while these run have to wait for the next call
		const runTimers = page => page.timers.splice(0).forEach(timer => timer.run());

		// The rows of a file that is picked in a file input
		async function pick(page, file, opts) {
			const data = new Uint8Array(fs.readFileSync(file)).buffer;
			const event = new page.Event({name: path.basename(file), data});
			const source = path.extname(file).slice(1);
			const rows = await new Promise((resolve, reject) =>
				page.alasql(`SELECT * FROM ${source}(?, ?)`, [event, opts], (res, err) =>
					err ? reject(err) : resolve(res)
				)
			);
			// deepStrictEqual fails on the arrays and objects of another vm context
			return JSON.parse(JSON.stringify(rows));
		}

		const bytes = async blob => Buffer.from(await blob.arrayBuffer());

		['xlsx', 'xls'].forEach(ext => {
			[
				{},
				{headers: false},
				{headers: true, range: 'A1:B3'},
				{headers: true, sheetid: 'USA', range: 'A1:B6'},
				{headers: true, sheetid: '*'},
			].forEach(opts => {
				it(`${ext} picked in a file input with ${JSON.stringify(opts)}`, async function () {
					const file = path.join(__dirname, 'test168.' + ext);
					const rows = await alasql.promise(`SELECT * FROM ${ext}(?, ?)`, [file, opts]);
					assert.ok(rows.length > 1);
					assert.deepStrictEqual(await pick(openPage(), file, opts), rows);
				});
			});
		});

		it('A saved file is a click on a download link in a later task', function () {
			const page = openPage();
			const blob = new Blob(['one'], {type: 'application/octet-stream'});
			page.alasql.utils.saveAs(blob, 'one.bin');
			assert.deepStrictEqual(page.clicks, []);

			runTimers(page);
			assert.deepStrictEqual(page.clicks, [{type: 'click', href: 'blob:1', download: 'one.bin'}]);
			assert.strictEqual(page.URL.blobs[0], blob);

			assert.deepStrictEqual(page.revoked, []);
			assert.deepStrictEqual(
				page.timers.map(timer => timer.delay),
				[40000]
			);
			runTimers(page);
			assert.deepStrictEqual(page.revoked, ['blob:1']);
		});

		it('A file without a name gets the name of the blob, or download', function () {
			const page = openPage();
			page.alasql.utils.saveAs(Object.assign(new Blob(['one']), {name: 'one.txt'}));
			page.alasql.utils.saveAs(new Blob(['two']));
			runTimers(page);
			assert.deepStrictEqual(
				page.clicks.map(click => click.download),
				['one.txt', 'download']
			);
		});

		it('Only UTF-8 text gets a byte order mark', async function () {
			const page = openPage();
			const cases = [
				{type: 'text/plain;charset=utf-8', saved: '\ufeffæ'},
				{type: 'application/xml;charset=utf-8', saved: '\ufeffæ'},
				{type: 'image/svg+xml;charset=utf-8', saved: '\ufeffæ'},
				{type: 'text/plain;charset=utf-8', noAutoBom: true, saved: 'æ'},
				{type: 'text/plain', saved: 'æ'},
				{type: 'application/octet-stream', saved: 'æ'},
			];
			for (const {type, noAutoBom, saved} of cases) {
				page.alasql.utils.saveAs(new Blob(['æ'], {type}), 'a', noAutoBom);
				const blob = page.URL.blobs.pop();
				assert.strictEqual(blob.type, type);
				assert.strictEqual((await bytes(blob)).toString(), saved);
			}
		});

		it('Several exports in a row give a file each', async function () {
			const page = openPage();
			const rows = [
				{a: 1, b: 'æ'},
				{a: 2, b: 'y'},
			];
			['JSON', 'TXT', 'CSV', 'XLS', 'XLSX'].forEach(into =>
				page.alasql(`SELECT * INTO ${into}("test3129.${into.toLowerCase()}") FROM ?`, [rows])
			);
			runTimers(page);
			assert.deepStrictEqual(
				page.clicks.map(({href, download}) => [href, download]),
				[
					['blob:1', 'test3129.json'],
					['blob:2', 'test3129.txt'],
					['blob:3', 'test3129.csv'],
					['blob:4', 'test3129.xls'],
					['blob:5', 'test3129.xlsx'],
				]
			);

			const files = await Promise.all(page.URL.blobs.map(bytes));
			assert.deepStrictEqual(JSON.parse(files[0].toString().replace(/^\ufeff/, '')), rows);
			const XLSX = require('../modules/xlsx/xlsx.js');
			const sheet = XLSX.read(files[4], {type: 'buffer'}).Sheets['Sheet 1'];
			assert.deepStrictEqual(XLSX.utils.sheet_to_json(sheet), rows);
		});

		it('The functions of old browsers are not used', async function () {
			const fail = () => assert.fail('a function for old browsers was called');
			const page = openPage({btoa: fail, navigator: {userAgent: '', msSaveOrOpenBlob: fail}});
			const file = path.join(__dirname, 'test168.xlsx');
			assert.strictEqual((await pick(page, file, {})).length, 5);

			page.alasql.utils.saveAs(new Blob(['one']), 'one.txt');
			runTimers(page);
			assert.strictEqual(page.clicks.length, 1);
		});

		it('saveAs is only there in a page', function () {
			assert.strictEqual(typeof openPage().alasql.utils.saveAs, 'function');
			const worker = openPage({importScripts: function () {}.bind(null)});
			assert.strictEqual('saveAs' in worker.alasql.utils, false);
			assert.strictEqual('saveAs' in alasql.utils, false);
		});
	});
}
