import {Node} from '../expression/node.js';
import {setOwn} from '../utils/helpers.js';
import {rowFiller} from '../statements/tablerules.js';
import {RunContext} from '../engine/runcontext.js';

export default function install(alasql, internal) {
	var yy = alasql.yy;
	var Query = alasql.Query;
	var runQuery = internal.runQuery;
	/*
//
// Select run-time part for Alasql.js
// Date: 03.11.2014
// (c) 2014, Andrey Gershun
//
*/

	//
	// Main part of SELECT procedure
	//

	/* global yy */

	yy.Select = class Select extends Node {
		// The aggregates of a subquery are its own
		collectAggregate() {
			return false;
		}

		// The alias of a column or a source is kept on the node it names, and is part of the select
		sameChildren(other) {
			return (
				super.sameChildren(other) &&
				sameAliases(this.columns, other.columns) &&
				sameAliases(this.from, other.from)
			);
		}

		toString() {
			var s;
			s = '';
			if (this.explain) {
				s += 'EXPLAIN ';
			}
			s += 'SELECT ';
			if (this.modifier) {
				s += this.modifier + ' ';
			}
			if (this.distinct) {
				s += 'DISTINCT ';
			}
			if (this.distinctOn) {
				s += 'DISTINCT ON (' + this.distinctOn.map(e => e.toString()).join(',') + ') ';
			}
			if (this.top) {
				s += 'TOP ' + this.top.toString() + ' ';
				if (this.percent) {
					s += 'PERCENT ';
				}
			}
			s += this.columns
				.map(function (col) {
					var s;
					s = col.toString();
					if (typeof col.as !== 'undefined') {
						s += ' AS ' + col.as;
					}
					return s;
				})
				.join(', ');
			if (this.from) {
				s +=
					' FROM ' +
					this.from
						.map(function (f) {
							var ss;
							ss = f.toString();
							if (f.as) {
								ss += ' AS ' + f.as;
							}
							return ss;
						})
						.join(',');
			}
			if (this.joins) {
				s += this.joins
					.map(function (jn) {
						var ss;
						ss = ' ';
						if (jn.joinmode) {
							ss += jn.joinmode + ' ';
						}
						if (jn.table) {
							ss += 'JOIN ' + jn.table.toString();
						} else if (jn.select) {
							ss += 'JOIN (' + jn.select.toString() + ')';
						} else if (jn instanceof alasql.yy.Apply) {
							ss += jn.toString();
						} else {
							throw new Error('Wrong type in JOIN mode');
						}
						if (jn.as) {
							ss += ' AS ' + jn.as;
						}
						if (jn.using) {
							ss += ' USING ' + jn.using.toString();
						}
						if (jn.on) {
							ss += ' ON ' + jn.on.toString();
						}
						return ss;
					})
					.join('');
			}
			if (this.where) {
				s += ' WHERE ' + this.where.toString();
			}
			if (this.group && this.group.length > 0) {
				s +=
					' GROUP BY ' +
					this.group
						.map(function (grp) {
							return grp.toString();
						})
						.join(', ');
			}
			if (this.having) {
				s += ' HAVING ' + this.having.toString();
			}
			// The head of (part) UNION ... prints the part as written
			if (this.parenthesised) s = '(' + this.from[0].toString() + ')';

			if (this.order && this.order.length > 0) {
				s +=
					' ORDER BY ' +
					this.order
						.map(function (ord) {
							return ord.toString();
						})
						.join(', ');
			}
			if (this.limit) {
				s += ' LIMIT ' + this.limit.toString();
			}
			if (this.offset) {
				s += ' OFFSET ' + this.offset.toString();
			}
			if (this.union) {
				s += ' UNION ' + (this.corresponding ? 'CORRESPONDING ' : '') + this.union.toString();
			}
			if (this.unionall) {
				s +=
					' UNION ALL ' + (this.corresponding ? 'CORRESPONDING ' : '') + this.unionall.toString();
			}
			if (this.except) {
				s += ' EXCEPT ' + (this.corresponding ? 'CORRESPONDING ' : '') + this.except.toString();
			}
			if (this.intersect) {
				s +=
					' INTERSECT ' + (this.corresponding ? 'CORRESPONDING ' : '') + this.intersect.toString();
			}
			return s;
		}

		/**
	 Select statement in expression
	 */
		toJS(context) {
			let outerContext = context === 'g' ? 'g.row' : context;
			const js = `this.queriesfn[${this.queriesidx}].get(this.ctx, ${outerContext})`;
			return internal.nullIsNull() ? internal.orNullJS(js) : js;
		}

		isFromDual(databaseid) {
			if (!this.from || this.from.length !== 1 || this.joins) {
				return false;
			}
			var fr = this.from[0];
			if (!(fr instanceof yy.Table) || fr.tableid.toUpperCase() !== 'DUAL') {
				return false;
			}
			var db = internal.bind.table(fr, databaseid).db;
			return !!db && !Object.keys(db.tables).some(tableid => tableid.toUpperCase() === 'DUAL');
		}

		// Compile SELECT statement
		compile(databaseid, params) {
			var db = alasql.databases[databaseid];

			// FROM DUAL is the same as no FROM, unless the database has a table of that name (#2860)
			if (this.isFromDual(databaseid)) {
				var from = this.from;
				this.from = undefined;
				try {
					return this.compile(databaseid, params);
				} finally {
					this.from = from;
				}
			}
			// The scope of this SELECT for bind.column, while it and its subqueries are compiled
			internal.bind.enter(this, databaseid);
			try {
				return this.compileInScope(databaseid, params, db);
			} finally {
				internal.bind.leave();
			}
		}

		// The errors of a FROM or JOIN that names a table or a database that does not exist, or
		// that is of a kind the compiler does not know. They are thrown here, after the
		// subqueries of WHERE are compiled and before FROM is, as they were when this walk also
		// built the dictionary of default columns.
		checkSources(databaseid) {
			if (this.from) {
				for (const fr of this.from) {
					if (fr instanceof yy.Table) {
						// a database that does not exist is a TypeError on the next line, as it was
						// (var, so that the bundler keeps the name that the engine puts in the error)
						var db = internal.bind.table(fr, databaseid).db;
						if (db.tables[fr.tableid] === undefined) {
							throw new Error('Table does not exist: ' + fr.tableid);
						}
					} else if (!(
						fr instanceof yy.Select ||
						fr instanceof yy.Search ||
						fr instanceof yy.ParamValue ||
						fr instanceof yy.VarValue ||
						fr instanceof yy.FuncValue ||
						fr instanceof yy.FromData ||
						fr instanceof yy.Json ||
						fr.inserted
					)) {
						throw new Error('Unknown type of FROM clause');
					}
				}
			}
			if (this.joins) {
				for (const jn of this.joins) {
					// a source without a name and without a table fails here, as it did
					void (jn.as || jn.json || jn.table.tableid);
					if (jn.table) {
						const ref = internal.bind.table(jn.table, databaseid);
						if (ref.db === undefined) {
							throw new Error('Database does not exist: ' + ref.databaseid);
						}
						if (ref.db.tables[jn.table.tableid] === undefined) {
							throw new Error('Table does not exist: ' + jn.table.tableid);
						}
					} else if (!(jn.select || jn.param || jn.func || jn.variable || jn.json)) {
						throw new Error('Unknown type of FROM clause');
					}
				}
			}
		}

		compileInScope(databaseid, params, db) {
			// Create variable for query
			var query = new Query();

			// Array with columns to be removed
			query.removeKeys = [];

			query.explain = this.explain; // Explain
			query.explaination = [];
			query.explid = 1;
			query.modifier = this.modifier;
			// What SELECT VALUE and the other modifiers give where there is no value
			query.none = internal.makeNull();

			query.database = db;
			// The rows of a run are on the copy of that run (#2596). The compiled query shows an
			// empty list, as it did between two runs before, and the list cannot take a row.
			query.data = Object.freeze([]);
			// 0. Compile the subqueries written in this SELECT (scalar, IN, NOT IN, ALL, SOME, EXISTS)
			this.compileQueries(query);

			this.checkSources(databaseid);

			// What the sources of this SELECT are and which columns they define: the scope that
			// compile() entered. It is passed to every toJS as its third argument.
			query.columnScope = internal.bind.current();

			// 1. Compile FROM clause
			query.fromfn = this.compileFrom(query);

			// 2. Compile JOIN clauses
			if (this.joins) {
				this.compileJoins(query);
			}

			query.sources.forEach(source => {
				source.unmatched = internal.unmatchedRow(source);
			});

			// todo?: 3. Compile SELECT clause
			// For ROWNUM()
			query.rownums = [];
			query.grouprownums = [];
			query.windowaggrs = []; // For window aggregate functions (COUNT/MAX/MIN/SUM/AVG with OVER)

			// Check if INTO OBJECT() is used - this affects how arrow expressions are compiled
			if (this.into instanceof yy.FuncValue && this.into.funcid.toUpperCase() === 'OBJECT') {
				query.intoObject = true;
			}

			this.compileSelectGroup0(query);

			if (this.group || query.selectGroup.length > 0) {
				query.selectgfns = this.compileSelectGroup1(query);
			} else {
				query.selectfns = this.compileSelect1(query, params);
			}

			// Remove columns clause
			this.compileRemoveColumns(query);

			// 5. Optimize WHERE and JOINS
			if (this.where) {
				this.compileWhereJoins(query);
			}

			// 4. Compile WHERE clause
			query.wherefn = this.compileWhere(query);

			// 6. Compile GROUP BY
			if (this.group || query.selectGroup.length > 0) {
				query.groupfn = this.compileGroup(query);
			}

			// 6. Compile HAVING
			if (this.having) {
				query.havingfn = this.compileHaving(query);
			}

			// 8. Compile ORDER BY clause
			if (this.order) {
				query.orderfn = this.compileOrder(query, params);
			}

			if (this.group || query.selectGroup.length > 0) {
				query.selectgfn = this.compileSelectGroup2(query);
			} else {
				query.selectfn = this.compileSelect2(query, params);
			}

			// 7. Compile DISTINCT, LIMIT and OFFSET
			let compare = internal.compare[internal.featureFlags.compare];
			if (internal.nullIsNull()) compare = compare.oneNull;
			query.distinct = this.distinct;
			if (this.distinct) query.distinctkeyfn = compare.distinctKey;
			query.distinctOn = !!this.distinctOn;
			if (
				this.distinctOn &&
				(this.group ||
					query.selectGroup.length > 0 ||
					this.union ||
					this.unionall ||
					this.except ||
					this.intersect)
			) {
				throw new Error(
					'DISTINCT ON is not supported with GROUP BY, aggregates, UNION, INTERSECT or EXCEPT'
				);
			}

			// 9. Compile PIVOT clause
			if (this.pivot) query.pivotfn = this.compilePivot(query);
			if (this.unpivot) query.pivotfn = this.compileUnpivot(query);

			// 10. Compile TOP/LIMIT/OFFSET/FETCH clause
			if (this.top) {
				if (this.top instanceof yy.ParamValue) {
					query.limitParam = this.top.param;
				} else {
					query.limit = this.top.value;
				}
			} else if (this.limit) {
				if (this.limit instanceof yy.ParamValue) {
					query.limitParam = this.limit.param;
				} else {
					query.limit = this.limit.value;
				}
				if (this.offset) {
					if (this.offset instanceof yy.ParamValue) {
						query.offsetParam = this.offset.param;
					} else {
						query.offset = this.offset.value;
					}
				}
			}

			query.percent = this.percent;

			// 9. Compile ordering function for UNION and UNIONALL
			query.corresponding = this.corresponding; // If CORRESPONDING flag exists
			if (this.union) {
				query.unionfn = this.union.compile(databaseid);
				query.combinefn = compare.union;
			} else if (this.unionall) {
				query.unionallfn = this.unionall.compile(databaseid);
			} else if (this.except) {
				query.exceptfn = this.except.compile(databaseid);
				query.combinefn = compare.except;
			} else if (this.intersect) {
				query.intersectfn = this.intersect.compile(databaseid);
				query.combinefn = compare.intersect;
			}

			// SELECT INTO
			if (this.into) compileInto(this, query, databaseid);
			// Now, compile all togeather into one function with query object in scope
			// The compiled query is shared by every run of the statement, so a run never writes to it.
			// Each run gets its own copy of it (#2596). state holds what
			// the statement around this one sets for the run (modifier).
			var extra;
			var statement = function (params, cb, oldscope, state) {
				var run = newRun(query, state, extra || (extra = unlisted(query)));
				run.params = params;
				// A subquery runs in a child of the run context of the statement around it
				run.ctx = (state && state.ctx) || new RunContext(params, run.database, cb);
				if (typeof run.limitParam !== 'undefined') {
					run.ctx.limit = params ? params[run.limitParam] : undefined;
				}
				if (typeof run.offsetParam !== 'undefined') {
					run.ctx.offset = params ? params[run.offsetParam] : undefined;
				}
				run.oldscope = oldscope;
				return runQuery(run, run.ctx, shapeResult);
			};

			statement.query = query;
			return statement;
		}

		execute(databaseid, params, cb) {
			return this.compile(databaseid)(params, cb);
			//	throw new Error('Insert statement is should be compiled')
		}

		compileQueries(query) {
			if (!this.queries) return;

			// Compile each subquery once. A subquery compiles the subqueries written in it, as
			// each SELECT has its own list from parsing on (#2666).
			query.queriesfn = internal.compileSubqueries(this.queries, query.database.databaseid, true);
		}
	};

	yy.Select.children = [
		'columns',
		'distinctOn',
		'top',
		'into',
		'from',
		'joins',
		'where',
		'group',
		'having',
		'order',
		'limit',
		'offset',
		'union',
		'unionall',
		'except',
		'intersect',
		'pivot',
		'unpivot',
		'removecolumns',
	];
	yy.Select.fields = [
		'modifier',
		'distinct',
		'all',
		'percent',
		'corresponding',
		'explain',
		'parenthesised',
	];

	function sameAliases(a, b) {
		if (!Array.isArray(a) || !Array.isArray(b)) return (a && a.as) == (b && b.as);
		return a.every((item, i) => (item && item.as) == (b[i] && b[i].as));
	}

	// The finished rows of a run, with the columns that number and count them, in the shape its
	// modifier asks for. The result of INTO comes here too, and is mostly a number.
	function shapeResult(run, res) {
		if (run.rownums.length > 0) {
			for (var i = 0, ilen = res.length; i < ilen; i++) {
				for (var j = 0, jlen = run.rownums.length; j < jlen; j++) {
					res[i][run.rownums[j]] = i + 1;
				}
			}
		}

		// Handle GROUP_ROW_NUMBER() and ROW_NUMBER() OVER (PARTITION BY ...) - restart numbering when grouping column(s) change
		if (run.grouprownums && run.grouprownums.length > 0) {
			for (var j = 0, jlen = run.grouprownums.length; j < jlen; j++) {
				var config = run.grouprownums[j];
				var partitionColumns;

				// Determine which columns to partition by
				if (config.partitionColumns && config.partitionColumns.length > 0) {
					// Use explicit PARTITION BY columns
					partitionColumns = config.partitionColumns;
				} else {
					// Fall back to first column for GROUP_ROW_NUMBER()
					var columnKeys = Object.keys(res[0] || {});
					partitionColumns = [columnKeys[0]];
				}

				var prevValues = null;
				var rowNum = 0;

				for (var i = 0, ilen = res.length; i < ilen; i++) {
					// Get current partition key (combination of all partition columns)
					var currentValues = partitionColumns
						.map(function (col) {
							return res[i][col];
						})
						.join('|');

					// Reset counter when partition changes
					if (i === 0 || currentValues !== prevValues) {
						rowNum = 1;
					} else {
						rowNum++;
					}

					res[i][config.as] = rowNum;
					prevValues = currentValues;
				}
			}
		}

		// Handle window aggregate functions - COUNT/MAX/MIN/SUM/AVG with OVER (PARTITION BY ...)
		if (run.windowaggrs && run.windowaggrs.length > 0) {
			for (var j = 0, jlen = run.windowaggrs.length; j < jlen; j++) {
				var config = run.windowaggrs[j];
				var partitions = {};

				// Group rows by partition
				for (var i = 0, ilen = res.length; i < ilen; i++) {
					var partitionKey =
						config.partitionColumns && config.partitionColumns.length > 0
							? config.partitionColumns
									.map(function (col) {
										return res[i][col];
									})
									.join('|')
							: '__all__';

					if (!partitions[partitionKey]) partitions[partitionKey] = [];
					partitions[partitionKey].push(i);
				}

				// Calculate and assign aggregate for each partition
				for (var partitionKey in partitions) {
					var rowIndices = partitions[partitionKey];
					var values = [];
					var colId = config.expression && config.expression.columnid;

					// Collect values from partition rows
					if (config.aggregatorid !== 'COUNT' || (colId && colId !== '*')) {
						for (var k = 0; k < rowIndices.length; k++) {
							var val = res[rowIndices[k]][colId];
							if (val != null) values.push(val);
						}
					}

					// Calculate aggregate
					var aggregateValue;
					switch (config.aggregatorid) {
						case 'COUNT':
							aggregateValue = colId && colId !== '*' ? values.length : rowIndices.length;
							break;
						case 'SUM':
							aggregateValue =
								values.length > 0
									? values.reduce(function (sum, v) {
											return sum + v;
										}, 0)
									: config.sumOfNone;
							break;
						case 'AVG':
							aggregateValue =
								values.length > 0
									? values.reduce(function (sum, v) {
											return sum + v;
										}, 0) / values.length
									: null;
							break;
						case 'MAX':
							aggregateValue = values.length > 0 ? Math.max.apply(null, values) : null;
							break;
						case 'MIN':
							aggregateValue = values.length > 0 ? Math.min.apply(null, values) : null;
							break;
					}

					// Assign aggregate value to all rows in partition
					for (var k = 0; k < rowIndices.length; k++) {
						res[rowIndices[k]][config.as] = aggregateValue;
					}
				}
			}
		}

		return modify(run, res);
	}

	/**
 Modify res according modifier
 @function
 @param {object} query Query object
 @param res {object|number|string|boolean} res Data to be converted
 */
	// The state of one run of a compiled query: a copy of the compiled query and one of each
	// source, one level deep, so the compiled functions are shared and a write lands on the copy.
	// The lists a run adds to are copied too. A copy and not Object.create(compiled): an object
	// per run with the compiled query as its prototype has a shape of its own for every compiled
	// statement, and Node ran a statement that is compiled on every run (a CTE) three times slower.
	//
	// The copy names every field. A correlated subquery runs once per outer row, and a copy
	// field by field in a loop (Object.assign) took a tenth to a third of such a query. A field
	// that is not named here is found at the first run of a statement (unlisted) and copied by
	// name after that, so a new field works without being added here; it is only slower.
	function copyQuery(q) {
		return {
			alasql: q.alasql,
			columns: q.columns,
			xcolumns: q.xcolumns,
			selectGroup: q.selectGroup,
			groupColumns: q.groupColumns,
			removeKeys: q.removeKeys,
			explain: q.explain,
			explaination: q.explaination,
			explid: q.explid,
			modifier: q.modifier,
			none: q.none,
			database: q.database,
			data: q.data,
			columnScope: q.columnScope,
			queriesfn: q.queriesfn,
			sources: q.sources,
			aliases: q.aliases,
			defaultTableid: q.defaultTableid,
			fromfn: q.fromfn,
			rownums: q.rownums,
			grouprownums: q.grouprownums,
			windowaggrs: q.windowaggrs,
			selectColumns: q.selectColumns,
			selectgfns: q.selectgfns,
			groupStar: q.groupStar,
			dirtyColumns: q.dirtyColumns,
			wherefn: q.wherefn,
			intoObject: q.intoObject,
			selectfns: q.selectfns,
			wherefns: q.wherefns,
			joinsorted: q.joinsorted,
			group: q.group,
			ixsources: q.ixsources,
			selectfn: q.selectfn,
			removeLikeKeys: q.removeLikeKeys,
			distinct: q.distinct,
			orderfns: q.orderfns,
			distinctOn: q.distinctOn,
			groupfn: q.groupfn,
			orderfn: q.orderfn,
			orderkeysfn: q.orderkeysfn,
			distinctonfn: q.distinctonfn,
			distinctkeyfn: q.distinctkeyfn,
			percent: q.percent,
			setorderkeysfn: q.setorderkeysfn,
			ordernames: q.ordernames,
			selectgfn: q.selectgfn,
			corresponding: q.corresponding,
			limit: q.limit,
			havingfns: q.havingfns,
			pivotfn: q.pivotfn,
			unionallfn: q.unionallfn,
			unionfn: q.unionfn,
			intersectfn: q.intersectfn,
			exceptfn: q.exceptfn,
			combinefn: q.combinefn,
			offset: q.offset,
			havingfn: q.havingfn,
			intofn: q.intofn,
			intoKeepsText: q.intoKeepsText,
			limitParam: q.limitParam,
			offsetParam: q.offsetParam,
			ctx: q.ctx,
			firstRow: q.firstRow,
			stopped: q.stopped,
		};
	}
	function copySource(s) {
		return {
			alias: s.alias,
			databaseid: s.databaseid,
			joinmode: s.joinmode,
			applymode: s.applymode,
			tableid: s.tableid,
			onmiddlefn: s.onmiddlefn,
			srcwherefns: s.srcwherefns,
			srcwherefn: s.srcwherefn,
			columns: s.columns,
			open: s.open,
			runInside: s.runInside,
			statementOf: s.statementOf,
			onleftfns: s.onleftfns,
			optimization: s.optimization,
			applyselect: s.applyselect,
			onleftfn: s.onleftfn,
			onmiddlefns: s.onmiddlefns,
			onrightfns: s.onrightfns,
			onrightfn: s.onrightfn,
			fromidx: s.fromidx,
			unmatched: s.unmatched,
		};
	}
	function missing(from, copy) {
		return Object.keys(from).filter(key => !(key in copy));
	}
	// The fields of this compiled query and of its sources that the two copies above do not name
	function unlisted(compiled) {
		return {
			query: missing(compiled, copyQuery(compiled)),
			sources: compiled.sources.map(source => missing(source, copySource(source))),
		};
	}
	function newRun(compiled, state, extra) {
		var run = copyQuery(compiled);
		var i, j, keys;
		for (keys = extra.query, i = 0; i < keys.length; i++) run[keys[i]] = compiled[keys[i]];
		var sources = compiled.sources;
		var copy = new Array(sources.length);
		for (i = 0; i < sources.length; i++) {
			copy[i] = copySource(sources[i]);
			for (keys = extra.sources[i], j = 0; j < keys.length; j++)
				copy[i][keys[j]] = sources[i][keys[j]];
		}
		run.sources = copy;
		run.removeKeys = compiled.removeKeys.slice();
		run.columns = compiled.columns.slice();
		run.explaination = compiled.explaination.slice();
		// By name, as Object.assign costs a correlated subquery, which runs per outer row (#3164)
		if (state) {
			if (state.modifier !== undefined) run.modifier = state.modifier;
			if (state.firstRow !== undefined) run.firstRow = state.firstRow;
		}
		return run;
	}

	/*
		SELECT INTO

		The target of INTO is one function, query.intofn(result, params, cb). It reads the
		finished result, {rows, columns}, and gives what the statement returns. It is called
		with the run as this, for the arguments of an INTO function, which are compiled.
	*/
	function compileInto(select, query, databaseid) {
		var into = select.into;
		if (into instanceof yy.Table) {
			const ref = internal.bind.table(into, databaseid);
			const tableid = into.tableid;
			if (alasql.options.autocommit && ref.db.engineid) {
				// A table of an external database, when AUTOCOMMIT is on
				const engineid = ref.db.engineid;
				const fills = internal.nullIsNull();
				query.intofn = listAsLength(function (result, params, cb) {
					let rows = result.rows;
					if (fills) {
						// The engine stores the rows as they are
						const db = alasql.databases[ref.databaseid];
						const fillrow = rowFiller(db.tables[tableid] || {});
						rows = rows.map(row => fillrow(row, db, params, alasql));
					}
					return alasql.engines[engineid].intoTable(
						ref.databaseid,
						tableid,
						rows,
						result.columns,
						cb
					);
				});
			} else {
				// A table of AlaSQL: each value is converted to the type of its column
				const dbid = ref.databaseid;
				// The filler of the table, which can be made or changed after this is compiled
				let fillrow, filled;
				const fills = internal.nullIsNull();
				query.intofn = eachRow(function (r) {
					var db = alasql.databases[dbid];
					var table = db.tables[tableid];
					var converted = {};
					for (var key in r) {
						var colDef = table.xcolumns && table.xcolumns[key];
						setOwn(
							converted,
							key,
							alasql.utils.typeConverter(r[key], colDef ? colDef.dbtypeid : null)
						);
					}
					if (fills) {
						if (filled !== table) fillrow = rowFiller((filled = table));
						converted = fillrow(converted, db, undefined, alasql);
					}
					table.data.push(converted);
				});
				query.intoKeepsText = true;
			}
		} else if (into instanceof yy.VarValue) {
			// SELECT * INTO @var FROM ?
			const variable = into.variable;
			query.intofn = function (result, params, cb) {
				alasql.vars[variable] = result.rows;
				return countedToGlobal(result.rows.length, cb);
			};
		} else if (into instanceof yy.FuncValue) {
			// An INTO function, with no, one or two arguments
			const funcid = into.funcid.toUpperCase();
			// The call is code, as its arguments are. Its text is the one of 4.x, with the rows
			// read from the run (this.data): JavaScriptCore quotes the text in the error for an
			// INTO function that does not exist
			var qs = 'return alasql.into[' + JSON.stringify(funcid) + '](';
			if (into.args && into.args.length > 0) {
				qs += into.args[0].toJS() + ',';
				qs += into.args.length > 1 ? into.args[1].toJS() + ',' : 'undefined,';
			} else {
				qs += 'undefined, undefined,';
			}
			const callfn = new Function(
				'columns,cb,params,alasql',
				'var y;' + qs + 'this.data,columns,cb)'
			);
			const call = function (result, params, cb) {
				return callfn.call(this, result.columns, cb, params, alasql);
			};
			// OBJECT gives its rows
			query.intofn = funcid === 'OBJECT' ? call : listAsLength(call);
		} else if (into instanceof yy.ParamValue) {
			// alasql('SELECT * INTO ? FROM ?', [outdata, srcdata]) adds the rows to the list,
			// and SELECT * INTO $name FROM ? puts the list of rows under the name
			const param = into.param;
			if (typeof param === 'string') {
				query.intofn = function (result, params, cb) {
					if (!params[param]) params[param] = [];
					params[param] = result.rows;
					return countedToGlobal(result.rows.length, cb);
				};
			} else {
				const addRows = eachRow(function (r, params) {
					params[param].push(r);
				});
				query.intofn = function (result, params, cb) {
					const list = params[param];
					// With no rows there is nothing to add, so the parameter is not used
					if (result.rows.length > 0 && typeof list?.push !== 'function') {
						const err = new Error('SELECT INTO requires an array for parameter ' + param);
						if (cb) return cb(null, err);
						throw err;
					}
					return addRows(result, params, cb);
				};
				query.intoKeepsText = true;
			}
		}
	}

	/*
		4.x: INTO @variable and INTO $name write the number of rows, and then what the callback
		gives, to the global variable res (#3278). The rule is code, as it is the write to a
		name that is not declared that reaches the global scope.
	*/
	let countedToGlobalfn;
	function countedToGlobal(count, cb) {
		// Made when it is first needed, so that AlaSQL loads where code from text is not allowed
		if (!countedToGlobalfn) {
			countedToGlobalfn = new Function('count,cb', 'res=count;if(cb) res = cb(res);return res;');
		}
		return countedToGlobalfn(count, cb);
	}

	// A target that takes the rows one at a time. It gives the number of rows, also when the
	// callback gives something else
	function eachRow(put) {
		return function (result, params, cb) {
			var rows = result.rows;
			var count = rows.length;
			for (var i = 0; i < count; i++) put(rows[i], params);
			if (cb) cb(rows.length);
			return rows.length;
		};
	}

	/*
		4.x: when an INTO function or the table of an external database gives a list, a
		statement with a FROM returns the length of the list, and a statement without one
		returns the list. The callback gets the list in both (#3279).
	*/
	function listAsLength(target) {
		return function (result, params, cb) {
			var res = target.call(this, result, params, cb);
			return Array.isArray(res) && this.sources.length > 0 ? res.length : res;
		};
	}

	/*
		The modifiers

		A modifier reads the finished result, {columns, rows, distinct, none}, and gives what the
		statement returns in its place: SELECT VALUE, SELECT COLUMN and so on, or the modifier
		of alasql.options.modifier. none is NULL: what it gives without a row, or for a key that a row
		does not have.
	*/
	// The first column of the result
	const firstKey = (res, columns) =>
		columns && columns.length > 0 ? columns[0].columnid : Object.keys(res[0])[0];

	const valueOr = (none, value) => (value === undefined ? none : value);

	// The names inside are those of 4.x, as JavaScriptCore quotes the code in the error for a
	// result that is no list of rows
	const modifiers = new Map([
		[
			'VALUE',
			({rows: res, columns, none}) => {
				if (res.length === 0) return none;
				const keyValue = firstKey(res, columns);
				return valueOr(none, res[0][keyValue]);
			},
		],
		[
			'ROW',
			({rows: res, none}) =>
				res.length === 0 ? none : Object.values(res[0]).map(value => valueOr(none, value)),
		],
		[
			'COLUMN',
			({rows: res, columns, distinct, none}) => {
				if (res.length === 0) return [];
				const key = firstKey(res, columns);
				const ar = [];
				for (var i = 0, ilen = res.length; i < ilen; i++) {
					ar.push(valueOr(none, res[i][key]));
				}
				return distinct ? alasql.utils.distinctArray(ar, none === null) : ar;
			},
		],
		[
			'MATRIX',
			({rows: res, columns, none}) => {
				if (res.length === 0) return none;
				return res.map(row => columns.map(col => valueOr(none, row[col.columnid])));
			},
		],
		[
			'INDEX',
			({rows: res, columns, none}) => {
				if (res.length === 0) return none;
				const keyIndex = firstKey(res, columns);
				const valIndex =
					columns && columns.length > 1 ? columns[1].columnid : Object.keys(res[0])[1];
				return res.reduce(
					(acc, row) => ({...acc, [row[keyIndex]]: valueOr(none, row[valIndex])}),
					{}
				);
			},
		],
		['RECORDSET', ({rows: res, columns}) => new alasql.Recordset({columns: columns, data: res})],
		[
			'TEXTSTRING',
			({rows: res, columns, none}) => {
				if (res.length === 0) return none;
				const keyTextString = firstKey(res, columns);
				return res.map(row => row[keyTextString]).join('\n');
			},
		],
		// The rows with their columns, for the statements that need both in one call
		[
			'ALASQL_DETAILS',
			({rows: res, columns}) => ({data: res, columns: columns, length: res.length}),
		],
	]);

	function modify(query, res) {
		// A result that is no list of rows is returned as it is
		if (
			typeof res === 'undefined' ||
			(res === null && query.none === null) ||
			typeof res === 'number' ||
			typeof res === 'string' ||
			typeof res === 'boolean'
		) {
			return res;
		}

		var result = {
			columns: resultColumns(query, res),
			rows: res,
			distinct: query.distinct,
			none: query.none,
		};
		var modifier = modifiers.get(query.modifier || alasql.options.modifier);
		return modifier ? modifier(result) : res;
	}

	// The columns of the result of one run: the compiled columns when the compiler knows them,
	// otherwise read from the first rows, otherwise the columns of the sources.
	function resultColumns(run, rows) {
		const compiled = run.columns;
		if (run.dirtyColumns && rows.length > 0) return mergeColumns(compiled, namesInRows(rows));
		if (compiled && compiled.length > 0) return compiled;
		if (rows.length > 0) return namesInRows(rows);
		return columnsOfSources(run.sources);
	}

	// The keys of the first columnlookup rows. The rows are read from the last to the first,
	// and that decides the order of the names.
	function namesInRows(rows) {
		const names = {};
		for (let i = Math.min(rows.length, alasql.options.columnlookup || 10) - 1; i >= 0; i--) {
			for (const key in rows[i]) names[key] = true;
		}
		return Object.keys(names).map(columnid => ({columnid}));
	}

	function mergeColumns(compiled, found) {
		const known = new Set(compiled.map(column => String(column.columnid)));
		return compiled.concat(found.filter(column => !known.has(column.columnid)));
	}

	function columnsOfSources(sources) {
		return (sources || []).flatMap(source =>
			source && Array.isArray(source.columns) ? source.columns : []
		);
	}

	internal.modify = modify;
	internal.resultColumns = resultColumns;
}
