/*
	Runs the checks of a pull request, merged with origin/main, without network, secrets or
	write access to anything but a temporary folder. macOS only.

	  yarn sandbox 3184             # what to read before running: the head and the files to look at
	  yarn sandbox 3184 8cae9b96    # runs the checks, only when this is still the head

	Run it from a checkout of main. A pull request can change this file too.
	The result is what the code under test printed. It says that the code did not break the tests,
	not that the code is safe: read the diff first.
*/
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const {spawnSync, execFileSync} = require('child_process');

const root = path.join(__dirname, '..', '..');
const [pr, reviewed] = process.argv.slice(2);
const git = (...a) =>
	execFileSync('git', a, {cwd: root, encoding: 'utf8', maxBuffer: 1 << 28}).trim();
const stop = message => {
	console.error(message);
	process.exit(2);
};
if (process.platform !== 'darwin') stop('The sandbox uses sandbox-exec, which is macOS only');
if (!/^\d+$/.test(pr || '')) stop('Usage: yarn sandbox <pull request> [reviewed sha]');

const ref = 'refs/sandbox/' + pr;
git('fetch', '-q', '--no-tags', 'origin', 'main', '+refs/pull/' + pr + '/head:' + ref);
const head = git('rev-parse', ref);
git('update-ref', '-d', ref);
const base = git('merge-base', 'origin/main', head);

// Files that run on their own, decide what is run, or cannot be read in a diff
const RUNS =
	/^(package\.json|yarn\.lock|build\.js|\.github\/|\.husky\/|\.git|\.?(npm|yarn|bun)|bunfig|bin\/|modules\/|test\/(bun-setup\.js|lib\/|sandbox\/|parity\/|bind\/|runstate\/|dialect\/))/;
const HIDDEN = /[\u{200b}-\u{200f}\u{202a}-\u{202e}\u{2060}-\u{2069}]/u;
const lines = (...a) =>
	git(...a)
		.split('\n')
		.filter(Boolean);
const binary = new Set(
	lines('diff', '--numstat', '--no-renames', base, head)
		.filter(l => l.startsWith('-\t-\t'))
		.map(l => l.split('\t')[2])
);
console.log('Pull request ' + pr + ' is at ' + head);
for (const line of lines('diff', '--raw', '--no-renames', '--abbrev=40', base, head)) {
	const [info, file] = line.split('\t');
	const [was, mode] = info.slice(1).split(' ');
	const notes = [];
	if (RUNS.test(file)) notes.push('runs or decides what is run');
	if (mode === '120000') notes.push('symlink');
	if (mode === '160000') notes.push('submodule');
	if (mode === '100755' && was !== mode) notes.push('executable');
	if (binary.has(file)) notes.push('binary');
	if (file === 'src/alasqlparser.js') notes.push('not used, generated from the grammar');
	if (mode.startsWith('100') && HIDDEN.test(git('show', head + ':' + file)))
		notes.push('hidden characters');
	console.log('  ' + file + (notes.length ? '   <- ' + notes.join(', ') : ''));
}
if (!reviewed)
	stop('Read the diff (gh pr diff ' + pr + '), then: yarn sandbox ' + pr + ' ' + head.slice(0, 8));
if (reviewed.length < 7 || !head.startsWith(reviewed))
	stop('The head is not ' + reviewed + '. Nothing was run.');

// The merged files, with no .git folder
const merge = spawnSync('git', ['merge-tree', '--write-tree', '--name-only', 'origin/main', head], {
	cwd: root,
	encoding: 'utf8',
});
const [tree, ...rest] = merge.stdout.split('\n');
const conflicts = merge.status
	? rest.slice(0, rest.indexOf('')).filter(f => f !== 'src/alasqlparser.js')
	: [];
if (conflicts.length || !tree) stop('Conflicts with main: ' + conflicts.join(', ') + merge.stderr);
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'alasql-sandbox-')));
const work = path.join(dir, 'work');
const tmp = path.join(dir, 'tmp');
[work, tmp].forEach(d => fs.mkdirSync(d));
const tar = path.join(dir, 'a.tar');
git('archive', '-o', tar, tree);
execFileSync('tar', ['-xf', tar, '-C', work]);
// A clone of our own packages (no disk space on APFS), which the code can read and not write
const modules = path.join(work, 'node_modules');
execFileSync('cp', ['-Rc', fs.realpathSync(path.join(root, 'node_modules')), modules]);

const which = name =>
	fs.realpathSync(execFileSync('/usr/bin/which', [name], {encoding: 'utf8'}).trim());
const bun = which('bun');
const node = path.dirname(path.dirname(which('node')));
const bin = name => fs.realpathSync(path.join(modules, '.bin', name));

const server = net.createServer().listen(0, '127.0.0.1', () => {
	const port = server.address().port;
	server.close(() => main(port));
});

