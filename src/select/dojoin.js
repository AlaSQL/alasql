import {setOwn} from '../utils/helpers.js';

export default function install(alasql, internal) {
	// With the feature flag nullValue: the row of a source that matched nothing, which has null in
	// each column that is known when the query is compiled. undefined without the flag
	internal.unmatchedRow = function (source) {
		if (!internal.nullIsNull()) return undefined;
		const row = {};
		(source.columns || []).forEach(column => setOwn(row, column.columnid, null));
		return row;
	};
	// A new one each time, as a query can give the row itself to the user (b._)
	const unmatched = source => Object.assign({}, source.unmatched);

	//
	// Join all lines over sources
	//

	function doJoin(query, scope, h) {
		// Check, if this is a last join?
		if (h >= query.sources.length) {
			// Todo: check if this runs once too many
			// Then apply where and select
			if (query.wherefn(scope, query.params, alasql)) {
				if (query.joinrows) {
					// The position of each source's row, in FROM order, to sort by in finishRows
					var at = [];
					for (var k = 0; k < query.sources.length; k++) {
						at[query.sources[k].fromidx] = query.joinat[k];
					}
					query.joinrows.push({at: at, scope: Object.assign({}, scope)});
				} else if (query.groupfn) {
					// If there is a GROUP BY then pipe to grouping function
					query.groupfn(scope, query.params, alasql);
				} else {
					const row = query.selectfn(scope, query.params, alasql);
					query.data.push(row);
					if (query.distinctonfn) {
						query.distinctonkeys.push(query.distinctonfn(scope, row, query.params, alasql));
					}
					if (query.orderkeysfn) {
						query.orderkeys.push(query.orderkeysfn(scope, row, query.params, alasql));
					}
					if (query.firstRow) query.stopped = true;
				}
			}
		} else if (query.sources[h].applyselect) {
			var source = query.sources[h];
			var answered = false;
			var wait;
			source.applyselect(
				query.params,
				function (data, err) {
					answered = true;
					// A SELECT that reads a file answers after the join has walked on: its rows join
					// the outer row it was run for once every such answer is in (#3238)
					if (wait) {
						wait.data = data;
						wait.err = err;
						query.applyanswered();
					} else {
						if (err) throw err;
						applyRows(query, scope, h, data);
					}
				},
				scope
			);
			if (!answered) {
				wait = {scope: Object.assign({}, scope), h: h};
				query.applywaits.push(wait);
			}
		} else {
			// STEP 1

			let source = query.sources[h];
			let nextsource = query.sources[h + 1];

			let tableid = source.alias || source.tableid;
			let pass = false; // For LEFT JOIN
			let data = source.data;
			let opt = false;

			// Reduce data for looping if there is optimization hint
			if (!source.getfn || (source.getfn && !source.dontcache)) {
				if (
					source.joinmode != 'RIGHT' &&
					source.joinmode != 'OUTER' &&
					source.joinmode != 'ANTI' &&
					source.optimization == 'ix'
				) {
					data = source.ix[source.onleftfn.call(query, scope, query.params, alasql)] || [];
					opt = true;
				}
			}

			// Main cycle
			let i = 0;
			if (typeof data == 'undefined') {
				throw new Error('Data source number ' + h + ' in undefined');
			}
			let ilen = data.length;
			let dataw;
			// EXISTS stops at its first row (src/select/subquery.js). A local, so that the loop of
			// any other query does not read query.stopped per row.
			const firstRow = query.firstRow;
			//			console.log(h,opt,source.data,i,source.dontcache);
			while (
				!(firstRow && query.stopped) &&
				((dataw = data[i]) || (!opt && source.getfn && (dataw = source.getfn(i))) || i < ilen)
			) {
				if (!opt && source.getfn && !source.dontcache) data[i] = dataw;
				scope[tableid] = dataw;
				if (query.joinrows) query.joinat[h] = opt ? source.rowat.get(dataw) : i;

				// Reduce with ON and USING clause. These run with the query as this, as WHERE does,
				// so a subquery in ON finds this.queriesfn (#2795)
				// Without a key the whole ON clause is in onmiddlefn
				var usingPassed = !source.onleftfns;
				if (!usingPassed) {
					var left = source.onleftfn.call(query, scope, query.params, alasql);
					var right = source.onrightfn.call(query, scope, query.params, alasql);
					if (left instanceof String || left instanceof Number) left = left.valueOf();
					if (right instanceof String || right instanceof Number) right = right.valueOf();
					// A NULL key matches nothing, also not another NULL
					usingPassed = left != null && right != null && left == right;
				}

				if (usingPassed) {
					// For all non-standard JOINs like a-b=0
					if (source.onmiddlefn.call(query, scope, query.params, alasql)) {
						// Recursively call new join
						if (source.joinmode != 'SEMI' && source.joinmode != 'ANTI') {
							doJoin(query, scope, h + 1);
						}
						if (source.joinmode != 'LEFT' && source.joinmode != 'INNER') {
							dataw._rightjoin = true;
						}

						// for LEFT JOIN
						pass = true;
					}
				}
				i++;
			}

			// Additional join for LEFT JOINS
			if (
				(source.joinmode == 'LEFT' || source.joinmode == 'OUTER' || source.joinmode == 'SEMI') &&
				!pass
			) {
				// Clear the scope after the loop
				scope[tableid] = unmatched(source);
				doJoin(query, scope, h + 1);
			}

			// STEP 2

			if (h == 0) {
				for (var nh = h + 1; nh < query.sources.length; nh++) {
					if (
						nextsource.joinmode == 'OUTER' ||
						nextsource.joinmode == 'RIGHT' ||
						nextsource.joinmode == 'ANTI'
					) {
						scope[source.alias] = unmatched(source);

						let j = 0;
						let jlen = nextsource.data.length;
						let dataw;

						while (
							(dataw = nextsource.data[j]) ||
							(nextsource.getfn && (dataw = nextsource.getfn(j))) ||
							j < jlen
						) {
							if (nextsource.getfn && !nextsource.dontcache) {
								nextsource.data[j] = dataw;
							}

							// console.log(169,dataw._rightjoin,scope);
							if (dataw._rightjoin) {
								delete dataw._rightjoin;
							} else {
								//						delete dataw._rightjoin;
								//						console.log(163,h,scope);
								scope[nextsource.alias] = dataw;
								doJoin(query, scope, nh + 1);
							}
							j++;
						}
						//				debugger;
					} else {
						//console.log(180,scope);
					}
					source = query.sources[nh];
					nextsource = query.sources[nh + 1];
				}
			}

			scope[tableid] = undefined;
		}
	}

	function swapSources(query, h) {
		var source = query.sources[h];
		var nextsource = query.sources[h + 1];

		let onleftfn = source.onleftfn;
		let onleftfns = source.onleftfns;
		let onrightfn = source.onrightfn;
		let onrightfns = source.onrightfns;
		let optimization = source.optimization;

		source.onleftfn = nextsource.onrightfn;
		source.onleftfns = nextsource.onrightfns;
		source.onrightfn = nextsource.onleftfn;
		source.onrightfns = nextsource.onleftfns;
		source.optimization = nextsource.optimization;

		nextsource.onleftfn = onleftfn;
		nextsource.onleftfns = onleftfns;
		nextsource.onrightfn = onrightfn;
		nextsource.onrightfns = onrightfns;
		nextsource.optimization = optimization;

		query.sources[h] = nextsource;
		query.sources[h + 1] = source;
	}

	// The rows of an APPLY source joined to one outer row
	function applyRows(query, scope, h, data) {
		var source = query.sources[h];
		if (data.length > 0) {
			for (var i = 0; i < data.length; i++) {
				scope[source.alias] = data[i];
				doJoin(query, scope, h + 1);
			}
		} else if (source.applymode == 'OUTER') {
			scope[source.alias] = unmatched(source);
			doJoin(query, scope, h + 1);
		}
	}

	internal.doJoin = doJoin;
	internal.applyRows = applyRows;
}
