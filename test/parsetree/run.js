/*
	Parsed statement check (#3374): is a parsed statement complete, and does it stay as it is?

	  bun test/parsetree/run.js            # run the suite on ./dist and compare with the lists
	  bun test/parsetree/run.js --list     # also print every gap with a statement that has it
	  bun test/parsetree/run.js --update   # remove the fixed gaps from the lists

	Three parts, each with a list of the gaps of today.

	  printing.txt    a statement that is printed and parsed again is not the same
	  compiling.txt   compile() changes the parsed statement
	  names.txt       a keyword that cannot be a name

	The exit code is 1 when a gap is not in its list, and when a gap in a list is gone. README.md
	says what to do then. The recording is written to test/parsetree/recordings/ and not committed.
*/

const fs = require('fs');
const path = require('path');
const {spawnSync} = require('child_process');

const root = path.join(__dirname, '..', '..');
const recording = path.join(__dirname, 'recordings', 'statements.jsonl');
const flag = name => process.argv.includes(name);

/** Runs the suite with record.js and returns the lines it recorded */
function record() {
	const files = fs
		.readdirSync(path.join(root, 'test'))
		.filter(f => /^test[0-9].*\.js$/.test(f) || /^test-.*\.js$/.test(f))
		.sort()
		.map(f => './test/' + f);
	const preloads = ['./test/bun-setup.js', './test/parsetree/record.js'];
	const r = spawnSync(
		'bun',
		['test', '--dots', ...preloads.flatMap(file => ['--preload', file]), ...files],
		{
			cwd: root,
			encoding: 'utf8',
			maxBuffer: 1 << 28,
			env: Object.assign({}, process.env, {PARSETREE_OUT: recording}),
		}
	);
	if (r.error) throw r.error;
	// bun test ends with 0, or with 1 when a test failed. Anything else is a crash of the run.
	if (r.status !== 0 && r.status !== 1) throw new Error(`the suite run crashed (${r.status})`);
	return fs
		.readFileSync(recording, 'utf8')
		.split('\n')
		.filter(Boolean)
		.map(line => JSON.parse(line));
}

// A line of a list is a subject and its gaps, as in: plan  column table alias
const isGapLine = line => line.trim() !== '' && !line.startsWith('#');

function gapsOf(line) {
	const [subject, ...kinds] = line.trim().split(/\s+/);
	return kinds.map(kind => subject + ' ' + kind);
}

/** Compares the gaps that were found with a list. Returns the number of gaps to act on */
function compare(name, found) {
	const file = path.join(__dirname, name);
	const lines = fs.readFileSync(file, 'utf8').split('\n');
	const listed = new Set(lines.filter(isGapLine).flatMap(gapsOf));
	const added = Array.from(found.keys()).filter(gap => !listed.has(gap));
	const fixed = Array.from(listed).filter(gap => !found.has(gap));

	// A gap and a statement that has it, without the folder of this machine
	const withStatement = gap =>
		`  ${gap.padEnd(36)} ${found
			.get(gap)
			.split(root + path.sep)
			.join('')
			.replace(/\s+/g, ' ')
			.slice(0, 160)}`;

	console.log(`\n${name}: ${found.size} gaps found, ${listed.size} listed`);
	if (flag('--list'))
		for (const gap of Array.from(found.keys()).sort()) console.log(withStatement(gap));

	if (added.length) console.log(`\nNEW, not in ${name}:`);
	for (const gap of added.sort()) console.log(withStatement(gap));

	if (!fixed.length) return added.length;
	if (flag('--update')) {
		const kept = lines.flatMap(line => {
			if (!isGapLine(line)) return [line];
			const [subject, ...kinds] = line.trim().split(/\s+/);
			const left = kinds.filter(kind => found.has(subject + ' ' + kind));
			return left.length ? [line.slice(0, line.indexOf(' ' + kinds[0]) + 1) + left.join(' ')] : [];
		});
		fs.writeFileSync(file, kept.join('\n'));
		console.log(`\nremoved ${fixed.length} fixed gaps from ${name}`);
		return added.length;
	}
	console.log(`\nFIXED, remove from ${name} (or run with --update):`);
	for (const gap of fixed) console.log('  ' + gap);
	return added.length + fixed.length;
}

const lines = record();
const statements = lines.filter(line => !line.changed).map(line => line.sql);
const changes = lines.filter(line => line.changed);
if (!statements.length)
	throw new Error('no statement was recorded. Is alasql.parser.parse still called?');
console.log(`${statements.length} statements of the test suite`);

const alasql = require(path.join(root, 'dist', 'alasql.fs.js'));
const failures =
	compare('printing.txt', require('./printing.js')(alasql, statements)) +
	compare('compiling.txt', new Map(changes.map(line => [line.changed + ' changes', line.sql]))) +
	compare('names.txt', require('./names.js')(alasql));

console.log(failures ? '\nFAIL: see test/parsetree/README.md' : '\nOK: every gap is a listed one');
process.exitCode = failures ? 1 : 0;
