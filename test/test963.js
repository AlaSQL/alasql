if (typeof exports === 'object') {
	var assert = require('assert');
	var fs = require('fs');
	var path = require('path');
}

describe('Test 963 - alasql.d.ts compiles for users who do not have the optional modules it imports', function () {
	var root = path.join(__dirname, '..');
	var lines = fs.readFileSync(path.join(root, 'types', 'alasql.d.ts'), 'utf8').split(/\r?\n/);
	var dependencies = JSON.parse(
		fs.readFileSync(path.join(root, 'package.json'), 'utf8')
	).dependencies;

	// import ... from 'module' and import x = require('module'), not relative paths
	var imports = [];
	lines.forEach(function (line, index) {
		var match = /^\s*import\b.*['"]([^'"./][^'"]*)['"]/.exec(line);
		if (match) {
			imports.push({module: match[1], previous: lines[index - 1] || ''});
		}
	});

	it('1. the import check finds at least one external import to check', function () {
		assert.ok(imports.length > 0, 'expected types/alasql.d.ts to import an external module');
	});

	it('2. every imported module is a dependency or is guarded with @ts-ignore', function () {
		imports.forEach(function (item) {
			var installedWithAlaSQL = Object.prototype.hasOwnProperty.call(dependencies, item.module);
			assert.ok(
				installedWithAlaSQL || /@ts-ignore/.test(item.previous),
				"types/alasql.d.ts imports '" +
					item.module +
					"', which is not installed with AlaSQL: TypeScript users without it get error TS2307. " +
					'Add // @ts-ignore on the line above the import.'
			);
		});
	});

	it('3. export = is the only export at the top of the module, as TypeScript before 7 requires (TS2309)', function () {
		var topLevelExports = lines.filter(function (line) {
			return /^\texport\b/.test(line);
		});
		assert.deepStrictEqual(topLevelExports, ['\texport = alasql;']);
	});
});
