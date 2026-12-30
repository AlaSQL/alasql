import {cloneDeep, escapeq, n2u, setOwnJS} from '../utils/helpers.js';

export default function install(alasql, internal) {
	// For a column of the select list whose code is not written from the binding: what bind.column
	// says it refers to, beside the lookup that writes the code. written is the "'name':code"
	// that the lookup wrote for the row p, when it wrote one. This is only worked out when a test
	// sets Column.onBind, which gets both to compare (test/bind/), and what the 4.x rule of the
	// select list makes of the binding (bind.read). An error of bind.column goes to onBind as {error}.
	function bindBeside(col, written) {
		var onBind = alasql.yy.Column.onBind;
		if (!onBind || written === undefined) return;
		var scope = internal.bind.current();
		if (!scope) return;
		var b = internal.bind.beside(col, scope, 'select');
		var js = written.slice(escapeq(col.as || col.columnid).length + 3);
		onBind(col, b.ref, js, undefined, 'p', undefined, undefined, scope, b.read);
	}

	var yy = alasql.yy;

	// The read of a column that stands alone in a select list, written from the binding (#2723):
	// bind.column says what the name refers to, bind.read applies the 4.x rule of the place, and
	// bind.write writes the read. lookup is a function that writes today's code. It stays for
	// what the binding does not write, and for the case that the binding throws: it must not be
	// able to break a query.
	function columnJS(col, place, context, lookup, tableid, defcols) {
		var scope = internal.bind.current();
		var ref, read, written;
		if (scope) {
			try {
				ref = internal.bind.column(col, scope);
				read = internal.bind.read(ref, scope, place, col);
				written = internal.bind.write(read, scope, context, col);
			} catch (err) {
				ref = read = {error: err};
				written = undefined;
			}
		}
		// test mode: the lookup runs beside it, and the check compares the two (test/bind/)
		var onBind = yy.Column.onBind;
		if (onBind && scope) {
			onBind(col, ref, lookup(), undefined, context, tableid, defcols, scope, read, written);
		}
		return written !== undefined ? written : lookup();
	}

	// In the select list of a grouped query. The 4.x rule of this place: a name two tables define
	// is read from the first table of FROM (#2928), and the lookup is told to do the same.
	function groupColumnJS(col, query) {
		var context = 'g.row';
		var tableid = query.defaultTableid;
		return columnJS(
			col,
			'group',
			context,
			function () {
				return col.lookupJS(context, tableid, query.columnScope, true);
			},
			tableid,
			query.columnScope
		);
	}

	internal.groupRowJS = groupColumnJS;

	/*
		A row is an object, so of the output columns that share a name only the last value stays.
		MATRIX gives rows without names, and needs the value of each column (#2765). There every
		column but the last of a name gets a key of its own in the row. The last one keeps the
		name, so ORDER BY and HAVING read by it what they read in a row of objects. The keys have
		a character that no name has, and MATRIX does not show them.

		ownNames does it for the columns written in the select list, before the query is compiled,
		and ownStarKeys for those that a * stands for.
	*/
	internal.ownNames = function (columns) {
		const names = columns.map(col =>
			col instanceof yy.Column && col.columnid === '*'
				? undefined
				: col.as || col.columnid || col.toString()
		);
		return columns.map((col, i) => {
			if (names[i] === undefined || names.indexOf(names[i]) === names.lastIndexOf(names[i])) {
				return col;
			}
			// A copy, as the parsed statement is not changed. The last one gets its name as an
			// alias, as a grouped query writes a column without one under a name of its own (c:1)
			const as = names.lastIndexOf(names[i]) === i ? names[i] : names[i] + '\0' + i;
			return Object.assign(Object.create(Object.getPrototypeOf(col)), col, {as});
		});
	};

	// values has an item for each of query.columns: the code of the value for a column of a *,
	// and the place in ss for a column of the select list
	function ownStarKeys(query, ss, values) {
		const names = query.columns.map(column => column.columnid);
		query.columns = query.columns.map((column, i) => {
			const name = names[i];
			const {value, at} = values[i] || {};
			if (names.indexOf(name) === names.lastIndexOf(name)) return column;
			const columnid = name + '\0*' + i;
			const key = "'" + escapeq(columnid) + "':";
			if (value !== undefined) {
				ss.push(key + value);
			} else if (at !== undefined && names.lastIndexOf(name) !== i) {
				ss[at] = key + ss[at].slice(escapeq(name).length + 3);
			} else {
				return column;
			}
			return {...column, columnid};
		});
	}

	/*
//
// Select compiler part for Alasql.js
// Date: 03.11.2014
// (c) 2014, Andrey Gershun
//
*/

	// yy.Select.prototype.compileSources = function(query) {
	// 	return sources;
	// };

	// Regular expression to match aggregate functions that require expression compilation
	var re_aggrWithExpression = /^(SUM|MAX|MIN|FIRST|LAST|AVG|ARRAY|REDUCE|TOTAL)$/;

	function compileSelectStar(query, aliases, joinstar, joins) {
		var sp = '',
			ss = [],
			columnIds = {},
			values = [];

		aliases.forEach(function (alias) {
			// console.log(query.aliases[alias]);
			//	console.log(query,alias);
			// console.log(query.aliases[alias].tableid);
			//	console.log(42,631,alias);
			//	console.log(query.aliases);
			//	if(!alias) {
			//		sp += 'for(var k1 in p) var w=p[k1];for(var k2 in w){r[k2]=w[k2]};';
			//	} else 	{

			// TODO move this out of this function
			query.ixsources = {};
			query.sources.forEach(function (source) {
				query.ixsources[source.alias] = source;
			});

			// Fixed
			var columns;
			if (query.ixsources[alias]) {
				var columns = query.ixsources[alias].columns;
			}

			//		if(columns.length == 0 && query.aliases[alias].tableid) {
			//			var columns = alasql.databases[query.aliases[alias].databaseid].tables[query.aliases[alias].tableid].columns;
			//		};

			// Check if this is a Table or other
			if (joinstar && alasql.options.joinstar == 'json') {
				sp += "r['" + alias + "']={};";
			}

			if (columns && columns.length > 0) {
				columns.forEach(function (tcol) {
					const escapedColumnId = escapeq(tcol.columnid);
					if (joinstar && alasql.options.joinstar == 'underscore') {
						ss.push(
							"'" +
								alias +
								'_' +
								escapedColumnId +
								"':p['" +
								alias +
								"']['" +
								escapedColumnId +
								"']"
						);
					} else if (joinstar && alasql.options.joinstar == 'json') {
						//				ss.push('\''+alias+'_'+tcol.columnid+'\':p[\''+alias+'\'][\''+tcol.columnid+'\']');
						sp +=
							"r['" +
							alias +
							"']['" +
							escapedColumnId +
							"']=p['" +
							alias +
							"']['" +
							escapedColumnId +
							"'];";
					} else {
						var value = "p['" + alias + "']['" + escapedColumnId + "']";
						if (!columnIds[tcol.columnid]) {
							var key = "'" + escapedColumnId + "':";
							ss.push(key + value);
							columnIds[tcol.columnid] = {
								id: ss.length - 1,
								value: value,
								key: key,
							};
						} else {
							var newValue =
								value + ' !== undefined ? ' + value + ' : ' + columnIds[tcol.columnid].value;
							ss[columnIds[tcol.columnid].id] = columnIds[tcol.columnid].key + newValue;
							columnIds[tcol.columnid].value = newValue;
						}
						values[query.columns.length] = {columnid: tcol.columnid, value: value};
					}

					query.selectColumns[escapedColumnId] = true;

					//			console.log('ok',tcol);

					var coldef = {
						columnid: tcol.columnid,
						dbtypeid: tcol.dbtypeid,
						dbsize: tcol.dbsize,
						dbprecision: tcol.dbprecision,
						dbenum: tcol.dbenum,
					};
					query.columns.push(coldef);
					query.xcolumns[coldef.columnid] = coldef;
				});
				//console.log(999,columns);
			} else {
				//					console.log(60,alias,columns);

				// If columns are not known (e.g., with inline data using ? placeholders),
				// copy all properties dynamically respecting the joinstar option:
				// - 'json': Nested objects by alias (e.g., {a: {col: val}, b: {col: val}})
				// - 'underscore': Prefix columns with alias (e.g., {a_col: val, b_col: val})
				// - 'overwrite': Later columns overwrite earlier ones (default)
				if (joinstar && alasql.options.joinstar == 'json') {
					// For json mode, create nested object with alias as key
					sp += "r['" + escapeq(alias) + "']=p['" + escapeq(alias) + "'];";
				} else if (joinstar && alasql.options.joinstar == 'underscore') {
					// For underscore mode, prefix each key with alias_
					sp +=
						'var w=p["' +
						escapeq(alias) +
						'"];for(var k in w){r["' +
						escapeq(alias) +
						'_"+k]=w[k]};';
				} else {
					// Default overwrite mode
					sp +=
						'var w=p["' +
						escapeq(alias) +
						'"];for(var k in w){' +
						setOwnJS('r', 'k', 'w[k]') +
						'};';
				}
				//console.log(777, sp);
				query.dirtyColumns = true;
			}
			//	}
			//console.log(87,{s:ss.join(','),sp:sp});
		});

		// USING and NATURAL make one column of two, which has the value that the row has
		const shared = new Set(
			(joins || []).flatMap(jn => (jn.using || []).map(column => column.columnid))
		);
		values.forEach(item => {
			if (shared.has(item.columnid)) item.value = columnIds[item.columnid].value;
		});

		return {s: ss.join(','), sp: sp, values: values};
	}

	// Helper function to check if an expression is an arrow operation and extract its path
	// Returns null if not an arrow op, or an array of path parts if it is
	function getArrowPath(expr) {
		if (!expr || expr.op !== '->') {
			return null;
		}
		var path = [];
		var current = expr;
		while (current && current.op === '->') {
			// The right side is the property name
			if (typeof current.right === 'string') {
				path.unshift(current.right);
			} else if (typeof current.right === 'number') {
				path.unshift(current.right);
			} else {
				// Complex expression on right side, can't extract path
				return null;
			}
			current = current.left;
		}
		// The leftmost should be a column
		if (current && current.columnid) {
			path.unshift(current.columnid);
			return path;
		}
		return null;
	}

	yy.Select.prototype.compileSelect1 = function (query, params) {
		var self = this;
		query.columns = [];
		query.xcolumns = {};
		query.selectColumns = {};
		query.dirtyColumns = false;
		var s = 'var r={';
		var sp = '';
		var ss = [];
		// for ownStarKeys: where the value of each of query.columns is written
		var values = [];

		//console.log(42,87,this.columns);

		this.columns.forEach(function (col) {
			var at = ss.length;
			var isStar = col instanceof yy.Column && col.columnid === '*';
			if (col instanceof yy.Column) {
				if (col.columnid === '*') {
					if (col.func) {
						sp +=
							"r=params['" +
							escapeq(col.param) +
							"'](p['" +
							query.sources[0].alias +
							"'],p,params,alasql);";
					} else if (col.tableid) {
						//Copy all, of every source the query calls by that name
						var ret = compileSelectStar(
							query,
							internal.bind.starSources(col, query),
							false,
							self.joins
						);
						Object.assign(values, ret.values);
						if (ret.s) {
							ss = ss.concat(ret.s);
						}
						sp += ret.sp;
					} else {
						var aliases = internal.bind.starSources(col, query);
						var ret = compileSelectStar(query, aliases, true, self.joins); //query.aliases[alias].tableid);
						Object.assign(values, ret.values);
						if (ret.s) {
							ss = ss.concat(ret.s);
						}
						sp += ret.sp;

						// TODO Remove these lines
						// In case of no information
						// sp += 'for(var k1 in p){var w=p[k1];'+
						// 			'for(k2 in w) {r[k2]=w[k2]}}'
					}
				} else {
					// If field, otherwise - expression
					var written = ss.length;
					var fromBinding = false;
					var tbid = col.tableid;
					//				console.log(query.sources);
					var dbid = col.databaseid || query.sources[0].databaseid || query.database.databaseid;
					// the source whose column definitions have the name, for the type of the result
					// column and for the error of a column that the table does not have
					var ownerTbid = col.tableid
						? undefined
						: internal.bind.owner(query.columnScope, col.columnid);
					if (!tbid) tbid = ownerTbid;
					if (!tbid) tbid = query.defaultTableid;
					// source.column of a table that shares its name with a table of another database:
					// its row has a key of its own, which says the type and a missing column. When no
					// table of that name defines the column, the first says it is missing (#2604)
					var ref =
						col.tableid && internal.bind.named(col.tableid, col.columnid, query.columnScope);
					if (
						ref &&
						ref.scope === 0 &&
						(ref.sources.length === 1 || ref.any) &&
						ref.sources[0] !== tbid
					) {
						tbid = ref.sources[0];
						dbid = query.aliases[tbid].databaseid;
					}
					if (col.columnid !== '_') {
						if (false) {
							ss.push(
								"'" +
									escapeq(col.as || col.columnid) +
									"':p['" +
									query.defaultTableid +
									"']['" +
									col.tableid +
									"']['" +
									col.columnid +
									"']"
							);
						} else {
							// workaround for multisheet xlsx export with custom COLUMNS
							var isMultisheetParam =
								params &&
								params.length > 1 &&
								Array.isArray(params[0]) &&
								params[0].length >= 1 &&
								params[0][0].hasOwnProperty('sheetid');
							if (isMultisheetParam) {
								sp =
									'var r={};var w=p["' +
									escapeq(tbid) +
									'"];' +
									'var cols=[' +
									self.columns
										.map(function (col) {
											return "'" + col.columnid + "'";
										})
										.join(',') +
									'];var colas=[' +
									self.columns
										.map(function (col) {
											return "'" + escapeq(col.as || col.columnid) + "'";
										})
										.join(',') +
									'];' +
									"for (var i=0;i<Object.keys(p['" +
									tbid +
									"']).length;i++)" +
									' for(var k=0;k<cols.length;k++){if (!r.hasOwnProperty(i)) r[i]={}; r[i][colas[k]]=w[i][cols[k]];}';
							} else {
								// For JOINs with inline data where column table is unknown, search all tables
								var needsRuntimeResolution =
									!col.tableid && query.sources.length > 1 && (!ownerTbid || ownerTbid === '-');

								// Today's code for the read: asked from the sources per row (#2680), or
								// the column of one source
								var lookup;
								if (needsRuntimeResolution) {
									// Every source is asked, APPLY too (#3115), in the order of FROM and JOIN
									lookup = function () {
										return internal.bind.anyJS(
											query.columnScope,
											internal.bind.aliases(query.columnScope),
											'p',
											col.columnid
										);
									};
								} else {
									var lookupTbid = tbid;
									lookup = function () {
										// source.column goes to the lookup of Column, which knows the sources
										// that the query calls by one name (#2604)
										return col.tableid
											? col.lookupJS('p', lookupTbid, query.columnScope)
											: "p['" + lookupTbid + "']['" + col.columnid + "']";
									};
								}
								// The code is written from the binding, with the 4.x rule of this place:
								// a name two tables define is read from the first source that has it
								// (#2928). What it writes is the same code, so nothing changes at run time.
								ss.push(
									"'" +
										escapeq(col.as || col.columnid) +
										"':" +
										columnJS(col, 'select', 'p', lookup)
								);
								fromBinding = true;
								if (needsRuntimeResolution) {
									// Only check it against the default table if no other source can have it.
									// This reads query.sources and not the scope: the scope does not know the
									// columns of a subquery or an APPLY source, and a name that none of them has
									// stays the error "Column does not exist" (test2680 C).
									var inOtherSource = query.sources.some(
										src =>
											src.alias !== tbid &&
											(!src.columns?.length || src.columns.some(c => c.columnid === col.columnid))
									);
									if (inOtherSource) tbid = undefined;
								}
							}
						}
					} else {
						// source._ goes to the lookup of Column, which knows the sources that the
						// query calls by one name (#2604)
						ss.push(
							"'" +
								escapeq(col.as || col.columnid) +
								"':" +
								(col.tableid ? col.lookupJS('p', tbid, query.columnScope) : "p['" + tbid + "']")
						);
					}
					// Where the code above is not written from the binding (`_`, the multisheet
					// workaround), the binding is still compared with it in the test mode
					if (!fromBinding) bindBeside(col, ss.length > written ? ss[ss.length - 1] : undefined);
					query.selectColumns[escapeq(col.as || col.columnid)] = true;

					if (query.aliases[tbid] && query.aliases[tbid].type === 'table') {
						if (!alasql.databases[dbid].tables[query.aliases[tbid].tableid]) {
							//						console.log(query.database,tbid,query.aliases[tbid].tableid);
							throw new Error("Table '" + tbid + "' does not exist in database");
						}
						var columns = alasql.databases[dbid].tables[query.aliases[tbid].tableid].columns;
						var xcolumns = alasql.databases[dbid].tables[query.aliases[tbid].tableid].xcolumns;
						//console.log(xcolumns, col,123);
						//					console.log(0);
						if (xcolumns && columns.length > 0) {
							//						console.log(1);
							var tcol = xcolumns[col.columnid];

							if (undefined === tcol) {
								throw new Error('Column does not exist: ' + col.columnid);
							}

							var coldef = {
								columnid: col.as || col.columnid,
								dbtypeid: tcol.dbtypeid,
								dbsize: tcol.dbsize,
								dbpecision: tcol.dbprecision,
								dbenum: tcol.dbenum,
							};
							//						console.log(2);
							query.columns.push(coldef);
							query.xcolumns[coldef.columnid] = coldef;
						} else {
							var coldef = {
								columnid: col.as || col.columnid,
								//							dbtypeid:tcol.dbtypeid,
								//							dbsize:tcol.dbsize,
								//							dbpecision:tcol.dbprecision,
								//							dbenum: tcol.dbenum,
							};
							//						console.log(2);
							query.columns.push(coldef);
							query.xcolumns[coldef.columnid] = coldef;

							query.dirtyColumns = true;
						}
					} else {
						var coldef = {
							columnid: col.as || col.columnid,
							//							dbtypeid:tcol.dbtypeid,
							//							dbsize:tcol.dbsize,
							//							dbpecision:tcol.dbprecision,
							//							dbenum: tcol.dbenum,
						};
						//						console.log(2);
						query.columns.push(coldef);
						query.xcolumns[coldef.columnid] = coldef;
						// This is a subquery?
						// throw new Error('There is now such table \''+col.tableid+'\'');
					}
				}
			} else if (col instanceof yy.AggrValue) {
				// Set alias if not provided
				if (!col.as) col.as = escapeq(col.toString());

				// Check if this aggregate has an OVER clause (window function)
				if (col.over) {
					// Track window aggregate for post-processing
					query.windowaggrs.push({
						as: col.as,
						aggregatorid: col.aggregatorid,
						expression: col.expression,
						partitionColumns: col.over.partition
							? col.over.partition.map(function (p) {
									return p.columnid || p.toString();
								})
							: [],
					});
				} else {
					// Regular aggregate - trigger GROUP BY
					if (!self.group) self.group = [''];

					if (re_aggrWithExpression.test(col.aggregatorid)) {
						ss.push(
							"'" +
								escapeq(col.as) +
								"':" +
								n2u(col.expression.toJS('p', query.defaultTableid, query.columnScope))
						);
					} else if (col.aggregatorid === 'COUNT') {
						ss.push("'" + escapeq(col.as) + "':1");
					}
				}

				// Add column definition for both window and regular aggregates
				var coldef = {
					columnid: col.as || col.columnid || col.toString(),
				};
				query.columns.push(coldef);
				query.xcolumns[coldef.columnid] = coldef;
			} else {
				//			console.log(203,col.as,col.columnid,col.toString());
				// Check if this is an arrow expression and we're outputting to OBJECT
				var arrowPath = query.intoObject && !col.as ? getArrowPath(col) : null;
				if (arrowPath && arrowPath.length > 1) {
					// For arrow expressions in INTO OBJECT(), generate nested object assignment
					// This will be added to sp (post-processing) instead of ss (inline object)
					var valueJs = n2u(col.toJS('p', query.defaultTableid, query.columnScope));
					// Generate code to create nested structure
					// e.g., for path ['details', 'stock']: r['details'] = r['details'] || {}; r['details']['stock'] = value;
					for (var i = 0; i < arrowPath.length - 1; i++) {
						var pathSoFar = arrowPath.slice(0, i + 1);
						var accessor = pathSoFar
							.map(function (p) {
								return "['" + escapeq(p) + "']";
							})
							.join('');
						sp += 'r' + accessor + ' = r' + accessor + ' || {};';
					}
					var fullAccessor = arrowPath
						.map(function (p) {
							return "['" + escapeq(p) + "']";
						})
						.join('');
					sp += 'r' + fullAccessor + ' = ' + valueJs + ';';

					// Use the first part of the path as the column name for metadata
					var colName = arrowPath[0];
					query.selectColumns[escapeq(colName)] = true;
					var coldef = {
						columnid: colName,
					};
					// Only add if not already added
					if (!query.xcolumns[coldef.columnid]) {
						query.columns.push(coldef);
						query.xcolumns[coldef.columnid] = coldef;
					}
				} else {
					ss.push(
						"'" +
							escapeq(col.as || col.columnid || col.toString()) +
							"':" +
							n2u(col.toJS('p', query.defaultTableid, query.columnScope))
					);
					//			ss.push('\''+escapeq(col.toString())+'\':'+col.toJS("p",query.defaultTableid));
					//if(col instanceof yy.Expression) {
					query.selectColumns[escapeq(col.as || col.columnid || col.toString())] = true;

					var coldef = {
						columnid: col.as || col.columnid || col.toString(),
						//							dbtypeid:tcol.dbtypeid,
						//							dbsize:tcol.dbsize,
						//							dbpecision:tcol.dbprecision,
						//							dbenum: tcol.dbenum,
					};
					//						console.log(2);
					query.columns.push(coldef);
					query.xcolumns[coldef.columnid] = coldef;
				}
			}
			if (!isStar && ss.length > at) values[query.columns.length - 1] = {at: at};
		});
		// The columns of a source without definitions are only known from its rows
		if (query.ownKeys && query.groupStar && !query.dirtyColumns) ownStarKeys(query, ss, values);
		s += ss.join(',') + '};' + sp;
		return s;
		//console.log(42,753,query.xcolumns, query.selectColumns);
	};

	yy.Select.prototype.compileSelect2 = function (query, params) {
		var s = query.selectfns;
		// Like ORDER BY, a name or number refers to an output column, anything else to the source row
		if (this.distinctOn) {
			var exprs = this.distinctOn.map(function (e) {
				if (e instanceof yy.Column && query.xcolumns[e.columnid]) {
					return "r['" + escapeq(e.columnid) + "']";
				}
				if (e instanceof yy.NumValue) return 'r[Object.keys(r)[' + (e.value - 1) + ']]';
				return e.toJS('p', query.defaultTableid, query.columnScope);
			});
			// The key of a row is kept beside the rows, as the sort keys are (#3162)
			query.distinctonfn = new Function(
				'p,r,params,alasql',
				'var y;return JSON.stringify([' + exprs.join(',') + '])'
			);
		}
		return new Function('p,params,alasql', 'var y;' + s + 'return r');
	};

	yy.Select.prototype.compileSelectGroup0 = function (query) {
		var self = this;

		// Optimization: Build lookup structures upfront to avoid O(n*m) complexity in the main loop
		// Only build these if GROUP BY exists, as they're only used for alias resolution
		var groupByAliasMap = null;
		var selectColumnNames = null;

		if (self.group) {
			// Build map of GROUP BY columns that reference aliases (for O(1) lookup)
			groupByAliasMap = {};
			self.group.forEach(function (gp, idx) {
				if (gp instanceof yy.Column && gp.columnid && !gp.tableid) {
					groupByAliasMap[gp.columnid] = idx;
				}
			});

			// Build set of actual column names in SELECT to distinguish pure aliases from column renames
			// This prevents incorrect replacement of "GROUP BY b" when "SELECT a AS b, b AS c" exists
			selectColumnNames = {};
			self.columns.forEach(function (col) {
				if (col instanceof yy.Column && col.columnid) {
					selectColumnNames[col.columnid] = true;
				}
			});
		}

		self.columns.forEach(function (col, idx) {
			if (!(col instanceof yy.Column && col.columnid === '*')) {
				var colas;
				//  = col.as;
				if (col instanceof yy.Column) {
					colas = escapeq(col.columnid);
				} else {
					colas = escapeq(col.toString(true));
					//				console.log(273,colas);
				}
				for (var i = 0; i < idx; i++) {
					if (colas === self.columns[i].nick) {
						colas = self.columns[i].nick + ':' + idx;
						break;
					}
				}
				// }
				col.nick = colas;

				if (self.group) {
					// Match GROUP BY columns to SELECT columns by columnid and tableid (for real columns)
					var groupIdx = self.group.findIndex(function (gp) {
						return gp.columnid === col.columnid && gp.tableid === col.tableid;
					});
					if (groupIdx > -1) {
						self.group[groupIdx].nick = colas;
					}

					// Also match GROUP BY columns that reference SELECT column aliases
					// This handles cases like: SELECT CASE ... END AS age_group ... GROUP BY age_group
					// Only apply if:
					// 1. The SELECT column has an alias
					// 2. That alias matches a GROUP BY column name
					// 3. The alias is NOT an actual column name (pure alias, not renaming)
					if (
						col.as &&
						groupByAliasMap &&
						groupByAliasMap.hasOwnProperty(col.as) &&
						!selectColumnNames[col.as]
					) {
						var aliasGroupIdx = groupByAliasMap[col.as];
						// Replace the GROUP BY column reference with a deep copy of the SELECT expression
						// We use deep cloning to ensure nested objects (like CASE whens/elses) are copied
						var groupExpr = cloneDeep(col);
						// Clear SELECT-specific properties that shouldn't be in GROUP BY
						delete groupExpr.as;
						groupExpr.nick = colas;
						self.group[aliasGroupIdx] = groupExpr;
					}
				}

				if (
					col.funcid &&
					(col.funcid.toUpperCase() === 'ROWNUM' || col.funcid.toUpperCase() === 'ROW_NUMBER')
				) {
					// Check if this has OVER clause with PARTITION BY
					if (col.over && col.over.partition) {
						// Window function with partition - track for post-processing
						query.grouprownums.push({
							as: col.as,
							partitionColumns: col.over.partition.map(function (p) {
								return p.columnid || p.toString();
							}),
						});
					} else {
						// Regular ROW_NUMBER without partition
						query.rownums.push(col.as);
					}
				}
				if (col.funcid && col.funcid.toUpperCase() === 'GROUP_ROW_NUMBER') {
					query.grouprownums.push({as: col.as, columnIndex: 0}); // Track which column to use for grouping
				}
				//				console.log("colas:",colas);
				// }
			} else {
				query.groupStar = col.tableid || 'default';
			}
		});

		this.columns.forEach(function (col) {
			if (col.findAggregator) {
				col.findAggregator(query);
			}
		});

		if (this.having) {
			if (this.having.findAggregator) {
				this.having.findAggregator(query);
			}
		}
	};

	// The code that makes the output row of a group
	yy.Select.prototype.compileSelectGroup1 = function (query) {
		var self = this;
		var group = internal.group;
		var plan = (query.group = group.plan(self, query));
		var isStar = function (col) {
			return col instanceof yy.Column && col.columnid === '*';
		};
		var s = 'var r = {};';
		// the names an output row can have, beside those of a *
		plan.outputs = Object.create(null);

		self.columns.forEach(function (col) {
			if (isStar(col)) {
				s += group.rules4x.starJS(plan);
				return;
			}
			var colas = col.as;
			if (colas === undefined) {
				if (col instanceof yy.Column) {
					colas = escapeq(col.columnid);
				} else {
					colas = col.nick;
				}
			}
			query.groupColumns[colas] = col.nick;

			// an alias is escaped here, a nick and the name of a column already are
			s += "r['" + (col.as !== undefined ? escapeq(colas) : colas) + "']=";
			plan.outputs[col.as !== undefined ? colas : group.unescapeq(colas)] = true;
			if (col instanceof yy.Column) {
				s += n2u(groupColumnJS(col, query)) + ';';
			} else {
				s += n2u(group.rewrite(col, query, 'select').toJS('g', '')) + ';';
			}

			for (var i = 0; i < query.removeKeys.length; i++) {
				// THis part should be intellectual
				if (query.removeKeys[i] === colas) {
					query.removeKeys.splice(i, 1);
					break;
				}
			}
		});

		// 4.x: an item that is a GROUP BY item is written once more, from its key. The first
		// write stays, as a function in the item can have an effect (rules4x.selectKey)
		self.columns.forEach(function (col) {
			if (isStar(col)) return;
			var name = group.rules4x.selectKey(col, self, plan);
			if (name === undefined) return;
			s += "r['" + (col.as ? escapeq(col.as) : col.nick) + "']=" + group.nameJS(plan, name) + ';';
			plan.outputs[col.as ? col.as : group.unescapeq(col.nick)] = true;
		});
		return s;
	};

	yy.Select.prototype.compileSelectGroup2 = function (query) {
		var plan = query.group;
		plan.hide = internal.group.rules4x.hidesAliased(plan, query.groupColumns, plan.outputs);
		var s = plan.prelude + query.selectgfns;
		return new Function('g,params,alasql', 'var y;' + s + 'return r');
	};

	// SELECY * REMOVE [COLUMNS] col-list, LIKE ''
	yy.Select.prototype.compileRemoveColumns = function (query) {
		if (typeof this.removecolumns !== 'undefined') {
			var removeKeys = this.removecolumns
				.filter(function (column) {
					return typeof column.like === 'undefined';
				})
				.map(function (column) {
					return column.columnid;
				});
			query.removeKeys = query.removeKeys.concat(removeKeys);

			query.removeLikeKeys = this.removecolumns
				.filter(function (column) {
					return typeof column.like !== 'undefined';
				})
				.map(function (column) {
					return column.like.value;
				});

			// The columns of the result no longer include the removed ones, so a query
			// around this one expands * from the columns that are left.
			query.columns = query.columns.filter(function (column) {
				return (
					!removeKeys.some(function (key) {
						return column.columnid == key;
					}) &&
					!query.removeLikeKeys.some(function (key) {
						return alasql.utils.like(key, column.columnid);
					})
				);
			});
		}
	};
}