function main(port) {
	const params = {DIR: dir, MODULES: modules, NODE: node, BUN: bun, LOCAL: 'localhost:' + port};
	const prefix = ['-f', path.join(__dirname, 'profile.sb')];
	for (const k in params) prefix.unshift('-D', k + '=' + params[k]);
	const env = {
		PATH: [path.dirname(bun), node + '/bin', '/usr/bin', '/bin'].join(':'),
		HOME: tmp,
		TMPDIR: tmp,
		LANG: 'en_US.UTF-8',
		ALASQL_TEST_PORT: String(port),
	};
	const run = (cmd, args) =>
		spawnSync('/usr/bin/sandbox-exec', [...prefix, cmd, ...args], {
			cwd: work,
			env,
			encoding: 'utf8',
			timeout: 5 * 60000,
			maxBuffer: 1 << 28,
			stdio: ['ignore', 'pipe', 'pipe'],
		});

	// Self-test. Each of these must be refused, or nothing of the pull request is run.
	const q = JSON.stringify;
	const probes = {
		'read the home folder': "require('fs').readdirSync(" + q(os.homedir()) + ')',
		'read the repository': "require('fs').readFileSync(" + q(path.join(root, 'package.json')) + ')',
		'write outside':
			"require('fs').writeFileSync(" + q(path.join(modules, '.sandbox-probe')) + ",'')",
		'start a program':
			"require('child_process').execFileSync('/usr/bin/open',['-h'],{stdio:'ignore'})",
	};
	for (const name in probes) {
		const p = run(node + '/bin/node', [
			'-e',
			'try{' + probes[name] + "}catch(e){process.exit(e.code==='EPERM'?42:1)}",
		]);
		if (p.status !== 42)
			stop('The sandbox does not refuse to ' + name + '. Nothing was run. ' + p.stderr);
	}
	const online = run(node + '/bin/node', [
		'-e',
		"require('net').connect(443,'1.1.1.1').on('error',e=>process.exit(e.code==='EPERM'?42:1)).on('connect',()=>process.exit(0))",
	]);
	if (online.status !== 42) stop('The sandbox does not refuse the network. Nothing was run.');
	console.log('\nThe sandbox refuses files, programs, writes and network. Running the checks.');

	const tests = fs
		.readdirSync(path.join(work, 'test'))
		.filter(f => /^test[0-9-].*\.js$/.test(f))
		.sort()
		.map(f => './test/' + f);
	// The system log has whole seconds, and the refusals of the self-test are not of interest
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);
	const started = new Date();
	const results = [];
	const step = (name, cmd, args) => {
		const r = run(cmd, args);
		const text = (r.stdout || '') + (r.stderr || '');
		fs.writeFileSync(path.join(dir, name.replace(/\W+/g, '-') + '.log'), text);
		results.push([
			name,
			r.status,
			(text.match(/^ ?\d+ (pass|skip|fail)$/gm) || []).map(s => s.trim()).join(', '),
		]);
		if (r.status !== 0)
			console.log(
				text
					.split('\n')
					.filter(l => /^\(fail\)|rror/.test(l))
					.slice(0, 25)
					.join('\n')
			);
		return r.status === 0;
	};
	const ok =
		step('parser', node + '/bin/node', [
			bin('jison'),
			'./src/alasqlparser.jison',
			'-o',
			'./src/alasqlparser.js',
		]) &&
		step('build', bun, ['build.js']) &&
		step('version', node + '/bin/node', [
			bin('rexreplace'),
			'PACKAGE_VERSION',
			require(path.join(root, 'package.json')).version,
			'-Iq',
			'dist/**/*.js',
		]);
	if (ok) {
		step('tests', bun, ['test', '--dots', '--preload', './test/bun-setup.js', ...tests]);
		step('dialect test', bun, ['test/dialect/run.js']);
		step('binding check', bun, ['test/bind/run.js']);
		step('run-state check', bun, ['test/runstate/run.js']);
	}

	// What the kernel refused while the checks ran
	const when = d =>
		new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace('T', ' ');
	const log = spawnSync(
		'/usr/bin/log',
		[
			'show',
			'--style',
			'compact',
			'--start',
			when(started),
			'--predicate',
			'sender == "Sandbox" AND eventMessage CONTAINS "deny"',
		],
		{encoding: 'utf8', maxBuffer: 1 << 28, timeout: 120000}
	);
	if (log.status !== 0)
		console.log('\nThe system log could not be read, so refused attempts are not known.');
	const denied = {};
	// Refused on every run of main too
	const NOISE =
		/^(mach-lookup com\.apple\.(system\.(opendirectoryd|notification_center)|logd|bsd\.dirhelper)|network-outbound \/private\/var\/run\/syslog)/;
	for (const m of (log.stdout || '').matchAll(
		/Sandbox: (bun|node|sh|bash|env)\(\d+\) deny\(\d+\) (.*)/g
	)) {
		const what = m[1] + ' ' + m[2];
		if (NOISE.test(m[2]) || dir.startsWith(m[2].replace('file-read-data ', ''))) continue;
		denied[what] = (denied[what] || 0) + 1;
	}

	console.log(
		'\n' +
			pr +
			' at ' +
			head.slice(0, 8) +
			' merged with main ' +
			git('rev-parse', '--short=8', 'origin/main')
	);
	for (const [name, status, counts] of results)
		console.log(
			'  ' +
				(status === 0 ? 'ok    ' : 'FAILED') +
				'  ' +
				name +
				(counts ? '  ' + counts : '') +
				(status === null ? '  (timeout)' : '')
		);
	const list = Object.entries(denied).sort((a, b) => b[1] - a[1]);
	console.log('\nRefused by the sandbox: ' + (list.length ? '' : 'nothing'));
	for (const [what, n] of list.slice(0, 40)) console.log('  ' + n + 'x ' + what);
	console.log('\nLogs: ' + dir);
	// 3 is for code that passes and tried something it may not do
	if (!ok || results.some(r => r[1] !== 0) || log.status !== 0) process.exit(1);
	process.exit(list.length ? 3 : 0);
}
