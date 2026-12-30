/*
	Compares two parsed statements, for run.js.

	Node.equals() is the rule: parentheses do not count, and a part that is left out is the same
	as one that is undefined, null or false. It reads only what an expression class declares in
	`children` and `fields`. An alias, the DISTINCT of an aggregate and every statement class
	(INSERT, CREATE TABLE, ...) are not declared, so this reads every property that the parser set.
*/

// The subqueries of a statement and their numbers. Each one is also in the tree where it is written
const derived = ['queries', 'queriesidx'];

const isObject = value => value !== null && typeof value === 'object';
const isMissing = value => value === undefined || value === null || value === false;
const bare = value => (isObject(value) && value.bare ? value.bare() : value);

const properties = node => Object.keys(node).filter(key => !derived.includes(key));

module.exports = function (alasql) {
	const names = new Map();
	for (const [name, value] of Object.entries(alasql.yy))
		if (typeof value === 'function') names.set(value, name);

	/** The class of a node, or undefined for a list and a plain object */
	const className = value => (isObject(value) ? names.get(value.constructor) : undefined);

	/** What a property is called in the lists: Select.joins, and Search.selectors[].args in a list */
	function placeOf(node, key, place) {
		const owner = className(node) || place;
		if (owner === 'Json.value') return owner; // the keys below it are data of the statement
		return /^\d+$/.test(key) ? owner + '[]' : owner + '.' + key;
	}

	/**
		Adds to `found` every place where the second tree differs from the first, and to `same`
		every class and property that came back the same. Returns true when nothing differs.
	*/
	function compare(a, b, place, found, same) {
		a = bare(a);
		b = bare(b);
		if (isMissing(a) && isMissing(b)) return true;

		const differs = subject => {
			found.add(subject);
			return false;
		};
		if (!isObject(a) || !isObject(b)) return Object.is(a, b) || differs(place);
		if (className(a) !== className(b)) return differs(className(a) || place);
		if (Array.isArray(a) !== Array.isArray(b)) return differs(place);
		if (Array.isArray(a) && a.length !== b.length) return differs(place);

		let equal = true;
		for (const key of new Set([...properties(a), ...properties(b)])) {
			const part = placeOf(a, key, place);
			if (!compare(a[key], b[key], part, found, same)) equal = false;
			else if (!isMissing(a[key])) same.add(part);
		}
		if (className(a)) same.add(className(a));
		return equal;
	}

	return {className, placeOf, compare, properties, isObject};
};
