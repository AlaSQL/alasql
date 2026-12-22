import {cloneDeep} from '../utils/helpers.js';
import {RunContext} from '../engine/runcontext.js';
import {writeRows, outputRows} from './write.js';

export default function install(alasql, internal) {
	var yy = alasql.yy;
	var JSONtoJS = internal.JSONtoJS;
	/*
//
// INSERT for Alasql.js
// Date: 03.11.2014
// (c) 2014, Andrey Gershun
//
*/

	/* global yy alasql*/
	yy.Insert = function (params) {
		return Object.assign(this, params);
	};

	// In INSERT INTO t ("a", b) VALUES ... the parser reads the list after the table as a row of
	// values, as it only knows at VALUES or SELECT that it holds column names (#2618).
	// A double-quoted string there is a name, as in Name: it keeps its case.
	yy.Insert.columnsFromValues = function (lists) {
		if (lists.length !== 1 || !Array.isArray(lists[0])) {
			throw new SyntaxError('Wrong column list in INSERT');
		}
		return lists[0].map(function (v) {
			if (v instanceof yy.Column) return v;
			// A column named default (#2238)
			if (v instanceof yy.DefaultValue) return new yy.Column({columnid: 'default'});
			if (v instanceof yy.StringValue && v.doubleQuoted && v.value && !/['\\]/.test(v.value)) {
				return new yy.Column({columnid: v.value});
			}
			throw new SyntaxError('Wrong column list in INSERT: ' + v);
		});
	};
	yy.Insert.prototype.toString = function () {
		var s = 'INSERT ';
		if (this.orreplace) s += 'OR REPLACE ';
		if (this.replaceonly) s = 'REPLACE ';
		if (this.ignore) s += 'IGNORE ';
		s += 'INTO ' + this.into.toString();
		if (this.columns) s += '(' + this.columns.toString() + ')';
		if (this.values) {
			var values = this.values.map(function (value) {
				return '(' + value.toString() + ')';
			});
			s += ' VALUES ' + values.join(',');
		}
		if (this.select) s += ' ' + this.select.toString();
		if (this.setcolumns) {
			s += ' SET ';
			s += this.setcolumns.map(col => col.toString()).join(', ');
		}
		if (this.output) {
			s += ' OUTPUT ';
			s += this.output.columns.map(col => col.toString()).join(', ');
			if (this.output.intovar) {
				s += ' INTO ' + this.output.method + this.output.intovar;
			} else if (this.output.intotable) {
				s += ' INTO ' + this.output.intotable.toString();
				if (this.output.intocolumns) {
					s += '(' + this.output.intocolumns.map(col => col.toString()).join(', ') + ')';
				}
			}
		}
		return s;
	};

	yy.Insert.prototype.toJS = function (context, tableid, defcols) {
		//	console.log('Expression',this);
		//	if(this.expression.reduced) return 'true';
		//	return this.expression.toJS(context, tableid, defcols);
		return 'this.queriesfn[' + this.queriesidx + '](params,null,' + context + ')';
	};

	yy.Insert.prototype.compile = function (databaseid) {
		var self = this;

		// Handle ParamValue (anonymous data table) - wrap execution
		if (self.into instanceof yy.ParamValue) {
			return yy.compileParamValue(self.into.param, 'INSERT', true, databaseid, self, 'into');
		}

		const ref = internal.bind.table(self.into, databaseid);
		databaseid = ref.databaseid;
		var db = ref.db;
		//	console.log(self);
		var tableid = self.into.tableid;
		var table = db.tables[tableid];

		if (!table) {
			throw "Table '" + tableid + "' could not be found";
		}

		// Helper function to create error message for value/column count mismatch
		var createValueCountMismatchError = function (valueCount, columnCount, columnType) {
			return (
				`The number of values (${valueCount}) does not match the number of ${columnType} (${columnCount}). ` +
				'If using a subquery, use INSERT INTO ... SELECT instead of INSERT INTO ... VALUES (SELECT ...)'
			);
		};

		// Check, if this dirty flag is required
		var s = '';
		var sw = '';
		var dirty = "db.tables['" + tableid + "'].dirty=true;";

		// rowsfn gives the rows of VALUES one at a time, so each row can read the rows before it
		var rowsfn;
		var selectfn;

		// INSERT INTO table VALUES
		if (this.values) {
			if (this.queries) {
				this.queriesfn = internal.compileSubqueries(this.queries, databaseid);
			}

			//		console.log(1);
			self.values.forEach(function (values) {
				var ss = [];

				//			s += 'db.tables[\''+tableid+'\'].data.push({';

				//			s += '';
				if (self.columns) {
					// Validate that we have the right number of values for the columns
					if (values.length !== self.columns.length) {
						throw new Error(
							createValueCountMismatchError(values.length, self.columns.length, 'columns')
						);
					}
					self.columns.forEach(function (col, idx) {
						// Leave the column out so the table default fills it
						if (values[idx] instanceof yy.DefaultValue) return;
						//console.log(db.tables, tableid, table);
						//			ss.push(col.columnid +':'+ self.values[idx].value.toString());
						//			console.log(rec[f.name.value]);
						//			if(rec[f.name.value] == "NULL") rec[f.name.value] = undefined;

						//			if(table.xflds[f.name.value].dbtypeid == "INT") rec[f.name.value] = +rec[f.name.value]|0;
						//			else if(table.xflds[f.name.value].dbtypeid == "FLOAT") rec[f.name.value] = +rec[f.name.value];
						var q = "'" + col.columnid + "':";
						if (table.xcolumns && table.xcolumns[col.columnid]) {
							if (
								['INT', 'FLOAT', 'NUMBER', 'MONEY'].indexOf(
									table.xcolumns[col.columnid].dbtypeid
								) >= 0
							) {
								//q += ''
								q += '(x=' + values[idx].toJS() + ',x==undefined?undefined:+x)';
							} else if (alasql.fn[table.xcolumns[col.columnid].dbtypeid]) {
								q += '(new ' + table.xcolumns[col.columnid].dbtypeid + '(';
								q += values[idx].toJS();
								q += '))';
							} else {
								q += values[idx].toJS();
							}
						} else {
							q += values[idx].toJS();
						}
						ss.push(q);
					});
				} else {
					//				var table = db.tables[tableid];
					//	console.log('table1', db, self);
					//console.log(111, table.columns);
					//console.log(74,table);
					if (Array.isArray(values) && table.columns && table.columns.length > 0) {
						// Validate that we have the right number of values for the table columns
						if (values.length !== table.columns.length) {
							throw new Error(
								createValueCountMismatchError(values.length, table.columns.length, 'table columns')
							);
						}
						table.columns.forEach(function (col, idx) {
							if (values[idx] instanceof yy.DefaultValue) return;
							var q = "'" + col.columnid + "':";
							//						var val = values[idx].toJS();

							if (['INT', 'FLOAT', 'NUMBER', 'MONEY'].indexOf(col.dbtypeid) >= 0) {
								q += '+' + values[idx].toJS();
							} else if (alasql.fn[col.dbtypeid]) {
								q += '(new ' + col.dbtypeid + '(';
								q += values[idx].toJS();
								q += '))';
							} else {
								q += values[idx].toJS();
							}
							/*/*
						 // if(table.xcolumns && table.xcolumns[col.columnid] &&
						 //  (table.xcolumns[col.columnid].dbtypeid == "DATE" ||
							// table.xcolumns[col.columnid].dbtypeid == "DATETIME"
						 //  )) {
						 // 	val = "(new Date("+val+"))";
						 // }
						// 		|| table.xcolumns[col.columnid].dbtypeid == "FLOAT"
						// 		|| table.xcolumns[col.columnid].dbtypeid == "NUMBER"
						// 		|| table.xcolumns[col.columnid].dbtypeid == "MONEY"
						// 	)) q += '+';
					//	console.log(self.values[idx].toString());
			//console.log(self);
//						q += val;

						// if(table.xcolumns && table.xcolumns[col.columnid] && table.xcolumns[col.columnid].dbtypeid == "INT") q += '|0';
*/

							ss.push(q);
							/*/*
			//			console.log(fld);
						// TODO: type checking and conversions
			//			rec[fld.fldid] = eval(self.insertExpression[idx].toJS('',''));
			//			console.log(rec[fld.fldid]);
			//			if(rec[fld.fldid] == "NULL") rec[fld.fldid] = undefined;

			//			if(table.xflds[fld.fldid].dbtypeid == "INT") rec[fld.fldid] = +rec[fld.fldid]|0;
			//			else if(table.xflds[fld.fldid].dbtypeid == "FLOAT" || table.xflds[fld.fldid].dbtypeid == "MONEY" )
			//				rec[fld.fldid] = +rec[fld.fldid];
*/
						});
					} else {
						//					console.log(222,values);
						//					sw = 'var w='+JSONtoJS(values)+';for(var k in w){r[k]=w[k]};';
						sw = JSONtoJS(values);
					}
				}
				//console.log(ss);

				if (db.tables[tableid].defaultfns) {
					ss.unshift(db.tables[tableid].defaultfns);
				}
				// VALUES ? with an array of records inserts each record (#696)
				var rowsparam = sw && values instanceof yy.ParamValue;
				if (rowsparam) {
					s += 'var pa=' + sw + ';';
					s +=
						'if(!(Array.isArray(pa)&&pa.every(function(r){return r!==null&&typeof r==="object"})))pa=[pa];';
					s += 'for(var pi=0;pi<pa.length;pi++){a=pa[pi];';
				} else if (sw) {
					s += 'a=' + sw + ';';
				} else {
					s += 'a={' + ss.join(',') + '};';
				}

				// If this is a class
				if (db.tables[tableid].isclass) {
					s += "db=alasql.databases['" + databaseid + "'];";
					s += 'a.$class="' + tableid + '";';
					s += 'a.$id=db.counter++;';
					s += 'db.objects[a.$id]=a;';
				}
				s += 'yield a;';
				if (rowsparam) {
					s += '}';
				}
			});

			rowsfn = new Function(
				'db, params, alasql',
				'var y;var a,x;' + dirty + 'return (function*(){' + s + '}).call(this);'
			);
			// The id of the last row of a class, as its INSERT gives
			var returnsid = !!(db.tables[tableid].isclass && db.tables[tableid].insert);
			// Each row goes to the insert of the table, as 4.x finds it again for each row
			var insertonefn = new Function(
				'db,params,alasql,a',
				"var db=alasql.databases['" +
					databaseid +
					"'];return db.tables['" +
					tableid +
					"'].insert(a," +
					(self.orreplace ? 'true' : 'false') +
					',' +
					(self.ignore ? 'true' : 'false') +
					');'
			);
			// A table without rules gets the rows in a new array
			var appendfn = new Function(
				'db,params,alasql,aa',
				"alasql.databases['" +
					databaseid +
					"'].tables['" +
					tableid +
					"'].data=" +
					"alasql.databases['" +
					databaseid +
					"'].tables['" +
					tableid +
					"'].data.concat(aa);"
			);

			var insertfn = function (db, params, alasql) {
				var rows = rowsfn.call(this, db, params, alasql);
				var a;
				if (returnsid) {
					rows = (function* (all) {
						for (a of all) yield a;
					})(rows);
				}
				var written = writeRows(db.tables[tableid], 'insert', rows, {
					output: !!self.output,
					insert: a => insertonefn(db, params, alasql, a),
					append: aa => appendfn(db, params, alasql, aa),
				});
				if (self.output) return outputRows(self.output, written.output, true);
				if (returnsid) return a.$id;
				return written.count;
			};

			// INSERT INTO table SELECT
		} else if (this.select) {
			this.select.modifier = 'RECORDSET';
			selectfn = this.select.compile(databaseid);
			if (db.engineid && alasql.engines[db.engineid].intoTable) {
				var statement = function (params, cb) {
					var aa = selectfn(params);
					var res = alasql.engines[db.engineid].intoTable(
						db.databaseid,
						tableid,
						aa.data,
						null,
						cb
					);
					return res;
				};
				return statement;
			} else {
				//			console.log(224,table.defaultfns);
				var defaultfns =
					'var defaults={' +
					table.defaultfns +
					'};for(var key in defaults){if(!(key in r)){r[key]=defaults[key]}}return r';
				var defaultfn = new Function('r,db,params,alasql', defaultfns);
				var insertfn = function (db, params, alasql, res) {
					var written = writeRows(db.tables[tableid], 'insert', res, {
						output: !!self.output,
						countSkipped: true,
						insert: function (r) {
							return db.tables[tableid].insert(r, self.orreplace, self.ignore);
						},
						append: function (rows) {
							db.tables[tableid].data = db.tables[tableid].data.concat(rows);
						},
						// If insert() function exists (issue #92)
						fill: function (row) {
							var r = cloneDeep(row);
							defaultfn(r, db, params, alasql);
							return r;
						},
					});
					if (self.output) return outputRows(self.output, written.output);

					if (alasql.options.nocount) return;
					else return written.count;
				};
			}
		} else if (this.default) {
			var defaultrowfn = new Function('db,params,alasql', 'return {' + table.defaultfns + '};');
			var pushfn = new Function(
				'db,params,alasql,aa',
				"db.tables['" + tableid + "'].data.push(aa[0]);"
			);
			var insertfn = function (db, params, alasql) {
				var row = defaultrowfn.call(this, db, params, alasql);
				writeRows(db.tables[tableid], 'insert', [row], {
					skipRules: true,
					append: aa => pushfn(db, params, alasql, aa),
				});
				return 1;
			};
		} else if (this.setcolumns) {
			// INSERT INTO table SET column = value - convert to VALUES equivalent
			// Build column list and value expression list from SET columns
			var columns = [];
			var valueExprs = [];
			this.setcolumns.forEach(function (setcol) {
				columns.push(setcol.column);
				valueExprs.push(setcol.expression);
			});

			// Temporarily transform to use VALUES path
			var originalColumns = this.columns;
			var originalValues = this.values;
			this.columns = columns;
			this.values = [valueExprs];

			try {
				// Reuse VALUES compilation logic by recursively calling compile
				var compiledFn = yy.Insert.prototype.compile.call(this, databaseid);
				return compiledFn;
			} finally {
				// Always restore original state
				this.columns = originalColumns;
				this.values = originalValues;
			}
		} else {
			throw new Error('Wrong INSERT parameters');
		}

		//    console.log(1,s);
		//    	console.log(s33);

		if (db.engineid && alasql.engines[db.engineid].intoTable && alasql.options.autocommit) {
			var statement = function (params, cb) {
				var run = {queriesfn: self.queriesfn, ctx: new RunContext(params, db, cb)};
				var aa = rowsfn
					? Array.from(rowsfn.call(run, db, params, alasql))
					: // 4.x: INSERT DEFAULT VALUES has no rows for a storage engine, and throws the
						// SyntaxError of the code it compiles
						new Function('db,params,alasql', 'var y;undefinedreturn aa;').call(
							run,
							db,
							params,
							alasql
						);
				var res = alasql.engines[db.engineid].intoTable(db.databaseid, tableid, aa, null, cb);
				//			if(cb) cb(res);
				return res;
			};
		} else {
			var statement = function (params, cb) {
				//console.log(databaseid);
				var db = alasql.databases[databaseid];

				if (alasql.options.autocommit && db.engineid) {
					alasql.engines[db.engineid].loadTableData(databaseid, tableid);
				}

				var run = {queriesfn: self.queriesfn, ctx: new RunContext(params, db, cb)};
				function insertRows(rows) {
					var res = insertfn.call(run, db, params, alasql, rows);

					if (alasql.options.autocommit && db.engineid) {
						alasql.engines[db.engineid].saveTableData(databaseid, tableid);
					}
					return alasql.options.nocount ? undefined : res;
				}

				var res;
				if (selectfn && cb) {
					// Until the SELECT returns, errors are thrown as in 4.x. Only a source that answers
					// later, as a file does, reports its errors to cb
					var insync = true;
					var called = false;
					selectfn(params, function (recordset, err) {
						// An error thrown from here comes back from the SELECT: pass it on, never report twice
						if (called) throw err;
						called = true;
						if (err) {
							if (insync) throw err;
							return cb(null, err);
						}
						try {
							res = insertRows(recordset.data);
						} catch (error) {
							if (insync) throw error;
							return cb(null, error);
						}
						cb(res);
					});
					insync = false;
					return res;
				}

				res = insertRows(selectfn ? selectfn(params).data : undefined);
				if (cb) cb(res);
				return res;
			};
		}

		return statement;
	};

	yy.Insert.prototype.execute = function (databaseid, params, cb) {
		return this.compile(databaseid)(params, cb);
		//	throw new Error('Insert statement is should be compiled')
	};
}
