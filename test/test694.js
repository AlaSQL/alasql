if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
	var fs = require('fs');
	var path = require('path');

	describe('Test 694 - XLS column lookup', function () {
		it('includes new columns only from rows within columnlookup', function () {
			const file = path.join(__dirname, 'restest694.xls');
			const previousColumnLookup = alasql.options.columnlookup;
			try {
				alasql.options.columnlookup = 2;
				alasql('SELECT * INTO XLS(?) FROM ?', [
					file,
					[
						{name: 'first'},
						{name: 'second', status: 'included'},
						{name: 'third', note: 'excluded'},
					],
				]);

				const html = fs.readFileSync(file, 'utf8');
				assert.deepStrictEqual(
					Array.from(html.matchAll(/<th\s*>([^<]+)<\/th>/g), match => match[1]),
					['name', 'status']
				);
				assert.ok(html.includes('>included<'));
				assert.ok(!html.includes('>excluded<'));
			} finally {
				alasql.options.columnlookup = previousColumnLookup;
				fs.rmSync(file, {force: true});
			}
		});
	});
}
