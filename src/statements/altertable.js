import {setOwn} from '../utils/helpers.js';
import {
	startSchema,
	schemaColumn,
	compileTableRules,
	mergeAddedColumn,
	checkRow,
	keyConflict,
	indexRow,
} from './tablerules.js';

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
			if (cb) cb(res);
			return res;
		}

		// A table in a storage engine is loaded before the change and saved after it, as INSERT,
		// UPDATE and DELETE do. Without this the change is lost on the next statement (#1107)
		var tableid = this.table.tableid;
		var engine = alasql.options.autocommit && db.engineid && alasql.engines[db.engineid];
		if (engine && engine.loadTableData) {
			engine.loadTableData(dbid, tableid);
		}
		var res = this.alterColumn(db.tables[tableid], tableid, dbid);
		if (engine && engine.saveTableData) {
			engine.saveTableData(dbid, tableid);
		}
		return cb ? cb(res) : res;
	};

	/**
 ADD COLUMN: the rows get the IDENTITY or DEFAULT of the new column. Its rules are built on a table
 of their own and checked there with copies of the rows, so an error leaves the table as it was
 */
	function addColumnWithRules(table, def, databaseid) {
		const columnid = def.columnid;
		const added = new alasql.Table();
		const schema = startSchema(added, columnid);
		const defaults = [];
		const onupdate = [];
		const columnids = Object.keys(table.xcolumns).concat(columnid);
		internal.addColumn(added, def, columnids, databaseid, defaults, onupdate);
		schema.defaults = defaults;
		schema.onupdate = onupdate;
		compileTableRules(added, alasql, internal);

		if (added.pk && table.pk) {
			throw new Error(`Cannot add column "${columnid}" because the primary key already exists`);
		}

		const defaultfn =
			added.defaultfns &&
			new Function(
				'r,params,alasql',
				`var y;return ({${added.defaultfns}})[${JSON.stringify(columnid)}]`
			);
		const identity = added.identities[columnid];
		const values = table.data.map(function (row) {
			const r = Object.assign({}, row);
			let value;
			if (identity) {
				value = identity.value;
				identity.value += identity.step;
			} else if (defaultfn) {
				value = defaultfn(r, {}, alasql);
			}
			setOwn(r, columnid, value);

			checkRow(added, r, {}, alasql);
			if (keyConflict(added, r)) {
				throw new Error(
					`Cannot add column "${columnid}" because the rows of the table would have the same key`
				);
			}
			indexRow(added, r);
			return value;
		});

		table.data.forEach((row, i) => setOwn(row, columnid, values[i]));
		mergeAddedColumn(table, added);
	}

	/**
 Add, modify, rename or drop a column of a table in memory
 @return {number} 1, or the number of rows for RENAME COLUMN and DROP COLUMN
 */
	yy.AlterTable.prototype.alterColumn = function (table, tableid, databaseid = alasql.useid) {
		if (this.addcolumn) {
			var columnid = this.addcolumn.columnid;
			if (table.xcolumns[columnid]) {
				throw new Error(
					`Cannot add column "${columnid}" because it already exists in table "${tableid}"`
				);
			}

			addColumnWithRules(table, this.addcolumn, databaseid);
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

				for (var i = 0, ilen = table.data.length; i < ilen; i++) {
					table.data[i][tocolumnid] = table.data[i][columnid];
					delete table.data[i][columnid];
				}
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

			for (i = 0, ilen = table.data.length; i < ilen; i++) {
				delete table.data[i][columnid];
			}

			return table.data.length;
		}

		throw Error('Unknown ALTER TABLE method');
	};
}
