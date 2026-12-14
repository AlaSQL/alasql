import {cloneDeep, setOwn} from '../utils/helpers.js';
import {RunContext} from '../engine/runcontext.js';

export default function install(alasql, internal) {
	var yy = alasql.yy;
	/*
//
// UPDATE for Alasql.js
// Date: 03.11.2014
// (c) 2014, Andrey Gershun
//
*/

	/* global yy alasql */

	yy.Update = function (params) {
		return Object.assign(this, params);
	};
	yy.Update.prototype.toString = function () {
		var s = 'UPDATE ' + this.table.toString();
		if (this.columns) s += ' SET ' + this.columns.toString();
		if (this.where) s += ' WHERE ' + this.where.toString();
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

	yy.SetColumn = function (params) {
		return Object.assign(this, params);
	};
	yy.SetColumn.prototype.toString = function () {
		return this.column.toString() + '=' + this.expression.toString();
	};

	yy.Update.prototype.compile = function (databaseid) {
		var self = this;
		//	console.log(this);

		// Handle ParamValue (anonymous data table) - wrap execution
		if (this.table instanceof yy.ParamValue) {
			return yy.compileParamValue(this.table.param, 'UPDATE', false, databaseid, self, 'table');
		}

		databaseid = internal.bind.table(this.table, databaseid).databaseid;
		var tableid = this.table.tableid;

		// A subquery can be in SET as well as in WHERE (#3140)
		if (this.queries) {
			this.queriesfn = this.queries.map(function (q) {
				var nq = q.compile(databaseid);
				nq.query.modifier = 'RECORDSET';
				return nq;
			});
		}

		var wherejs = '';
		if (this.where) {
			// console.log(73625, this.where.toJS('r', ''));
			wherejs = this.where.toJS('r', '');
			var wherefn = new Function('r,params,alasql', 'var y;return ' + wherejs);
		}

		// Construct update function
		var table = alasql.databases[databaseid].tables[tableid];
		var s = table.onupdatefns || '';
		s += ';';
		this.columns.forEach(function (col) {
			var value = col.expression.toJS('r', '');
			if (col.expression instanceof yy.DefaultValue) {
				value = '({' + (table.defaultfns || '') + '})[' + JSON.stringify(col.column.columnid) + ']';
			}
			s += "r['" + col.column.columnid + "']=" + value + ';';
		});
		// console.log(423623, s);
		// A subquery in SET reads this.queriesfn (#3140)
		var setfn = new Function('r,params,alasql', 'var y;' + s);
		var usedqueries = Array.from(
			(wherejs + ';' + s).matchAll(/this\.queriesfn\[(\d+)\]/g),
			m => +m[1]
		);

		// The subqueries in WHERE and in SET see the table as it was before the UPDATE, so they run
		// before the first row changes, and once per run of the UPDATE
		function makeSnapshot(run, params) {
			if (!usedqueries.length) return () => run;
			var snapshot;
			return function (r) {
				if (!snapshot) {
					snapshot = {queriesfn: self.queriesfn.slice(), ctx: run.ctx};
					usedqueries.forEach(function (idx) {
						var queryfn = self.queriesfn[idx];
						if (queryfn.query.isCorrelated) return;
						var res = queryfn(params, null, r);
						snapshot.queriesfn[idx] = Object.assign(() => res, {query: queryfn.query});
					});
				}
				return snapshot;
			};
		}

		var statement = function (params, cb) {
			var db = alasql.databases[databaseid];
			var run = {queriesfn: self.queriesfn, ctx: new RunContext(params, db, cb)};
			var snapshot = makeSnapshot(run, params);
			var where = wherefn && (r => wherefn.call(snapshot(r), r, params, alasql));
			var assign = r => setfn.call(snapshot(r), r, params, alasql);

			//		console.log(db.engineid);
			//		console.log(db.engineid && alasql.engines[db.engineid].updateTable);
			if (db.engineid && alasql.engines[db.engineid].updateTable) {
				//			console.log('updateTable');
				return alasql.engines[db.engineid].updateTable(
					databaseid,
					tableid,
					assign,
					where,
					params,
					cb
				);
			}

			if (alasql.options.autocommit && db.engineid) {
				alasql.engines[db.engineid].loadTableData(databaseid, tableid);
			}

			var table = db.tables[tableid];
			if (!table) {
				throw new Error("Table '" + tableid + "' not exists");
			}
			// INSERT and DELETE mark the table dirty too, so a JOIN does not reuse a stale cached index (#2919)
			table.dirty = true;
			var numrows = 0;
			var updatedRows = [];
			for (var i = 0, ilen = table.data.length; i < ilen; i++) {
				if (!where || where(table.data[i])) {
					// Track row state for OUTPUT clause (DELETED.*)
					var oldRow = self.output ? cloneDeep(table.data[i]) : null;

					if (table.update) {
						table.update(assign, i, params);
					} else {
						assign(table.data[i]);
					}

					// Track updated row for OUTPUT clause (INSERTED.*)
					if (self.output) {
						updatedRows.push({
							deleted: oldRow,
							inserted: cloneDeep(table.data[i]),
						});
					}

					numrows++;
				}
			}

			if (alasql.options.autocommit && db.engineid) {
				alasql.engines[db.engineid].saveTableData(databaseid, tableid);
			}

			var res = numrows;

			// Handle OUTPUT clause
			if (self.output) {
				var output = [];
				for (var i = 0; i < updatedRows.length; i++) {
					var deleted = updatedRows[i].deleted;
					var inserted = updatedRows[i].inserted;
					var outputRow = {};
					self.output.columns.forEach(function (col) {
						if (col.columnid === '*') {
							// For *, use INSERTED values
							for (var key in inserted) {
								setOwn(outputRow, key, inserted[key]);
							}
						} else {
							var colname = col.as || col.columnid;
							// Check tableid to determine which version to use
							if (col.tableid === 'DELETED') {
								outputRow[colname] = deleted[col.columnid];
							} else {
								// Default to INSERTED
								outputRow[colname] = inserted[col.columnid];
							}
						}
					});
					output.push(outputRow);
				}
				res = output;
			}

			if (cb) cb(res);
			return res;
		};
		return statement;
	};

	yy.Update.prototype.execute = function (databaseid, params, cb) {
		return this.compile(databaseid)(params, cb);
	};
}
