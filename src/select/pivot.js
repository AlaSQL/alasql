import {isNull, NULL_KEY} from '../engine/nullvalue.js';
import {cloneDeep, setOwn} from '../utils/helpers.js';

export default function install(alasql, internal) {
	var yy = alasql.yy;
	// Pivot functions
	/**
	Compile Pivot functions
	@param {object} query Source query
	@return {function} Pivoting functions
*/
	yy.Select.prototype.compilePivot = function (query) {
		var self = this;
		// The pivoted columns depend on the rows, so a query around this one
		// expands * from the rows instead of the columns of the select list.
		query.dirtyColumns = true;
		/** @type {string} Main pivoting column */

		var columnid = self.pivot.columnid;
		var aggr = self.pivot.expr.aggregatorid;
		var inlist = self.pivot.inlist;

		// With the feature flag nullValue: NULL is a group of its own and not that of '', and a
		// cell without a row is null
		const nulls = internal.nullIsNull();

		var exprcolid = null;

		if (self.pivot.expr.expression.hasOwnProperty('columnid')) {
			exprcolid = self.pivot.expr.expression.columnid;
		} else {
			exprcolid = self.pivot.expr.expression.expression.columnid;
		}

		if (null == exprcolid) {
			throw 'columnid not found';
		}

		if (inlist) {
			inlist = inlist.map(function (l) {
				return l.expr.columnid;
			});
		}

		// Function for PIVOT post production (returned by compilePivot)
		return function () {
			var query = this; // Keep reference to the query object

			// Exit if no data to pivot
			if (!query.data || query.data.length === 0) {
				query.columns = []; // Reset columns if no data
				return;
			}

			// --- Determine grouping columns robustly ---
			var firstRowKeys = Object.keys(query.data[0]);
			var cols = firstRowKeys.filter(function (key) {
				return key !== columnid && key !== exprcolid;
			});
			// -----------------------------------------

			var newcols = []; // Stores the new column headers (e.g., 'MON', 'TUE')
			var gnewcols = {}; // Tracks unique new columns encountered
			var gr = {}; // Stores the grouped & pivoted results (key: gx, value: g)
			var ga = {}; // Stores counts for AVG calculation (key: gx, value: {day: count})
			var data = []; // The final pivoted data array

			query.data.forEach(function (d) {
				// Skip row if the pivot column value is not in the IN list (if provided)
				if (inlist && inlist.indexOf(d[columnid]) === -1) {
					return;
				}

				var gx = cols
					.map(function (colid) {
						return isNull(d[colid]) ? (nulls ? NULL_KEY : '') : d[colid];
					})
					.join('`');

				var g = gr[gx];
				if (!g) {
					g = {};
					gr[gx] = g;
					data.push(g);
					cols.forEach(function (colid) {
						g[colid] = nulls ? (d[colid] ?? null) : d[colid];
					});
				}

				if (!ga[gx]) {
					ga[gx] = {};
				}

				var pivotColValue = d[columnid];
				var aggValue = nulls ? (d[exprcolid] ?? null) : d[exprcolid];

				// Increment count only for non-null/undefined values when calculating AVG
				if (ga[gx][pivotColValue]) {
					if (!isNull(aggValue)) {
						ga[gx][pivotColValue]++;
					}
				} else {
					ga[gx][pivotColValue] = !isNull(aggValue) ? 1 : 0;
				}

				if (!gnewcols[pivotColValue]) {
					gnewcols[pivotColValue] = true;
					newcols.push(pivotColValue);
				}

				// Apply the specified aggregation
				if (aggr == 'SUM' || aggr == 'AVG' || aggr == 'TOTAL') {
					if (!isNull(aggValue)) {
						g[pivotColValue] = isNull(g[pivotColValue])
							? Number(aggValue)
							: g[pivotColValue] + Number(aggValue);
					} else if (typeof g[pivotColValue] === 'undefined') {
						g[pivotColValue] = null;
					}
				} else if (aggr == 'COUNT') {
					if (exprcolid === '*' || !isNull(aggValue)) {
						g[pivotColValue] = (g[pivotColValue] || 0) + 1;
					} else if (typeof g[pivotColValue] === 'undefined') {
						g[pivotColValue] = 0;
					}
				} else if (aggr == 'MIN') {
					if (!isNull(aggValue)) {
						if (isNull(g[pivotColValue]) || aggValue < g[pivotColValue]) {
							g[pivotColValue] = aggValue;
						}
					} else if (typeof g[pivotColValue] === 'undefined') {
						g[pivotColValue] = null;
					}
				} else if (aggr == 'MAX') {
					if (!isNull(aggValue)) {
						if (isNull(g[pivotColValue]) || aggValue > g[pivotColValue]) {
							g[pivotColValue] = aggValue;
						}
					} else if (typeof g[pivotColValue] === 'undefined') {
						g[pivotColValue] = null;
					}
				} else if (aggr == 'FIRST') {
					if (typeof g[pivotColValue] === 'undefined') {
						g[pivotColValue] = aggValue;
					}
				} else if (aggr == 'LAST') {
					g[pivotColValue] = aggValue;
				} else if (alasql.aggr[aggr]) {
					if (typeof g[pivotColValue] === 'undefined') {
						g[pivotColValue] = alasql.aggr[aggr](aggValue, undefined, 1);
					} else {
						g[pivotColValue] = alasql.aggr[aggr](aggValue, g[pivotColValue], 2);
					}
				} else {
					throw new Error('Unknown aggregator in PIVOT clause: ' + aggr);
				}
			});

			// Finalize AVG calculation
			if (aggr == 'AVG') {
				for (var gx in gr) {
					var d = gr[gx];
					for (var pivotColValue in ga[gx]) {
						if (d.hasOwnProperty(pivotColValue) && d[pivotColValue] !== null) {
							var count = ga[gx][pivotColValue];
							if (count > 0) {
								d[pivotColValue] = d[pivotColValue] / count;
							} else {
								d[pivotColValue] = null;
							}
						}
					}
				}
			}

			// --- Rebuild query.columns ---
			query.data = data;

			if (inlist) {
				newcols = inlist;
			} else {
				newcols.sort();
			}
			if (nulls) {
				for (const row of data) {
					for (const newcol of newcols) {
						if (!Object.hasOwn(row, newcol)) setOwn(row, newcol, null);
					}
				}
			}

			// Find original column definition - might be basic if SELECT * was used
			let aggColDef = query.columns.find(col => col.columnid === exprcolid);
			// If SELECT * was used, aggColDef might be missing, find it from the table definition if possible
			if (!aggColDef && query.sources && query.sources.length > 0) {
				let sourceTableId = query.sources[0].tableid;
				let sourceDbId = query.sources[0].databaseid;
				if (
					sourceTableId &&
					sourceDbId &&
					alasql.databases[sourceDbId]?.tables?.[sourceTableId]?.xcolumns
				) {
					aggColDef = alasql.databases[sourceDbId].tables[sourceTableId].xcolumns[exprcolid];
				}
			}
			// Provide a fallback if still not found
			aggColDef = aggColDef || {columnid: exprcolid, dbtypeid: 'OBJECT'};

			// Keep only the grouping columns initially
			query.columns = query.columns.filter(function (col) {
				return cols.includes(col.columnid);
			});

			// Add the new pivoted columns
			newcols.forEach(function (newColId) {
				var nc = cloneDeep(aggColDef);
				nc.columnid = newColId;

				// ---- Final Refined Type Logic ----
				const originalType = (aggColDef.dbtypeid || 'OBJECT').toUpperCase();
				const integerTypes = [
					'INT',
					'INTEGER',
					'SMALLINT',
					'BIGINT',
					'SERIAL',
					'SMALLSERIAL',
					'BIGSERIAL',
				];
				const numericTypes = [...integerTypes, 'NUMBER', 'FLOAT', 'DECIMAL', 'NUMERIC', 'MONEY'];

				if (aggr === 'COUNT') {
					nc.dbtypeid = 'INT';
				} else if (aggr === 'AVG') {
					// Keep INT type if original was INT-like, otherwise use FLOAT
					if (integerTypes.includes(originalType)) {
						nc.dbtypeid = aggColDef.dbtypeid; // Preserve original INT-like type
					} else {
						nc.dbtypeid = 'FLOAT';
					}
				} else if (aggr === 'SUM' || aggr === 'TOTAL') {
					// Preserve numeric types, default to FLOAT otherwise
					if (numericTypes.includes(originalType)) {
						nc.dbtypeid = aggColDef.dbtypeid;
					} else {
						nc.dbtypeid = 'FLOAT'; // Default for non-numeric or unknown sums
					}
				} else if (aggr === 'MIN' || aggr === 'MAX' || aggr === 'FIRST' || aggr === 'LAST') {
					// Preserve original type as comparisons work across types
					nc.dbtypeid = aggColDef.dbtypeid;
				}
				// For custom aggregators (AGGR, REDUCE), inherit type from clone, ensure fallback
				else if (!nc.dbtypeid) {
					nc.dbtypeid = 'OBJECT';
				}

				query.columns.push(nc);
			});
		};
	};

	// var columnid = this.pivot.columnid;

	// return function(data){
	// 	* @type {object} Collection of grouped records
	// 	var gx = {};
	// 	/** @type {array} Array of grouped records */
	// 	var gr = [];

	// if(false) {
	// 		for(var i=0,ilen=data.length;i<ilen;i++) {
	// 			var r = data[i];
	// 			var q = g[r[columnid]];  // Take
	// 			if(q === undefined) {
	// 				q = g[r[columnid]] = clone(r);
	// 				delete q[columnid];
	// 				gr.push(q);
	// 			};
	// 			if(r[columnid]) {
	// 				gfn(r,q,query.params,alasql);
	// 			}
	// 			q[r[columnid]] = arrfn(r);

	// 		}
	// 	};
	// }

	// if(false) {
	// 	var als = {};
	// 	var s = 'var z;if(['+this.pivot.inlist.map(function(ie){
	// 		var v;
	// 		if(ie.expr instanceof yy.Column) {
	// 			v = "'"+ie.expr.columnid+"'";
	// 		} else if(ie.expr instanceof yy.StringValue) {
	// 			return ie.expr.value;
	// 		} else {
	// 			return ie.expr.toJS();
	// 		}
	// 		if(ie.as) {
	// 			als[v] = ie.as;
	// 		} else {
	// 			als[v] = v
	// 		}
	// 		return "'"+v+"'";
	// 	}).join(',')+'].indexOf(r[\''+columnid+'\'])>-1){z=r[\''+columnid+'\'];';
	// 	s += 'g[z] = (g[z]||0)+1;';
	// 	s += '}';
	// console.log(this.pivot.expr.toJS());
	// 	console.log(this.pivot);
	// 	console.log(s);
	// 	var gfn = new Function('g,r,params,alasql','var y;'+s);

	// 	return function(data){
	// 		var g = {}, gr = [];
	// 		for(var i=0,ilen=data.length;i<ilen;i++) {
	// 			var r = data[i];
	// 			var q = g[r[columnid]];
	// 			if(q === undefined) {
	// 				q = g[r[columnid]] = clone(r);
	// 				delete q[columnid];
	// 				gr.push(q);
	// 			};
	// 			if(r[columnid]) {
	// 				gfn(r,q,query.params,alasql);
	// 			}
	// 			q[r[columnid]] = arrfn(r);

	// 		}
	// 	};
	// }
	// };

	/**
	Compile UNPIVOT clause
	@param {object} query Query object
	@return {function} Function for unpivoting
*/
	yy.Select.prototype.compileUnpivot = function (query) {
		var self = this;
		var tocolumnid = self.unpivot.tocolumnid;
		var forcolumnid = self.unpivot.forcolumnid;
		var inlist = self.unpivot.inlist.map(function (l) {
			return l.columnid;
		});

		// UNPIVOT replaces the columns of the select list with columns that are
		// known when the query is compiled.
		query.columns = query.columns
			.filter(function (col) {
				return (
					inlist.indexOf(col.columnid) == -1 &&
					col.columnid != forcolumnid &&
					col.columnid != tocolumnid
				);
			})
			.concat([{columnid: forcolumnid}, {columnid: tocolumnid}]);

		const valueOf = internal.nullIsNull() ? value => value ?? null : value => value;

		return function () {
			// The query of the run this is called on, not the compiled query (#2596)
			var query = this;
			var data = [];

			var xcols = query.columns
				.map(function (col) {
					return col.columnid;
				})
				.filter(function (colid) {
					return inlist.indexOf(colid) == -1 && colid != forcolumnid && colid != tocolumnid;
				});

			query.data.forEach(function (d) {
				inlist.forEach(function (colid) {
					var nd = {};
					xcols.forEach(function (xcolid) {
						nd[xcolid] = valueOf(d[xcolid]);
					});
					nd[forcolumnid] = colid;
					nd[tocolumnid] = valueOf(d[colid]);
					data.push(nd);
				});
			});

			query.data = data;

			//		});
		};
	};
}
