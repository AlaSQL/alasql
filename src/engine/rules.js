/*
	The rules that differ between 4.x and 5.0, by name. 'v4' is the 4.x behaviour. A rule starts
	there, and its default changes when the 5.0 behaviour is ready.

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
		// What REPLACE does with the columns of the old row that are not given: 'row' clears them, as
		// the new row is written in full, and 'v4' keeps them
		replaceColumns: 'row',
		// Where the rows of one INSERT go when a trigger replaces the table: 'once' keeps the table
		// the statement started with, and 'v4' finds the table again for each row
		insertTable: 'once',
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
