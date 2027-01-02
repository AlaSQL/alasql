import {addSchemaColumn, schemaColumn} from './tablerules.js';

export default function install(alasql, internal) {
	var schemaChanged = internal.schemaChanged;
	var yy = alasql.yy;
	/*
//
// ALTER TABLE for Alasql.js
// Date: 03.11.2014
// (c) 2014, Andrey Gershun
//
*/
	/* global alasql yy */

	// ALTER TABLE table1 RENAME TO table2
	yy.AlterTable = function (params) {
		return Object.assign(this, params);
	};
	yy.AlterTable.prototype.toString = function () {
		let s = 'ALTER TABLE ' + this.table.toString();
		if (this.renameto) s += ' RENAME TO ' + this.renameto;
		return s;
	};

	yy.AlterTable.prototype.execute = function (databaseid, params, cb) {
		const ref = internal.bind.table(this.table, databaseid);
		var dbid = ref.databaseid;
		let db = ref.db;
		schemaChanged(db);

		if (this.renameto) {
			var oldtableid = this.table.tableid;
			var newtableid = this.renameto;
			var res = 1;
			if (db.tables[newtableid]) {
				throw new Error(
					`Can not rename a table "${oldtableid}" to "${newtableid}" because the table with this name already exists`
				);
			} else if (newtableid === oldtableid) {
				throw new Error(`Can not rename a table "${oldtableid}" to itself`);
			} else {
				var renamed = (db.tables[newtableid] = db.tables[oldtableid]);
				delete db.tables[oldtableid];
				// A table that a storage engine or ROLLBACK made has no schema
				if (renamed.schema) renamed.schema.tableid = newtableid;
				res = 1;
			}
			// IndexedDB keeps the rows in an object store named after the table (#1152)
			if (db.engineid && alasql.engines[db.engineid].renameTable) {
				return alasql.engines[db.engineid].renameTable(dbid, oldtableid, newtableid, cb);
			}
			if (cb) cb(res);
			return res;
		}

		var tableid = this.table.tableid;

		// An engine with updateTable keeps the rows itself, as UPDATE shows. The schema is changed
		// in memory and the rows through the engine, as IndexedDB cannot load them here (#1152)
		if (db.engineid && alasql.engines[db.engineid].updateTable) {
			var res = this.alterColumn(db.tables[tableid], tableid);
			var change = rowChange(this);
			if (!change) {
				return cb ? cb(res) : res;
			}
			var addcolumn = this.addcolumn;
			return alasql.engines[db.engineid].updateTable(
				dbid,
				tableid,
				change,
				isRecord,
				params,
				function (num) {
					res = addcolumn ? 1 : num;
					return cb ? cb(res) : res;
				}
			);
		}

		// A table in a storage engine is loaded before the change and saved after it, as INSERT,
		// UPDATE and DELETE do. Without this the change is lost on the next statement (#1107)
		var engine = alasql.options.autocommit && db.engineid && alasql.engines[db.engineid];
		if (engine && engine.loadTableData) {
			engine.loadTableData(dbid, tableid);
		}
		var res = this.alterColumn(db.tables[tableid], tableid);
		if (engine && engine.saveTableData) {
			engine.saveTableData(dbid, tableid);
		}
		return cb ? cb(res) : res;
	};

	// A row stored by other code in IndexedDB can be a value that is not a record
	function isRecord(r) {
		return r !== null && typeof r === 'object' && !Array.isArray(r);
	}

	/**
 What ADD, RENAME or DROP COLUMN does to one row, in memory or in a storage engine (#1152)
 @return {function|undefined} Undefined when the rows do not change
 */
	function rowChange(stmt) {
		if (stmt.addcolumn) {
			var columnid = stmt.addcolumn.columnid;
			return function (r) {
				r[columnid] = undefined; // TODO defaultfns!!!
			};
		}
		if (stmt.renamecolumn && stmt.renamecolumn != stmt.to) {
			var fromid = stmt.renamecolumn;
			var toid = stmt.to;
			return function (r) {
				r[toid] = r[fromid];
				delete r[fromid];
			};
		}
		if (stmt.dropcolumn) {
			var dropid = stmt.dropcolumn;
			return function (r) {
				delete r[dropid];
			};
		}
	}

	/**
 Add, modify, rename or drop a column of a table in memory
 @return {number} 1, or the number of rows for RENAME COLUMN and DROP COLUMN
 */
	yy.AlterTable.prototype.alterColumn = function (table, tableid) {
		if (this.addcolumn) {
			var columnid = this.addcolumn.columnid;
			if (table.xcolumns[columnid]) {
				throw new Error(
					`Cannot add column "${columnid}" because it already exists in table "${tableid}"`
				);
			}

			var col = {
				columnid: columnid,
				dbtypeid: this.addcolumn.dbtypeid,
				dbsize: this.addcolumn.dbsize,
				dbprecision: this.addcolumn.dbprecision,
				dbenum: this.addcolumn.dbenum,
				defaultfns: null, // TODO defaultfns!!!
			};

			table.columns.push(col);
			table.xcolumns[columnid] = col;
			// 4.x: the new column gets none of its rules: NOT NULL, DEFAULT, PRIMARY KEY, UNIQUE,
			// CHECK, IDENTITY and REFERENCES are left out, also of the schema (v5.0.0, #3290)
			if (table.schema) addSchemaColumn(table, col);

			table.data.forEach(rowChange(this));

			return 1;
		}

		if (this.modifycolumn) {
			var columnid = this.modifycolumn.columnid;

			if (!table.xcolumns[columnid]) {
				throw new Error(
					`Cannot modify column "${columnid}" because it was not found in table "${tableid}"`
				);
			}

			var col = table.xcolumns[columnid];
			col.dbtypeid = this.modifycolumn.dbtypeid;
			col.dbsize = this.modifycolumn.dbsize;
			col.dbprecision = this.modifycolumn.dbprecision;
			col.dbenum = this.modifycolumn.dbenum;
			// 4.x: only the type changes, NOT NULL and DEFAULT are left out (v5.0.0, #3291)
			var entry = schemaColumn(col);
			if (entry) {
				entry.dbtypeid = col.dbtypeid;
				entry.dbsize = col.dbsize;
				entry.dbprecision = col.dbprecision;
			}

			return 1;
		}

		if (this.renamecolumn) {
			var columnid = this.renamecolumn;
			var tocolumnid = this.to;

			if (!table.xcolumns[columnid]) {
				throw new Error('Column "' + columnid + '" is not found in the table "' + tableid + '"');
			}
			if (table.xcolumns[tocolumnid]) {
				throw new Error(
					'Column "' + tocolumnid + '" already exists in the table "' + tableid + '"'
				);
			}

			if (columnid != tocolumnid) {
				for (var j = 0; j < table.columns.length; j++) {
					if (table.columns[j].columnid == columnid) {
						table.columns[j].columnid = tocolumnid;
						var entry = schemaColumn(table.columns[j]);
						if (entry) entry.columnid = tocolumnid;
					}
				}

				table.xcolumns[tocolumnid] = table.xcolumns[columnid];
				delete table.xcolumns[columnid];
				// 4.x: the keys, checks, foreign keys, DEFAULT, ON UPDATE and IDENTITY of the table
				// keep the old name, in the rules and in the schema (v5.0.0, #3292)

				table.data.forEach(rowChange(this));
				return table.data.length;
			}
			return 0;
		}

		if (this.dropcolumn) {
			var columnid = this.dropcolumn;

			var found = false;
			for (var j = 0; j < table.columns.length; j++) {
				if (table.columns[j].columnid == columnid) {
					found = true;
					var dropped = table.columns.splice(j, 1)[0];
					var entry = schemaColumn(dropped);
					if (entry) table.schema.columns.splice(table.schema.columns.indexOf(entry), 1);
					break;
				}
			}

			if (!found) {
				throw new Error(
					`Cannot drop column "${columnid}" because it was not found in the table ${tableid}"`
				);
			}

			delete table.xcolumns[columnid];
			// 4.x: the rules of the table that read the column stay, in the rules and in the
			// schema (v5.0.0, #3293)

			table.data.forEach(rowChange(this));

			return table.data.length;
		}

		throw Error('Unknown ALTER TABLE method');
	};
}
