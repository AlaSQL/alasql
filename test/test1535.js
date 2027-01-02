if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

// The DOM is faked, so this only runs outside a real browser
if (typeof exports === 'object') {
	describe('Test 1535 - SELECT INTO HTML() writes a table into the page', function () {
		function element(tag) {
			return {
				tag: tag,
				childNodes: [],
				get lastChild() {
					return this.childNodes[this.childNodes.length - 1];
				},
				appendChild: function (child) {
					this.childNodes.push(child);
				},
				removeChild: function (child) {
					this.childNodes.splice(this.childNodes.indexOf(child), 1);
				},
			};
		}

		let target;
		let previousDocument;

		before(function () {
			previousDocument = global.document;
			target = element('div');
			target.appendChild(element('p'));
			global.document = {
				createElement: element,
				querySelector: function (selector) {
					return selector === '#res' ? target : null;
				},
			};
		});

		after(function () {
			if (previousDocument === undefined) {
				delete global.document;
			} else {
				global.document = previousDocument;
			}
		});

		it('A) Replaces the content of the selected element with a table', function () {
			let res = alasql('SELECT * INTO HTML("#res", {headers: true}) FROM ?', [[{a: 1, b: 'x'}]]);

			assert.deepStrictEqual(res, 1);
			assert.deepStrictEqual(
				target.childNodes.map(node => node.tag),
				['table']
			);

			let [thead, tbody] = target.childNodes[0].childNodes;
			let texts = row => row.childNodes.map(cell => cell.textContent);
			assert.deepStrictEqual(thead.childNodes.map(texts), [['a', 'b']]);
			assert.deepStrictEqual(tbody.childNodes.map(texts), [[1, 'x']]);
		});
	});
}
