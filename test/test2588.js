if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 2588 - null for NULL, behind the feature flag nullValue', function () {
	it('The build gives undefined, as in 4.x', function () {
		assert.strictEqual(alasql('SELECT VALUE NULL'), undefined);
		assert.deepStrictEqual(alasql('SELECT a, b FROM ?', [[{a: 1}]]), [{a: 1, b: undefined}]);
	});

	// The flag can only be set on the source, which a browser does not load
	if (typeof exports !== 'object') return;
	const {internal, featureFlag} = require('./lib/featureflags');

	describe('1. One function that tests for NULL and one that makes it', function () {
		it('A) isNull reads null and undefined alike, and nothing else as NULL', async function () {
			const {isNull} = await import('../src/engine/nullvalue.js');
			[null, undefined, {}.a].forEach(value => assert.strictEqual(isNull(value), true));
			[0, '', false, NaN, 'null', 'undefined', [], {}].forEach(value =>
				assert.strictEqual(isNull(value), false)
			);
		});

		it('B) makeNull gives undefined, and null with the flag', function () {
			assert.strictEqual(internal.makeNull(), undefined);
			featureFlag({nullValue: 'null'}, () => assert.strictEqual(internal.makeNull(), null));
			assert.strictEqual(internal.makeNull(), undefined);
		});
	});
});
