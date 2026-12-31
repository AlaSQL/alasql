import {arrayIntersect, escapeq} from '../utils/helpers.js';
import {compileSource} from '../engine/source.js';

// A view can expose a whole expression, including quotes, as a column name.
function usingKey(source, columns) {
	const alias = escapeq(source.alias || source.tableid);
	return columns.map(col => `p['${alias}']['${escapeq(col.columnid)}']`).join('+"`"+');
}

export default function install(alasql, internal) {
	var yy = alasql.yy;
	/*
//
// Select compiler part for Alasql.js
// Date: 03.11.2014
// (c) 2014, Andrey Gershun
//
*/

	// SELECT Compile functions

	/* global yy, alasql, arrayIntersect */

	const tableOf = source => alasql.databases[source.databaseid]?.tables?.[source.tableid];

	// Views have no declared table columns. Ask the same compiled SELECT that will
	// supply their rows, without opening it or guessing names from the first row.
	function naturalColumns(source, table, parents = []) {
		if (!table?.view || !source.statementOf) return source.columns;
		const query = source.statementOf().query;
		if (!query.dirtyColumns) return query.columns;

		// A star over another view has only partial metadata. Expand it using the
		// binder on a copy, leaving the cached SELECT's sources alone.
		if (!table.viewSelect || parents.includes(table)) return;
		const path = parents.concat(table);
		const sources = query.sources.map(input => {
			const nested = tableOf(input);
			if (!nested?.view) return input;
			return {...input, columns: naturalColumns(input, nested, path)};
		});
		const {keys} = internal.bind.outputs(table.viewSelect, {...query, sources});
		return keys?.map(columnid => ({columnid}));
	}

	yy.Select.prototype.compileJoins = function (query) {
		this.joins.forEach(jn => {
			// Handle CROSS JOIN (SQLite-compatible behavior)
			// SQLite allows CROSS JOIN with ON/USING clauses, treating them as INNER JOIN
			if (jn.joinmode === 'CROSS') {
				// Convert all CROSS JOINs to INNER JOIN for consistent processing
				// Result behavior:
				// - Without ON/USING: Produces cartesian product (standard CROSS JOIN)
				// - With ON/USING: Filters results like INNER JOIN (SQLite extension)
				jn.joinmode = 'INNER';
			}

			const source = compileSource(alasql, internal.bind, query, jn);
			if (jn instanceof yy.Apply) {
				query.sources.push(source);
				return;
			}

			const alias = source.alias;

			// The inferred USING list belongs to this compilation. The view's output
			// may change before the next compilation of the same parsed statement.
			let using = jn.using;
			if (jn.natural) {
				if (using || jn.on) {
					throw new Error('NATURAL JOIN cannot have USING or ON clauses');
				}
				if (query.sources.length > 0) {
					const prevSource = query.sources[query.sources.length - 1];
					const prevTable = tableOf(prevSource);
					const table = tableOf(source);
					const left = naturalColumns(prevSource, prevTable);
					const right = naturalColumns(source, table);
					// A non-table source needs named columns on both sides (#3358).
					// Two tables can still join with an empty list of columns in 4.x.
					const requireNames = !prevTable || !table;
					if (!left || !right || (requireNames && (!left.length || !right.length))) {
						throw new Error(
							'In this version of Alasql NATURAL JOIN ' +
								'works for tables with predefined columns only'
						);
					}

					// SELECT * should copy exactly these columns from each view.
					prevSource.columns = left;
					source.columns = right;
					const c1 = left.map(col => col.columnid);
					const c2 = right.map(col => col.columnid);
					using = arrayIntersect(c1, c2).map(columnid => ({columnid}));
				}
			}

			if (using) {
				const prevSource = query.sources[query.sources.length - 1];
				source.onleftfns = usingKey(prevSource, using);
				source.onleftfn = new Function('p,params,alasql', 'let y;return ' + source.onleftfns);

				source.onrightfns = usingKey(source, using);
				source.onrightfn = new Function('p,params,alasql', 'let y;return ' + source.onrightfns);
				source.optimization = 'ix';
			} else if (jn.on) {
				if (jn.on instanceof yy.Op && jn.on.op === '=' && !jn.on.allsome) {
					source.optimization = 'ix';
					let lefts = '';
					let rights = '';
					let middles = '';
					let middlef = false;
					// Test right and left sides
					const ls = jn.on.left.toJS('p', query.defaultTableid, query.columnScope);
					const rs = jn.on.right.toJS('p', query.defaultTableid, query.columnScope);

					if (ls.indexOf("p['" + alias + "']") > -1 && !(rs.indexOf("p['" + alias + "']") > -1)) {
						if ((ls.match(/p\['.*?'\]/g) || []).every(s => s === "p['" + alias + "']")) {
							rights = ls;
						} else {
							middlef = true;
						}
					} else if (
						!(ls.indexOf("p['" + alias + "']") > -1) &&
						rs.indexOf("p['" + alias + "']") > -1
					) {
						if ((rs.match(/p\['.*?'\]/g) || []).every(s => s === "p['" + alias + "']")) {
							lefts = ls;
						} else {
							middlef = true;
						}
					} else {
						middlef = true;
					}

					if (rs.indexOf("p['" + alias + "']") > -1 && !(ls.indexOf("p['" + alias + "']") > -1)) {
						if ((rs.match(/p\['.*?'\]/g) || []).every(s => s === "p['" + alias + "']")) {
							rights = rs;
						} else {
							middlef = true;
						}
					} else if (
						!(rs.indexOf("p['" + alias + "']") > -1) &&
						ls.indexOf("p['" + alias + "']") > -1
					) {
						if ((ls.match(/p\['.*?'\]/g) || []).every(s => s === "p['" + alias + "']")) {
							lefts = rs;
						} else {
							middlef = true;
						}
					} else {
						middlef = true;
					}

					// A subquery is not a fixed key: its result can change without the joined table
					// changing, so an index on it would go stale, and a correlated one needs the row
					if (/this\.queriesfn/.test(ls + rs)) middlef = true;

					if (middlef) {
						rights = '';
						lefts = '';
						middles = jn.on.toJS('p', query.defaultTableid, query.columnScope);
						source.optimization = 'no';
					}

					source.onleftfns = lefts;
					source.onrightfns = rights;
					source.onmiddlefns = middles || 'true';

					source.onleftfn = new Function('p,params,alasql', 'let y;return ' + source.onleftfns);
					source.onrightfn = new Function('p,params,alasql', 'let y;return ' + source.onrightfns);
					source.onmiddlefn = new Function('p,params,alasql', 'let y;return ' + source.onmiddlefns);
				} else {
					source.optimization = 'no';
					source.onmiddlefns = jn.on.toJS('p', query.defaultTableid, query.columnScope);
					source.onmiddlefn = new Function(
						'p,params,alasql',
						'let y;return ' + jn.on.toJS('p', query.defaultTableid, query.columnScope)
					);
				}
			}

			query.sources.push(source);
		});
	};
}
