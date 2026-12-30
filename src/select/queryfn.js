import {distinctIndexes, sortRows, sortRowsWith} from './orderby.js';
import {cloneDeep, hash} from '../utils/helpers.js';
import {errorsToCallback, reportError} from '../engine/source.js';

export default function install(alasql, internal) {
	var yy = alasql.yy;
	var doJoin = internal.doJoin;
	var applyRows = internal.applyRows;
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

	// The modifier a part of UNION, EXCEPT or INTERSECT runs with. A modifier written on the
	// part (SELECT VALUE ...) is not used there, as the set operation needs its rows (#3193).
	// It is given to the run of the part, not written on its compiled query (#2596)
	function as(fn, modifier) {
		return fn.query ? {modifier: modifier} : undefined;
	}

	/*
		One run of a compiled SELECT. The steps are to open the sources, join their rows and finish
		the result. A source gives its rows to arrive, at once or later as a file does, and the one
		that is last goes on with the join.

		With a callback the run answers with cb(result) or cb(null, err), and an error that the
		callback itself throws is not sent back to it. Without one an error is thrown, as is most
		often an error while every source answers at once (see errorsToCallback).
		shape(query, result) gives the result the form of its modifier.
	*/
	function runQuery(query, ctx, shape) {
		const cb = ctx.cb;
		// True while the sources are opened
		let insync = true;
		let answered = false;
		let missing = query.sources.length;

		// Generated code reads this.query both when this is the query and when it is a source
		query.query = query;
		query.scope = query.oldscope ? cloneDeep(query.oldscope) : {};

		// The target of INTO calls it as well, and a file function reports an error to it
		query.cb = function (res, err) {
			if (err) return fail(err);
			res = shape(query, res);
			answered = true;
			if (cb) cb(res);
			return res;
		};

		function fail(err) {
			if (answered) return;
			if (!cb) throw err;
			answered = true;
			return cb(null, err || new Error(err));
		}

		// source is the one whose rows the step follows, if any
		function guard(step, source) {
			try {
				return step();
			} catch (err) {
				if (answered || (insync && !errorsToCallback(source))) throw err;
				if (insync && source) return reportError(err, query);
				return fail(err);
			}
		}

		// 4.x: a function can call back more than once. Every call counts as a source, and each one
		// after the last source runs the rest of the query again (#3371)
		function arrive(source, rows) {
			setRows(source, rows);
			missing--;
			if (missing <= 0) return guard(joinAndFinish, source);
		}

		function joinAndFinish() {
			let walking = true;
			// An APPLY whose SELECT reads a file answers later. The outer rows it was run for wait
			// here, and are joined once all of them have their rows (#3238)
			query.applywaits = [];
			query.applyanswered = () => {
				if (!walking) guard(joinLateRows);
			};
			joinSources(query);
			walking = false;
			if (query.applywaits.length === 0) return finishRows(query);
		}

		function joinLateRows() {
			const waits = query.applywaits;
			if (waits.some(wait => !('data' in wait))) return;
			query.applywaits = [];
			for (const wait of waits) {
				if (wait.err) return fail(wait.err);
				applyRows(query, wait.scope, wait.h, wait.data);
			}
			// An APPLY further on may wait in turn
			if (query.applywaits.length === 0) finishRows(query);
		}

		let result;
		query.sources.forEach(function (source, idx) {
			source.query = query;
			const value = source.runInside
				? runInside(source, idx)
				: arrive(source, source.open(query.params, true, query, idx));
			if (value !== undefined) result = value;
		});
		if (query.sources.length === 0) result = guard(joinAndFinish);
		insync = false;
		return result;

		// Gives a function or an engine its callback, which may get an error in place of rows
		function runInside(source, idx) {
			let called = false;
			const give = function (rows, err) {
				called = true;
				// They pass the source index as their second argument
				if (!(err instanceof Error)) return arrive(source, rows);
				if (insync) throw err;
				return fail(err);
			};
			const value = source.runInside(query.params, give, idx, query);
			// An async function can fail before it calls back, and then only its promise has the
			// error. An error after that is not one of the query, and stays unhandled (#3385)
			if (cb && !called && value instanceof Promise) {
				value.catch(err => {
					if (called) throw err;
					fail(err);
				});
			}
			return value;
		}
	}

	function setRows(source, rows) {
		source.data = rows;
		if (typeof source.data === 'function') {
			source.getfn = source.data;
			source.dontcache = source.getfn.dontcache;
			if (['OUTER', 'RIGHT', 'ANTI'].includes(source.joinmode)) {
				source.dontcache = false;
			}
			source.data = {};
		}
	}

	function joinSources(query) {
		// Preindexation of data sources
		preIndex(query);

		// Prepare variables
		query.data = [];
		if (query.orderkeysfn) query.orderkeys = [];
		if (query.distinctonfn) query.distinctonkeys = [];
		if (query.groupfn) query.partition = internal.group.start();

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

		doJoin(query, query.scope, 0);
	}

	// Everything after the join: grouping, set operations, order, limit and the result
	function finishRows(query) {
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
					const result = query.selectfn(row.scope, query.params, alasql);
					query.data.push(result);
					if (query.distinctonfn) {
						query.distinctonkeys.push(query.distinctonfn(row.scope, result, query.params, alasql));
					}
					if (query.orderkeysfn) {
						query.orderkeys.push(query.orderkeysfn(row.scope, result, query.params, alasql));
					}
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
			var plan = query.group;
			var groups = internal.group.groupsOf(plan, query.partition);
			// 4.x: SELECT * shows an aggregate under its text beside its alias, and hides it again
			var hide = plan.hide ? internal.group.rules4x.hideAliased : undefined;

			for (var i = 0, ilen = groups.length; i < ilen; i++) {
				var g = groups[i];

				if (plan.finishfn) plan.finishfn(g, query.params, alasql);

				if (!query.havingfn || query.havingfn(g, query.params, alasql)) {
					var d = query.selectgfn(g, query.params, alasql);
					if (query.orderkeysfn) {
						query.orderkeys.push(query.orderkeysfn(g, d, query.params, alasql));
					}
					if (hide) hide(d, query.groupColumns);
					query.data.push(d);
				}
			}
		}
		// Remove distinct values
		doDistinct(query);

		// UNION / UNION ALL
		if (query.unionallfn) {
			// TODO Simplify this part of program
			var ud, nd;
			if (query.corresponding) {
				ud = query.unionallfn(
					query.params,
					undefined,
					query.oldscope,
					as(query.unionallfn, 'ARRAY')
				);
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

			query.data = query.combinefn(query.data, ud);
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

			query.data = query.combinefn(query.data, ud);
		} else if (query.intersectfn) {
			if (query.corresponding) {
				ud = query.intersectfn(
					query.params,
					undefined,
					query.oldscope,
					as(query.intersectfn, 'ARRAY')
				);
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

			query.data = query.combinefn(query.data, ud);
		}

		// Ordering
		if (query.orderfn) {
			if (query.explain) var ms = Date.now();
			// The rows of a set operation get their keys here, after the operation
			if (query.setorderkeysfn) {
				query.orderkeys = query.data.map(row =>
					query.setorderkeysfn(undefined, row, query.params, alasql)
				);
			}
			if (query.distinctonkeys) {
				var sorted = sortRowsWith(query.data, query.orderkeys, query.orderfn, query.distinctonkeys);
				query.data = sorted.rows;
				query.distinctonkeys = sorted.beside;
			} else {
				query.data = sortRows(query.data, query.orderkeys, query.orderfn);
			}
			if (query.explain) {
				query.explaination.push({
					explid: query.explid++,
					description: 'QUERY BY',
					ms: Date.now() - ms,
				});
			}
		}

		// DISTINCT ON: after ordering, keep the first row of each key
		if (query.distinctonkeys) {
			query.data = distinctIndexes(query.distinctonkeys, key => key).map(i => query.data[i]);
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

		// INTO: the target reads the finished result and gives what the statement returns
		if (query.intofn) {
			var result = {rows: query.data, columns: query.columns};
			return query.intofn(result, query.params, query.cb);
		}
		return query.cb(query.data);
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

	/*
		DISTINCT gives one row for each key of the finished rows. The key is made from all
		output columns (compare.js), and the columns are those of the first row.

		With ORDER BY the rows are a partition: each group gives its first row with the sort
		keys of that row, in the order the groups were first seen, as SQLite does.

		Without ORDER BY 4.x keeps the keys in a plain object, and gives the last row of each
		key in the order the object lists them. #3265 moves it to the store of the groups.
	*/
	function doDistinct(query) {
		if (!query.distinct) return;
		// TODO: Speedup, because Object.keys is slow**
		// TODO: Problem with DISTINCT on objects
		var keys = Object.keys(query.data[0] || []);
		var data = query.data;
		if (query.orderkeys) {
			// a group is the number of its first row
			var orderkeys = query.orderkeys;
			var rows = internal.partition(true);
			var at = 0;
			var first = () => at;
			for (var ilen = data.length; at < ilen; at++) {
				rows.find(query.distinctkeyfn(data[at], keys), first);
			}
			query.data = rows.groups.map(i => data[i]);
			query.orderkeys = rows.groups.map(i => orderkeys[i]);
			return;
		}
		var uniq = {};
		for (var i = 0, ilen = data.length; i < ilen; i++) {
			uniq[query.distinctkeyfn(data[i], keys)] = data[i];
		}
		query.data = [];
		for (var key in uniq) {
			query.data.push(uniq[key]);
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

	internal.runQuery = runQuery;
}
