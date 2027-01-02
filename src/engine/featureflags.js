/*
	The results that differ between 4.x and 5.0, by name. 'v4' is the 4.x behaviour. A flag
	starts there and changes nothing, and its default changes when the 5.0 behaviour is ready.

	The flags are internal. They are not on alasql, not in alasql.options and not documented.

	To add a flag
	1. Name it here, with 'v4' as its value and a comment that says what it decides.
	2. Read internal.featureFlags.<name> where a statement is compiled, and put the choice into what
	   the compile makes: the generated code, or a function on the query. Nothing reads a flag while
	   rows run, so a flag costs no time per row.
	3. Keep the 4.x code under 'v4' as it is, and write the new behaviour beside it.
	4. Test both. test/lib/featureflags.js sets a flag for the time of one function:

	     const {featureFlag} = require('./lib/featureflags');
	     featureFlag({compare: 'standard'}, alasql => alasql('SELECT ...'));

	   Run the statement on require('..') as well, which is the build with the defaults.
*/
export default function install(alasql, internal) {
	internal.featureFlags = {
		// When two values are equal and which comes first: a name in internal.compare (compare.js)
		compare: 'v4',
		// What AlaSQL gives for NULL: undefined, or null with 'null' (nullvalue.js, #2588)
		nullValue: 'v4',
		// Where NULL stands in ORDER BY without NULLS FIRST or NULLS LAST. Read from #3172 on
		nullOrder: 'v4',
		// The order of the rows of UNION, EXCEPT and INTERSECT. No code reads it yet
		setOperationOrder: 'v4',
		// What REPLACE does with the columns of the old row that are not given: 'row' clears them, as
		// the new row is written in full, and 'v4' keeps them
		replaceColumns: 'row',
	};

	// Counts the changes. It is part of the key of the statement cache (cacheKey in core.js)
	internal.featureFlagsVersion = 0;

	// Only tests call this. A statement that is compiled already is compiled again on its next use:
	// the cache by its key, alasql.compile() and views by the schema version
	internal.setFeatureFlag = function (name, value) {
		if (!Object.keys(internal.featureFlags).includes(name)) {
			throw new Error('Unknown feature flag: ' + name);
		}
		if (internal.featureFlags[name] === value) return;
		internal.featureFlags[name] = value;
		internal.featureFlagsVersion++;
		alasql.schemaVersion++;
	};
}
