import {arrayIntersect} from '../utils/helpers.js';
import {compileSource} from '../engine/source.js';

// The join key of the columns of USING as code. Without this test two rows with a NULL in the same
// one of several columns would share the text 'undefined`1'
function usingKeyJS(values) {
	const key = values.join('+"`"+');
	if (values.length < 2) return key;
	return `(${values.map(value => value + '==null').join('||')})?undefined:${key}`;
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

			// Test NATURAL-JOIN
			if (jn.natural) {
				if (jn.using || jn.on) {
					throw new Error('NATURAL JOIN cannot have USING or ON clauses');
				} else {
					// source.joinmode == "INNER";
					if (query.sources.length > 0) {
						const prevSource = query.sources[query.sources.length - 1];
						const isTable = s => alasql.databases[s.databaseid]?.tables?.[s.tableid];
						const hasNames = s => s.columns?.length > 0;

						// 4.x: two tables join also when one has no list of columns, as a view (v5.0.0, #3388)
						if (
							(isTable(prevSource) && isTable(source)) ||
							(hasNames(prevSource) && hasNames(source))
						) {
							const c1 = prevSource.columns.map(col => col.columnid);
							const c2 = source.columns.map(col => col.columnid);
							jn.using = arrayIntersect(c1, c2).map(colid => ({columnid: colid}));
						} else {
							throw new Error(
								'In this version of Alasql NATURAL JOIN ' +
									'works for tables with predefined columns only'
							);
						}
					}
				}
			}

			if (jn.using) {
				const prevSource = query.sources[query.sources.length - 1];
				source.onleftfns = usingKeyJS(
					jn.using.map(
						col => "p['" + (prevSource.alias || prevSource.tableid) + "']['" + col.columnid + "']"
					)
				);

				source.onleftfn = new Function('p,params,alasql', 'let y;return ' + source.onleftfns);

				source.onrightfns = usingKeyJS(
					jn.using.map(
						col => "p['" + (source.alias || source.tableid) + "']['" + col.columnid + "']"
					)
				);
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
