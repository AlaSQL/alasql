/*
	Preload for `bun test` that records, while the suite runs, every statement that is parsed and
	every property of a parsed statement that a compile() changes. run.js starts it.

	The recording has one JSON line per statement, {sql}, and one per changed property,
	{changed, sql}, with the first statement where it changed.
*/

const fs = require('fs');
const path = require('path');
const tree = require('./tree.js');

const root = path.join(__dirname, '..', '..');
const out = process.env.PARSETREE_OUT;
if (!out) throw new Error('PARSETREE_OUT is not set. Run through test/parsetree/run.js');
fs.mkdirSync(path.dirname(out), {recursive: true});
const fd = fs.openSync(out, 'w');

const recorded = new Set();
function record(key, line) {
	if (recorded.has(key)) return;
	recorded.add(key);
	fs.writeSync(fd, JSON.stringify(line) + '\n');
}

// Every object the parser made, with the text of its statement. A compile() is only checked on
// these, as what it adds itself (the compiled query, the tables) is not part of the statement.
const parsed = new WeakMap();

function hook(alasql) {
	const {className, placeOf, isObject} = tree(alasql);

	function remember(value, sql) {
		if (!isObject(value) || parsed.has(value)) return;
		parsed.set(value, sql);
		Object.values(value).forEach(part => remember(part, sql));
	}

	/** The parsed objects below a node, each with a copy of its properties */
	function snapshot(node, place, copies) {
		if (!isObject(node) || !parsed.has(node) || copies.has(node)) return copies;
		copies.set(node, {place, before: Object.assign({}, node)});
		for (const key of Object.keys(node)) snapshot(node[key], placeOf(node, key, place), copies);
		return copies;
	}

	function recordChanges(copies) {
		for (const [node, {place, before}] of copies) {
			for (const key of new Set([...Object.keys(before), ...Object.keys(node)])) {
				if (Object.is(before[key], node[key]) && key in before === key in node) continue;
				const changed = placeOf(node, key, place);
				record('changed ' + changed, {changed, sql: parsed.get(node)});
			}
		}
	}

	const parse = alasql.parser.parse;
	alasql.parser.parse = function (sql) {
		const ast = parse.apply(this, arguments);
		record('sql ' + sql, {sql});
		remember(ast, sql);
		return ast;
	};

	for (const nodeClass of Object.values(alasql.yy)) {
		const proto = nodeClass && nodeClass.prototype;
		if (!proto || !Object.hasOwn(proto, 'compile')) continue;
		const compile = proto.compile;
		proto.compile = function () {
			const copies = snapshot(this, className(this), new Map());
			try {
				return compile.apply(this, arguments);
			} finally {
				recordChanges(copies);
			}
		};
	}
}

// Some tests load a build again, so look for a new instance before every test
const builds = ['alasql.fs.js', 'alasql.js'].map(file => path.join(root, 'dist', file));
const hooked = new WeakSet();
function hookCurrent() {
	for (const build of builds) {
		const loaded = require.cache[build];
		const alasql = loaded && loaded.exports;
		if (typeof alasql !== 'function' || hooked.has(alasql)) continue;
		hooked.add(alasql);
		hook(alasql);
	}
}
builds.forEach(build => require(build));
hookCurrent();
require('bun:test').beforeEach(hookCurrent);
