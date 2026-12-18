import {cloneDeep, hash} from '../utils/helpers.js';

export default function install(alasql, internal) {
	var yy = alasql.yy;
	var doJoin = internal.doJoin;
	var applyRows = internal.applyRows;
	var compare = internal.compare.v4;
	// Main query procedure
	// A row of the second SELECT of EXCEPT or INTERSECT, on the column names of the first SELECT
	// by position. When the first SELECT does not know its columns, as SELECT * FROM ? does not,
	// the row keeps its own names, as in UNION (#2745)
	function setOperationRow(query, nd, row) {
		var r = {};
		if (query.columns.length) {
			for (var j = Math.min(query.columns.length, nd.columns.length) - 1; 0 <= j; j--) {
				r[query.columns[j].columnid] = row[nd.columns[j].columnid];
			}
		} else {
			for (var j = 0; j < nd.columns.length; j++) {
				r[nd.columns[j].columnid] = row[nd.columns[j].columnid];
			}
		}
		return r;
	}

	// The modifier a part of UNION, EXCEPT or INTERSECT runs with when it has none of its own.
	// It is given to the run of the part, not written on its compiled query (#2596)
	function as(fn, modifier) {
		return fn.query && !fn.query.modifier ? {modifier: modifier} : undefined;
	}

	function queryfn(query, oldscope, cb, A, B) {
		query.sourceslen = query.sources.length;
		// Generated code reads this.query both when this is the query and when it is a source
		query.query = query;
		query.A = A;
		query.B = B;
		query.cb = cb;
		query.oldscope = oldscope;

		query.scope = oldscope ? cloneDeep(oldscope) : {};

		// First - refresh data sources

		// A source that answers later, as a file does, calls back outside this function, where a
		// thrown error would be uncaught and a promise would never settle. Such an error goes to
		// the callback instead; an error while every source answers at once is thrown as before (#3155)
		let insync = true;
		let called = false;
		if (cb) {
			query.cb = function () {
				called = true;
				return cb.apply(this, arguments);
			};
		}
		function sourcefn(data, idx, query) {
			if (insync || !cb) return queryfn2(data, idx, query);
			try {
				return queryfn2(data, idx, query);
			} catch (e) {
				if (called) throw e;
				called = true;
				return cb(null, e);
			}
		}

		let result;
		query.sources.forEach(function (source, idx) {
			source.query = query;
			// With the query as this, so a subquery in an argument of a table function finds this.queriesfn
			var rs = source.datafn.call(query, query, query.params, sourcefn, idx, alasql);
			if (typeof rs !== 'undefined') {
				// TODO - this is a hack: check if result is array - check all cases and make it more logical
				if ((query.intofn || query.intoallfn) && Array.isArray(rs) && !query.preserveArrayResult) {
					rs = rs.length;
				}
				result = rs;
			}
		});
		insync = false;

		if (query.sources.length == 0) {
			try {
				result = queryfn3(query);
			} catch (e) {
				if (cb) return cb(null, e);
				else throw e;
			}
		}
		return result;
	}
	function queryfn2(data, idx, query) {
		let source = query.sources[idx];
		source.data = data;
		if (typeof source.data === 'function') {
			source.getfn = source.data;
			source.dontcache = source.getfn.dontcache;
			if (['OUTER', 'RIGHT', 'ANTI'].includes(source.joinmode)) {
				source.dontcache = false;
			}
			source.data = {};
		}

		query.sourceslen--;
		if (query.sourceslen > 0) return;

		return queryfn3(query);
	}

	function queryfn3(query) {
		var scope = query.scope,
			jlen;

		// Preindexation of data sources
		preIndex(query);

		// Prepare variables
		query.data = [];
		query.xgroups = Object.create(null);
		query.groups = [];

		// Level of Joins
		var h = 0;

		// A join run in another order than FROM collects its rows here, see compileWhereJoins
		if (query.joinsorted) {
			query.joinrows = [];
			query.joinat = [];
			query.sources.forEach(function (source) {
				if (source.optimization == 'ix') {
					source.rowat = new Map();
					source.data.forEach(function (row, i) {
						if (!source.rowat.has(row)) source.rowat.set(row, i);
					});
				}
			});
		}

		// An APPLY whose SELECT reads a file answers later; the outer rows it was run for wait here,
		// and the query finishes once all of them have their rows (#3238)
		query.applywaits = [];
		var walking = true;
		query.applyanswered = function () {
			if (walking || query.applywaits.some(wait => !('data' in wait))) return;
			var waits = query.applywaits;
			query.applywaits = [];
			try {
				for (var w = 0; w < waits.length; w++) {
					if (waits[w].err) throw waits[w].err;
					applyRows(query, waits[w].scope, waits[w].h, waits[w].data);
				}
				// An APPLY further on may wait in turn
				if (query.applywaits.length === 0) queryfn4(query);
			} catch (e) {
				if (!query.cb) throw e;
				query.cb(null, e);
			}
		};

		// Start walking over data
		doJoin(query, scope, h);
		walking = false;
		if (query.applywaits.length > 0) return;
		return queryfn4(query);
	}

	// Everything after the join: grouping, set operations, order, limit and the result
	function queryfn4(query) {
		var jlen;

		if (query.joinsorted) {
			query.joinrows.sort(function (a, b) {
				for (var k = 0; k < a.at.length; k++) {
					if (a.at[k] !== b.at[k]) return a.at[k] - b.at[k];
				}
				return 0;
			});
			query.joinrows.forEach(function (row) {
				if (query.groupfn) {
					query.groupfn(row.scope, query.params, alasql);
				} else {
					query.data.push(query.selectfn(row.scope, query.params, alasql));
				}
			});
			query.joinrows = query.joinat = undefined;
			query.sources.forEach(function (source) {
				source.rowat = undefined;
			});
		}

		// If grouping, then filter groups with HAVING function
		if (query.groupfn) {
			query.data = [];
			if (query.groups.length === 0 && query.allgroups.length === 0) {
				var g = {};
				if (query.selectGroup.length > 0) {
					query.selectGroup.forEach(function (sg) {
						if (
							sg.aggregatorid == 'COUNT' ||
							sg.aggregatorid == 'SUM' ||
							sg.aggregatorid == 'TOTAL'
						) {
							g[sg.nick] = 0;
						} else {
							g[sg.nick] = undefined;
						}
					});
				}
				query.groups = [g];
			}

			if (query.aggrKeys.length > 0) {
				var gfns = '';
				query.aggrKeys.forEach(function (col) {
					// For multi-column aggregates, pass undefined for each column parameter
					var undefinedArgs = '';
					if (col.args && col.args.length > 1) {
						// Multi-column: pass undefined for each argument, then accumulator, then stage
						undefinedArgs = Array(col.args.length).fill('undefined').join(',') + ',';
					} else {
						// Single column: pass undefined, accumulator, stage
						undefinedArgs = 'undefined,';
					}
					gfns += `
				g[${JSON.stringify(col.nick)}] = alasql.aggr[${JSON.stringify(
					col.funcid
				)}](${undefinedArgs}g[${JSON.stringify(col.nick)}],3); `;
				});
				var gfn = new Function('g,params,alasql', 'var y;' + gfns);
			}

			for (var i = 0, ilen = query.groups.length; i < ilen; i++) {
				var g = query.groups[i];

				if (gfn) gfn(g, query.params, alasql);

				if (!query.havingfn || query.havingfn(g, query.params, alasql)) {
					var d = query.selectgfn(g, query.params, alasql);

					for (const key in query.groupColumns) {
						// only remove columns where the alias is also not a column in the result
						// and no other alias in the result also points to the same nick
						if (
							query.groupColumns[key] !== key &&
							d[query.groupColumns[key]] &&
							!query.groupColumns[query.groupColumns[key]]
						) {
							// Check if any other key in the result also maps to this nick
							var nick = query.groupColumns[key];
							var otherAliasExists = false;
							for (const otherKey in query.groupColumns) {
								if (otherKey !== key && query.groupColumns[otherKey] === nick && d[otherKey]) {
									otherAliasExists = true;
									break;
								}
							}
							if (!otherAliasExists) {
								delete d[query.groupColumns[key]];
							}
						}
					}
					query.data.push(d);
				}
			}
		}
		// Remove distinct values
		doDistinct(query);

		// The TOP of the first SELECT of a set operation limits that SELECT before its rows
		// are combined. A TOP with the ORDER BY of the statement stays in query.limit and is
		// applied after the set operation, as in 4.x.
		doTop(query);

		// UNION / UNION ALL
		if (query.unionallfn) {
			// TODO Simplify this part of program
			var ud, nd;
			if (query.corresponding) {
				ud = query.unionallfn(query.params, undefined, query.oldscope);
			} else {
				nd = query.unionallfn(
					query.params,
					undefined,
					query.oldscope,
					as(query.unionallfn, 'RECORDSET')
				);
				ud = [];
				ilen = nd.data.length;
				for (var i = 0; i < ilen; i++) {
					var r = {};
					if (query.columns.length) {
						jlen = Math.min(query.columns.length, nd.columns.length);
						for (var j = 0; j < jlen; j++) {
							r[query.columns[j].columnid] = nd.data[i][nd.columns[j].columnid];
						}
					} else {
						jlen = nd.columns.length;
						for (var j = 0; j < jlen; j++) {
							r[nd.columns[j].columnid] = nd.data[i][nd.columns[j].columnid];
						}
					}
					ud.push(r);
				}
			}
			query.data = query.data.concat(ud);
		} else if (query.unionfn) {
			if (query.corresponding) {
				ud = query.unionfn(query.params, undefined, query.oldscope, as(query.unionfn, 'ARRAY'));
			} else {
				nd = query.unionfn(query.params, undefined, query.oldscope, as(query.unionfn, 'RECORDSET'));
				ud = [];
				ilen = nd.data.length;
				for (var i = 0; i < ilen; i++) {
					r = {};
					if (query.columns.length) {
						jlen = Math.min(query.columns.length, nd.columns.length);
						for (var j = 0; j < jlen; j++) {
							r[query.columns[j].columnid] = nd.data[i][nd.columns[j].columnid];
						}
					} else {
						jlen = nd.columns.length;
						for (var j = 0; j < jlen; j++) {
							r[nd.columns[j].columnid] = nd.data[i][nd.columns[j].columnid];
						}
					}
					ud.push(r);
				}
			}

			query.data = compare.union(query.data, ud);
		} else if (query.exceptfn) {
			if (query.corresponding) {
				var ud = query.exceptfn(
					query.params,
					undefined,
					query.oldscope,
					as(query.exceptfn, 'ARRAY')
				);
			} else {
				var nd = query.exceptfn(
					query.params,
					undefined,
					query.oldscope,
					as(query.exceptfn, 'RECORDSET')
				);
				var ud = [];
				for (var i = 0, ilen = nd.data.length; i < ilen; i++) {
					ud.push(setOperationRow(query, nd, nd.data[i]));
				}
			}

			query.data = compare.except(query.data, ud);
		} else if (query.intersectfn) {
			if (query.corresponding) {
				ud = query.intersectfn(query.params, undefined, query.oldscope);
			} else {
				nd = query.intersectfn(
					query.params,
					undefined,
					query.oldscope,
					as(query.intersectfn, 'RECORDSET')
				);
				ud = [];
				ilen = nd.data.length;
				for (i = 0; i < ilen; i++) {
					ud.push(setOperationRow(query, nd, nd.data[i]));
				}
			}

			query.data = compare.intersect(query.data, ud);
		}

		// Populate order keys for UNION/INTERSECT/EXCEPT before ordering
		if (
			query.orderfn &&
			query.orderColumns &&
			(query.unionallfn || query.unionfn || query.exceptfn || query.intersectfn)
		) {
			for (i = 0, ilen = query.data.length; i < ilen; i++) {
				for (var idx = 0; idx < query.orderColumns.length; idx++) {
					var v = query.orderColumns[idx];
					var key = '$$$' + idx;
					var r = query.data[i];
					if (v instanceof yy.Column && r[v.columnid] !== undefined) {
						r[key] = r[v.columnid];
					} else if (v instanceof yy.Column) {
						// Column not found in row, set to null or undefined
						r[key] = undefined;
					} else {
						// For expressions, we'd need to evaluate them, but for now just skip
						r[key] = undefined;
					}
					// Add to removeKeys if not already there
					if (i === 0 && query.removeKeys.indexOf(key) === -1) {
						query.removeKeys.push(key);
					}
				}
			}
		}

		// Ordering
		if (query.orderfn) {
			if (query.explain) var ms = Date.now();
			query.data = query.data.sort(query.orderfn);
			if (query.explain) {
				query.explaination.push({
					explid: query.explid++,
					description: 'QUERY BY',
					ms: Date.now() - ms,
				});
			}
		}

		// DISTINCT ON: after ordering, keep the first row of each key
		if (query.distinctOn) {
			var seen = new Set();
			query.data = query.data.filter(function (r) {
				if (seen.has(r['$$distinctOn'])) return false;
				seen.add(r['$$distinctOn']);
				return true;
			});
		}

		// Reduce to limit and offset
		doLimit(query);

		// TODO: Check what artefacts rest from Angular.js
		if (typeof angular != 'undefined') {
			query.removeKeys.push('$$hashKey');
		}

		if (query.removeKeys.length > 0) {
			var removeKeys = query.removeKeys;

			// Remove from data
			jlen = removeKeys.length;
			if (jlen > 0) {
				ilen = query.data.length;
				for (i = 0; i < ilen; i++) {
					for (j = 0; j < jlen; j++) {
						delete query.data[i][removeKeys[j]];
					}
				}
			}

			// Remove from columns list
			if (query.columns.length > 0) {
				query.columns = query.columns.filter(function (column) {
					var found = false;
					removeKeys.forEach(function (key) {
						if (column.columnid == key) found = true;
					});
					return !found;
				});
			}
		}

		if (typeof query.removeLikeKeys != 'undefined' && query.removeLikeKeys.length > 0) {
			var removeLikeKeys = query.removeLikeKeys;

			// Remove unused columns
			// SELECT * REMOVE COLUMNS LIKE "%b"
			for (var i = 0, ilen = query.data.length; i < ilen; i++) {
				r = query.data[i];
				for (var k in r) {
					for (j = 0; j < query.removeLikeKeys.length; j++) {
						if (alasql.utils.like(query.removeLikeKeys[j], k)) {
							delete r[k];
						}
					}
				}
			}

			if (query.columns.length > 0) {
				query.columns = query.columns.filter(function (column) {
					var found = false;
					removeLikeKeys.forEach(function (key) {
						if (alasql.utils.like(key, column.columnid)) {
							found = true;
						}
					});
					return !found;
				});
			}
		}

		if (query.pivotfn) query.pivotfn();

		if (query.unpivotfn) query.unpivotfn();

		if (query.intoallfn) {
			var res = query.intoallfn(query.columns, query.cb, query.params, query.alasql);
			return res;
		}

		if (query.intofn) {
			ilen = query.data.length;
			for (i = 0; i < ilen; i++) {
				query.intofn(query.data[i], i, query.params, query.alasql);
			}
			if (query.cb) query.cb(query.data.length, query.A, query.B);
			return query.data.length;
		}
		res = query.data;
		if (query.cb) res = query.cb(query.data, query.A, query.B);
		return res;
	}

	// The TOP of one part of a set operation
	function doTop(query) {
		var top = typeof query.topParam === 'undefined' ? query.top : query.ctx.top;
		if (top) {
			var end = query.percent ? ((query.data.length * top) / 100) | 0 : top | 0;
			query.data = query.data.slice(0, end);
		}
		if (typeof query.topParam !== 'undefined' || typeof query.top !== 'undefined') {
			query.percent = undefined;
		}
	}

	// Limiting
	function doLimit(query) {
		var limit = typeof query.limitParam === 'undefined' ? query.limit : query.ctx.limit;
		var offset = typeof query.offsetParam === 'undefined' ? query.offset : query.ctx.offset;

		if (limit) {
			var start = 0;
			if (offset) {
				start = offset | 0 || 0;
				start = start < 0 ? 0 : start;
			}
			var end;
			if (query.percent) {
				end = (((query.data.length * limit) / 100) | 0) + start;
			} else {
				end = (limit | 0) + start;
			}
			query.data = query.data.slice(start, end);
		}
	}

	// Distinct
	function doDistinct(query) {
		if (query.distinct) {
			var uniq = {};
			// TODO: Speedup, because Object.keys is slow**
			// TODO: Problem with DISTINCT on objects
			var keys = Object.keys(query.data[0] || []);
			for (var i = 0, ilen = query.data.length; i < ilen; i++) {
				uniq[compare.distinctKey(query.data[i], keys)] = query.data[i];
			}
			query.data = [];
			for (var key in uniq) {
				query.data.push(uniq[key]);
			}
		}
	}

	// Optimization: preliminary indexation of joins
	var preIndex = function (query) {
		//	console.log(query);
		// Loop over all sources
		// Todo: make this loop smaller and more graspable
		for (var k = 0, klen = query.sources.length; k < klen; k++) {
			var source = query.sources[k];
			delete source.ix;
			// Declare variables at function scope for use across if/else branches
			var scope, i, ilen, dataw, ixx, addr, group, res;
			// If there is indexation rule
			if (k > 0 && source.optimization == 'ix' && source.onleftfn && source.onrightfn) {
				// An index built on the filtered rows depends on the parameters the filter reads, which
				// are not in the cache key, so only an index of the whole table is cached on it.
				// An index whose key reads a parameter, a variable or a user function is only
				// valid for the values of this run, so it is neither reused nor kept (#3075).
				// A view is re-executed on every query, so an index cached on it can be stale
				// after its base tables change (#3065)
				var ixkeyfns = source.onrightfns + '`';
				var cacheable =
					!source.srcwherefns &&
					!/\bparams\[|\balasql\.(vars|fn)\[/.test(ixkeyfns) &&
					source.databaseid &&
					alasql.databases[source.databaseid].tables[source.tableid] &&
					!alasql.databases[source.databaseid].tables[source.tableid].view;
				// If there is no table.indices - create it
				if (cacheable) {
					if (!alasql.databases[source.databaseid].tables[source.tableid].indices)
						query.database.tables[source.tableid].indices = {};
					// Check if index already exists
					ixx = alasql.databases[source.databaseid].tables[source.tableid].indices[hash(ixkeyfns)];
					if (!alasql.databases[source.databaseid].tables[source.tableid].dirty && ixx) {
						source.ix = ixx;
					}
				}

				if (!source.ix) {
					source.ix = {};
					// Walking over source data
					scope = {};
					i = 0;
					ilen = source.data.length;
					//				while(source.getfn i<ilen) {

					while (
						(dataw = source.data[i]) ||
						(source.getfn && (dataw = source.getfn(i))) ||
						i < ilen
					) {
						if (source.getfn && !source.dontcache) source.data[i] = dataw;

						// Prepare scope for indexation
						scope[source.alias || source.tableid] = dataw;

						// Check if it apply to where function
						if (source.srcwherefn.call(query, scope, query.params, alasql)) {
							// Create index entry for each address
							var addr = source.onrightfn.call(query, scope, query.params, alasql);
							var group = source.ix[addr];
							if (!group) {
								group = source.ix[addr] = [];
							}
							group.push(dataw);
						}
						i++;
					}

					if (cacheable) {
						// Save index to original table
						alasql.databases[source.databaseid].tables[source.tableid].indices[hash(ixkeyfns)] =
							source.ix;
					}
				}

				// Optimization for WHERE column = expression
			} else if (source.wxleftfn) {
				if (!alasql.databases[source.databaseid].engineid) {
					// Check if index exists
					ixx =
						alasql.databases[source.databaseid].tables[source.tableid].indices[
							hash(source.wxleftfns + '`')
						];
				}
				if (!alasql.databases[source.databaseid].tables[source.tableid].dirty && ixx) {
					// Use old index if exists
					source.ix = ixx;
					// Reduce data (apply filter)
					source.data = source.ix[source.wxrightfn(null, query.params, alasql)];
				} else {
					// Create new index
					source.ix = {};
					// Prepare scope
					scope = {};
					// Walking on each source line
					i = 0;
					ilen = source.data.length;
					dataw;
					//				while(source.getfn i<ilen) {

					while (
						(dataw = source.data[i]) ||
						(source.getfn && (dataw = source.getfn(i))) ||
						i < ilen
					) {
						if (source.getfn && !source.dontcache) source.data[i] = dataw;
						//					for(var i=0, ilen=source.data.length; i<ilen; i++) {
						scope[source.alias || source.tableid] = source.data[i];
						// Create index entry
						addr = source.wxleftfn(scope, query.params, alasql);
						group = source.ix[addr];
						if (!group) {
							group = source.ix[addr] = [];
						}
						group.push(source.data[i]);
						i++;
					}
					if (!alasql.databases[source.databaseid].engineid) {
						alasql.databases[source.databaseid].tables[source.tableid].indices[
							hash(source.wxleftfns + '`')
						] = source.ix;
					}
				}
				// Apply where filter to reduces rows
				if (source.srcwherefns) {
					if (source.data) {
						scope = {};
						source.data = source.data.filter(function (r) {
							scope[source.alias] = r;
							return source.srcwherefn.call(query, scope, query.params, alasql);
						});
					} else {
						source.data = [];
					}
				}
				// If there is no any optimization than apply srcwhere filter
			} else if (source.srcwherefns && !source.dontcache) {
				if (source.data) {
					scope = {};
					// TODO!!!!! Data as Function

					source.data = source.data.filter(function (r) {
						scope[source.alias] = r;
						return source.srcwherefn.call(query, scope, query.params, alasql);
					});

					scope = {};
					i = 0;
					ilen = source.data.length;
					res = [];

					while (
						(dataw = source.data[i]) ||
						(source.getfn && (dataw = source.getfn(i))) ||
						i < ilen
					) {
						if (source.getfn && !source.dontcache) source.data[i] = dataw;
						scope[source.alias] = dataw;
						if (source.srcwherefn.call(query, scope, query.params, alasql)) res.push(dataw);
						i++;
					}
					source.data = res;
				} else {
					source.data = [];
				}
			}
			// Change this to another place (this is a wrong)
			if (source.databaseid && alasql.databases[source.databaseid].tables[source.tableid]) {
			} else {
				// this is a subquery?
			}
		}
	};

	internal.queryfn = queryfn;
}
