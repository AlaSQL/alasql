import {RunContext} from '../engine/runcontext.js';
import {writeRows, writeToArray, outputRows} from './write.js';

export default function install(alasql, internal) {
	var yy = alasql.yy;
	/*
//
// DELETE for Alasql.js
// Date: 03.11.2014
// (c) 2014, Andrey Gershun
//
*/

	yy.Delete = function (params) {
		return Object.assign(this, params);
	};
	yy.Delete.prototype.toString = function () {
		var s = 'DELETE FROM ' + this.table.toString();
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

	yy.Delete.prototype.compile = function (databaseid) {
		if (this.table instanceof yy.ParamValue) {
			return writeToArray('DELETE', this.table.param, () =>
				compileDelete.call(this, databaseid || 'alasql')
			);
		}
		return compileDelete.call(this, databaseid);
	};

	// The statement function gets the table to write to in target when that is an array (writeToArray)
	function compileDelete(databaseid) {
		var self = this;

		const ref = internal.bind.table(this.table, databaseid);
		databaseid = ref.databaseid;
		var tableid = this.table.tableid;
		var statement;
		var db = ref.db;

		if (this.where) {
			if (this.queries) {
				this.queriesfn = internal.compileSubqueries(this.queries, databaseid);
			}

			const table = db.tables[tableid];
			const where = internal.bind.withDatetimes(this.where, table && table.columns);
			var wherefn = new Function('r,params,alasql', 'var y;return (' + where.toJS('r', '') + ')');

			statement = function (params, cb, scope, target) {
				var run = {queriesfn: self.queriesfn, ctx: new RunContext(params, db, cb)};
				var where = r => wherefn.call(run, r, params, alasql);

				if (!target && db.engineid && alasql.engines[db.engineid].deleteFromTable) {
					return alasql.engines[db.engineid].deleteFromTable(
						databaseid,
						tableid,
						where,
						params,
						cb
					);
				}

				if (
					!target &&
					alasql.options.autocommit &&
					db.engineid &&
					(db.engineid == 'LOCALSTORAGE' || db.engineid == 'FILESTORAGE')
				) {
					alasql.engines[db.engineid].loadTableData(databaseid, tableid);
				}

				var table = target || db.tables[tableid];
				var written = writeRows(table, 'delete', where, {
					alasql: alasql,
					databaseid: databaseid,
					params: params,
					output: !!self.output,
				});
				var res = self.output ? outputRows(self.output, written.output) : written.count;

				if (
					!target &&
					alasql.options.autocommit &&
					db.engineid &&
					(db.engineid == 'LOCALSTORAGE' || db.engineid == 'FILESTORAGE')
				) {
					alasql.engines[db.engineid].saveTableData(databaseid, tableid);
				}

				if (cb) res = cb(res);

				return res;
			};
		} else {
			statement = function (params, cb, scope, target) {
				if (!target && db.engineid && alasql.engines[db.engineid].deleteFromTable) {
					return alasql.engines[db.engineid].deleteFromTable(databaseid, tableid, null, params, cb);
				}

				// Any engine with loadTableData and saveTableData can hold the table, also one
				// registered by the user, so the engine is not limited by name here
				if (!target && alasql.options.autocommit && db.engineid) {
					alasql.engines[db.engineid].loadTableData(databaseid, tableid);
				}

				var table = target || db.tables[tableid];
				table.dirty = true;
				var written = writeRows(table, 'delete', null, {output: !!self.output});

				if (!target && alasql.options.autocommit && db.engineid) {
					alasql.engines[db.engineid].saveTableData(databaseid, tableid);
				}

				var res = self.output ? outputRows(self.output, written.output) : written.count;

				if (cb) cb(res);
				return res;
			};
		}

		return statement;
	}

	yy.Delete.prototype.execute = function (databaseid, params, cb) {
		return this.compile(databaseid)(params, cb);
	};
}
