import {RunContext} from '../engine/runcontext.js';
import {writeRows, outputRows} from './write.js';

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
			this.queriesfn = internal.compileSubqueries(this.queries, databaseid);
		}

		if (this.where) {
			// console.log(73625, this.where.toJS('r', ''));
			var wherefn = new Function('r,params,alasql', 'var y;return ' + this.where.toJS('r', ''));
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
		var setqueries = Array.from(s.matchAll(/this\.queriesfn\[(\d+)\]/g), m => +m[1]);

		// The subqueries in SET see the table as it was before the UPDATE, so they run before the
		// first row changes, and once per run of the UPDATE
		function makeAssign(run, params) {
			if (!setqueries.length) return r => setfn.call(run, r, params, alasql);
			var setrun;
			return function (r) {
				if (!setrun) {
					setrun = {queriesfn: self.queriesfn.slice(), ctx: run.ctx};
					setqueries.forEach(function (idx) {
						var value = self.queriesfn[idx].get(run.ctx, r);
						setrun.queriesfn[idx] = {get: () => value};
					});
				}
				return setfn.call(setrun, r, params, alasql);
			};
		}

		var statement = function (params, cb) {
			var db = alasql.databases[databaseid];
			var run = {queriesfn: self.queriesfn, ctx: new RunContext(params, db, cb)};
			var where = wherefn && (r => wherefn.call(run, r, params, alasql));
			var assign = makeAssign(run, params);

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
			// 4.x: a table without data throws here, as the error text quotes this line
			void table.data.length;
			var written = writeRows(table, 'update', where, {
				assign: assign,
				params: params,
				output: !!self.output,
			});

			if (alasql.options.autocommit && db.engineid) {
				alasql.engines[db.engineid].saveTableData(databaseid, tableid);
			}

			var res = self.output ? outputRows(self.output, written.output) : written.count;

			if (cb) cb(res);
			return res;
		};
		return statement;
	};

	yy.Update.prototype.execute = function (databaseid, params, cb) {
		return this.compile(databaseid)(params, cb);
	};
}
