/*
	The rules that differ between 4.x and 5.0, by name. Every default is the 4.x behaviour, so a
	change of a result can be merged before 5.0 and still change nothing.

	The rules are internal. They are not on alasql, not in alasql.options and not documented.

	To add a rule
	1. Name it here, with 'v4' as its value and a comment that says what it decides.
	2. Read internal.rules.<name> where a statement is compiled, and put the choice into what the
	   compile makes: the generated code, or a function on the query. Nothing reads a rule while
	   rows run, so a rule costs no time per row.
	3. Keep the 4.x code under 'v4' as it is, and write the new behaviour beside it.
	4. Test both. test/lib/rules.js sets a rule for the time of one function:

	     const {withRules} = require('./lib/rules');
	     withRules({compare: 'standard'}, alasql => alasql('SELECT ...'));

	   Run the statement on require('..') as well, which is the build with the defaults.
*/
export default function install(alasql, internal) {
	internal.rules = {
		// When two values are equal and which comes first: a name in internal.compare (compare.js)
		compare: 'v4',
		// Where NULL stands in ORDER BY without NULLS FIRST or NULLS LAST. Read from #3172 on
		nullOrder: 'v4',
		// The order of the rows of UNION, EXCEPT and INTERSECT. No code reads it yet
		setOperationOrder: 'v4',
		// Read at parse time. 4.x lowercases some keyword names and skips some errors after them
		keywordNames: 'v4',
	};

	// Counts the changes. It is part of the key of the statement cache (cacheKey in core.js)
	internal.rulesVersion = 0;

	// Only tests call this. A statement that is compiled already is compiled again on its next use:
	// the cache by its key, alasql.compile() and views by the schema version
	internal.setRule = function (name, value) {
		if (!Object.keys(internal.rules).includes(name)) throw new Error('Unknown rule: ' + name);
		if (internal.rules[name] === value) return;
		internal.rules[name] = value;
		internal.rulesVersion++;
		alasql.schemaVersion++;
	};
}
