/*
	Part 1: does a parsed statement print a text that parses to the same statement?

	A gap is a property and not a statement, so that a new test with a known gap in it passes.
	There are three kinds.

	  Select.into  differs      the text parses, and this property is not the same afterwards
	  Select.joins unparsable   the text does not parse, and it does without this property
	  Select.into  always       no statement at all prints this property back. So a property that
	                            is listed for one odd case fails when it is lost everywhere

	A class alone, as in `Apply differs`, means the whole node: it comes back as another class, or
	no single property is the reason that its text does not parse.
*/

const tree = require('./tree.js');

module.exports = function (alasql, statements) {
	const {className, compare, properties, isObject} = tree(alasql);
	const gaps = new Map();
	const same = new Set();

	// An expression is tried on its own inside a SELECT, any other node is a statement
	const isExpression = node => !!node.toJS && !(node instanceof alasql.yy.Select);
	const standsAlone = node => node instanceof alasql.yy.Select || (className(node) && node.toJS);

	/** The node that the text of this node parses to, or undefined when it does not parse */
	function printAndParse(node) {
		try {
			if (!isExpression(node)) return alasql.parse(node.toString()).statements[0];
			return alasql.parse('SELECT ' + node.toString()).statements[0].columns[0];
		} catch (e) {
			return undefined;
		}
	}

	/** The nearest nodes below this one that can be tried on their own */
	function partsOf(node) {
		return properties(node)
			.map(key => node[key])
			.filter(isObject)
			.flatMap(part => (standsAlone(part) ? [part] : partsOf(part)));
	}

	/** The properties without which the node prints a text that parses */
	function culprits(node) {
		return properties(node).filter(key => {
			const without = Object.assign(Object.create(Object.getPrototypeOf(node)), node);
			without[key] = undefined;
			return printAndParse(without);
		});
	}

	/** Adds the gaps of a node to `found`. Says if the text of the node parses */
	function check(node, found) {
		const again = printAndParse(node);
		if (again) {
			const places = new Set();
			compare(node, again, className(node), places, same);
			for (const place of places) found.add(place + ' differs');
			return true;
		}
		// The fault is in the smallest part that does not parse
		const parts = partsOf(node).map(part => check(part, found));
		if (parts.includes(false)) return false;
		const keys = culprits(node);
		if (!keys.length) found.add(className(node) + ' unparsable');
		for (const key of keys) found.add(className(node) + '.' + key + ' unparsable');
		return false;
	}

	for (const sql of statements) {
		let ast;
		try {
			ast = alasql.parse(sql);
		} catch (e) {
			continue; // parsed only with the options of its test
		}
		for (const statement of ast.statements) {
			if (!statement) continue;
			const found = new Set();
			check(statement, found);
			for (const gap of found) {
				const example = gaps.get(gap);
				if (!example || sql.length < example.length) gaps.set(gap, sql);
			}
		}
	}
	for (const [gap, sql] of Array.from(gaps)) {
		const subject = gap.split(' ')[0];
		if (!same.has(subject)) gaps.set(subject + ' always', sql);
	}
	return gaps;
};
