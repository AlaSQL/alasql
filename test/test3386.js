if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3386';

describe(`Test ${testId} - SET and DECLARE do not write the global variable y`, function () {
	const hadY = 'y' in globalThis;
	const oldY = globalThis.y;

	beforeEach(function () {
		globalThis.y = 'untouched';
	});

	afterEach(function () {
		if (hadY) globalThis.y = oldY;
		else delete globalThis.y;
	});

	after(function () {
		['v3386', 'o3386', 'd3386'].forEach(name => {
			delete alasql.vars[name];
			delete alasql.declares[name];
		});
	});

	it('A) SET of a variable', function () {
		assert.strictEqual(alasql('SET @v3386 = 1+2'), 1);
		assert.strictEqual(alasql.vars.v3386, 3);
		assert.strictEqual(globalThis.y, 'untouched');
	});

	it('B) SET of a parameter', function () {
		const params = {};
		assert.strictEqual(alasql('SET $p = 1+2', params), 1);
		assert.deepStrictEqual(params, {p: 3});
		assert.strictEqual(globalThis.y, 'untouched');
	});

	it('C) SET with an expression in the path', function () {
		alasql('SET @o3386 = @{a:1}');
		assert.strictEqual(alasql('SET @o3386->(1+4) = 6'), 1);
		assert.deepStrictEqual(alasql.vars.o3386, {a: 1, 5: 6});
		assert.strictEqual(globalThis.y, 'untouched');
	});

	it('D) DECLARE', function () {
		assert.strictEqual(alasql('DECLARE @d3386 INT = 1+3'), 1);
		assert.strictEqual(alasql.vars.d3386, 4);
		assert.strictEqual(globalThis.y, 'untouched');
	});
});
