/*
	Sets the feature flags of src/engine/featureflags.js in a test.

	The flags cannot be reached from dist/, so this loads AlaSQL from src/. It is another instance
	than require('..'), with its own databases and tables, and every test file shares it.
*/
const fs = require('fs');
const path = require('path');

// The parser that the build writes. The parity check runs the tests on a build of the base, before
// this checkout has been built
const parser = path.join(__dirname, '..', '..', 'src', 'generated', 'parser.js');
if (!fs.existsSync(parser)) {
	fs.mkdirSync(path.dirname(parser), {recursive: true});
	fs.writeFileSync(parser, require('../../build.js').parserModule());
}

const {default: alasql, internal} = require('../../src/index.js');

// Runs run(alasql) with the given feature flags, and sets them back when it has ended. When run
// gives a promise, that is when the promise is settled
function featureFlag(flags, run) {
	const before = Object.assign({}, internal.featureFlags);
	const restore = () => Object.keys(before).forEach(name => internal.setFeatureFlag(name, before[name]));
	let result;
	try {
		Object.keys(flags).forEach(name => internal.setFeatureFlag(name, flags[name]));
		result = run(alasql);
	} catch (err) {
		restore();
		throw err;
	}
	if (result && typeof result.then === 'function') return result.finally(restore);
	restore();
	return result;
}

module.exports = {alasql, internal, featureFlag};
