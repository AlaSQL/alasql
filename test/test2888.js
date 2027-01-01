if (typeof exports === 'object') {
	var assert = require('assert');
	var {spawnSync} = require('child_process');
	var fs = require('fs');
	var os = require('os');
	var path = require('path');
}

let testId = '2888'; // Use the ID of the issue being fixed by this PR

// The benchmark runs in Node only
const inNode = typeof exports === 'object';

(inNode ? describe : describe.skip)(`Test ${testId} - the benchmark and its gate`, function () {
	const performance = inNode && path.join(__dirname, 'performance');
	const build = inNode && path.join(__dirname, '..', 'dist', 'alasql.fs.js');

	// Each of these starts the benchmark, which takes some seconds
	const LONG = 120000;

	function vsNpm(args) {
		// --base: the build against itself, so nothing is fetched from npm
		const run = spawnSync(
			'node',
			[path.join(performance, 'vs-npm.js'), '--base=' + build, '--runs=1', '--runtime=node']
				.concat(args)
				.concat('--json'),
			{encoding: 'utf8'}
		);
		const result = JSON.parse(run.stdout);
		return {
			status: run.status,
			timed: Object.values(result.cases).flat().length,
			said: run.stderr.split('\n').filter(line => line.startsWith('FAIL nothing')),
		};
	}

	it(
		'A) --fail-above fails when nothing was measured',
		function () {
			const res = vsNpm(['--group=no-such-group', '--fail-above=105']);
			assert.deepStrictEqual(res, {status: 1, timed: 0, said: ['FAIL nothing was measured']});
		},
		LONG
	);

	it(
		'B) Without --fail-above a run that measured nothing only reports',
		function () {
			const res = vsNpm(['--group=no-such-group']);
			assert.deepStrictEqual(res, {status: 0, timed: 0, said: []});
		},
		LONG
	);

	it(
		'C) --fail-above passes a build that was measured',
		function () {
			const res = vsNpm(['--group=boolean', '--scale=0.2', '--fail-above=1000']);
			assert.deepStrictEqual(res, {status: 0, timed: 2, said: []});
		},
		LONG
	);

	it(
		'D) The XLSX export leaves no file in the temp folder',
		function () {
			const run = spawnSync(
				'node',
				[path.join(performance, 'bench.js'), build, '--json', '--group=export', '--scale=0.2'],
				{encoding: 'utf8'}
			);
			const result = JSON.parse(run.stdout.slice(run.stdout.indexOf('{')));
			const file = path.join(os.tmpdir(), `alasql-bench-${run.pid}.xlsx`);
			const res = {
				status: run.status,
				exported: typeof result.results['export: XLSX into a file'],
				left: fs.existsSync(file),
			};
			assert.deepStrictEqual(res, {status: 0, exported: 'number', left: false});
		},
		LONG
	);

	it('E) expected.json names its build without a path of one machine', function () {
		const expected = JSON.parse(fs.readFileSync(path.join(performance, 'expected.json'), 'utf8'));
		const res = /^alasql \d+\.\d+\.\d+ \((.*)\)$/.exec(expected.recordedWith)[1];
		assert.deepStrictEqual(res, 'dist/alasql.fs.js');
	});
});
