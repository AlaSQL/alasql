import {cloneDeep, hash, setOwn} from '../utils/helpers.js';
import {
	startSchema,
	addSchemaColumn,
	compileTableRules,
	checkOrder,
	columnPrefixToJS,
	startKeyIndexes,
	syncKeyIndexes,
	rebuildKeyIndexes,
	checkRow,
	keyConflict,
	rowToReplace,
	indexRow,
	unindexRow,
	keysBeforeUpdate,
	keysAfterUpdate,
	reindexRow,
} from './tablerules.js';

const alreadyExists = {
	pk: 'Cannot insert record, because it already exists in primary key index',
	uk: 'Cannot insert record, because it already exists in unique index',
};

export default function install(alasql, internal) {
	var schemaChanged = internal.schemaChanged;
	var yy = alasql.yy;
	/*
//
// CREATE TABLE for Alasql.js
// Date: 03.11.2014
// (c) 2014, Andrey Gershun
//
*/

	/* global alasql, yy, hash */

	yy.ColumnDef = function (params) {
		return Object.assign(this, params);
	};
	yy.ColumnDef.prototype.toString = function () {
		let s = this.columnid;
		if (this.dbtypeid) {
			s += ' ' + this.dbtypeid;
		}

		if (this.dbsize) {
			s += '(' + this.dbsize;
			if (this.dbprecision) {
				s += ',' + this.dbprecision;
			}
			s += ')';
		}

		if (this.primarykey) {
			s += ' PRIMARY KEY';
		}

		if (this.notnull) {
			s += ' NOT NULL';
		}

		return s;
	};
	yy.CreateTable = function (params) {
		return Object.assign(this, params);
	};
	yy.CreateTable.prototype.toString = function () {
		let s = `CREATE${this.temporary ? ' TEMPORARY' : ''}${this.view ? ' VIEW' : ` ${this.class ? 'CLASS' : 'TABLE'}`}${this.ifnotexists ? ' IF NOT EXISTS' : ''} ${this.table.toString()}`;

		if (this.viewcolumns) {
			s += `(${this.viewcolumns.map(vcol => vcol.toString()).join(',')})`;
		}

		if (this.as) {
			s += ` AS ${this.as}`;
		} else {
			s += ` (${this.columns.map(col => col.toString()).join(',')})`;
		}

		if (this.view && this.select) {
			s += ` AS ${this.select.toString()}`;
		}

		return s;
	};

	/**
 Inside CREATE TABLE and CREATE INDEX a double-quoted string that names a column of the table is
 that column, as SQLite reads CHECK ("a" >= 0) and UNIQUE ("a", "b"). Elsewhere it stays a string (#989)
 */
	function quotedColumns(expr, columnids) {
		if (expr instanceof yy.StringValue) {
			return expr.doubleQuoted && columnids.indexOf(expr.value) > -1
				? new yy.Column({columnid: expr.value})
				: expr;
		}
		for (var key in expr) {
			if (
				Object.prototype.hasOwnProperty.call(expr, key) &&
				expr[key] &&
				typeof expr[key] === 'object'
			) {
				expr[key] = quotedColumns(expr[key], columnids);
			}
		}
		return expr;
	}

	/**
 JS for one column of a UNIQUE constraint or CREATE INDEX. These take expressions, so a(N)
 is parsed as a function call. When a is a column of the table, it is a prefix (#406)
 */
	function indexColumnToJS(expr, table) {
		expr = quotedColumns(expr, Object.keys(table.xcolumns || {}));
		if (
			expr instanceof yy.FuncValue &&
			table.xcolumns &&
			table.xcolumns[expr.funcid] &&
			expr.args &&
			expr.args.length === 1 &&
			expr.args[0] instanceof yy.NumValue
		) {
			return columnPrefixToJS(expr.funcid, expr.args[0].value);
		}
		return expr.toJS('r', '');
	}

	// CREATE TABLE
	//yy.CreateTable.prototype.compile = returnUndefined;
	yy.CreateTable.prototype.execute = function (databaseid, params, cb) {
		//	var self = this;
		const ref = internal.bind.table(this.table, databaseid);
		var db = ref.db;

		var tableid = this.table.tableid;
		if (!tableid) {
			throw new Error('Table name is not defined');
		}

		// IF NOT EXISTS
		if (this.ifnotexists && db.tables[tableid]) {
			return cb ? cb(0) : 0;
		}

		if (db.tables[tableid]) {
			throw new Error(
				"Can not create table '" +
					tableid +
					"', because it already exists in the database '" +
					db.databaseid +
					"'"
			);
		}

		var table = (db.tables[tableid] = new alasql.Table()); // TODO Can use special object?
		try {
			defineTable.call(this, table, databaseid, ref.databaseid);
		} catch (err) {
			// A CREATE TABLE that fails leaves no table (#3297)
			delete db.tables[tableid];
			throw err;
		}
		for (var indexid in table.inddefs) {
			db.indices[indexid] = tableid;
		}
		// The schema changed, so statements in the statement cache must be compiled again
		schemaChanged(db);

		if (db.engineid) {
			return alasql.engines[db.engineid].createTable(ref.databaseid, tableid, this.ifnotexists, cb);
		}

		addWriteMethods(table, databaseid, params);

		var res;

		if (!alasql.options.nocount) {
			res = 1;
		}

		if (cb) res = cb(res);
		return res;
	};

	// The columns and rules of CREATE TABLE. The table is in the database before this runs, as a
	// foreign key can name its own table
	function defineTable(table, databaseid, viewDatabaseid) {
		var tableid = this.table.tableid;
		var columns = this.columns;
		var constraints = this.constraints || [];
		var columnids = (columns || []).map(function (col) {
			return col.columnid;
		});

		// If this is a class
		if (this.class) {
			table.isclass = true;
		}

		// Each rule is added to the schema and built at once, in the order of the definition
		var schema = startSchema(table, tableid);
		var build = function () {
			compileTableRules(table, alasql, internal);
		};

		var defaults = [];
		var onupdate = [];
		if (columns) {
			columns.forEach(function (col) {
				var dbtypeid = col.dbtypeid;
				if (!alasql.fn[dbtypeid]) {
					dbtypeid = dbtypeid.toUpperCase();
				}

				// Process SERIAL data type like Postgress
				if (['SERIAL', 'SMALLSERIAL', 'BIGSERIAL'].indexOf(dbtypeid) > -1) {
					col.identity = {value: 1, step: 1};
				}

				var newcol = {
					columnid: col.columnid,
					dbtypeid: dbtypeid,
					dbsize: col.dbsize, // Fixed issue #150
					dbprecision: col.dbprecision, // Fixed issue #150
					notnull: col.notnull,
					identity: col.identity,
				};
				if (col.identity) {
					schema.identity.push({
						columnid: col.columnid,
						seed: +col.identity.value,
						step: +col.identity.step,
					});
					build();
				}
				if (col.check) {
					schema.checks.push({
						order: checkOrder(schema),
						name: undefined,
						expression: quotedColumns(col.check.expression, columnids),
						column: col.columnid,
					});
					build();
				}

				if (col.default) {
					defaults.push({columnid: col.columnid, expression: col.default});
				}

				if (col.primarykey) {
					schema.pk = {columns: [col.columnid], prefixes: [undefined], name: undefined};
					build();
				}

				if (col.unique) {
					schema.uniques.push({
						columns: [col.columnid],
						expressions: null,
						name: undefined,
						column: col.columnid,
					});
					build();
				}

				if (col.foreignkey) {
					var fk = col.foreignkey.table;
					// The check uses the named column when the referenced table has it (#3153),
					// otherwise the primary key of that table, as in 4.x (#1846)
					var fkcolumnid = col.foreignkey.columnid;
					var fkdb = internal.bind.table(fk, databaseid).db;
					var fktable = fkdb.tables[fk.tableid];
					var hasColumn =
						typeof fkcolumnid !== 'undefined' &&
						!!fktable.xcolumns &&
						Object.prototype.hasOwnProperty.call(fktable.xcolumns, fkcolumnid);
					if (!hasColumn && fktable.pk && fktable.pk.columns && fktable.pk.columns.length > 0) {
						fkcolumnid = fktable.pk.columns[0];
					} else if (typeof fkcolumnid === 'undefined') {
						throw new Error('FOREIGN KEY allowed only to tables with PRIMARY KEYs');
					}
					// Store foreignkey property in column for later access
					newcol.foreignkey = {
						tableid: fk.tableid,
						columnid: fkcolumnid,
					};
					schema.foreignKeys.push({
						order: checkOrder(schema),
						columns: [col.columnid],
						table: {databaseid: fk.databaseid || databaseid, tableid: fk.tableid},
						refColumns: [fkcolumnid],
						name: undefined,
						column: col.columnid,
					});
					build();
				}

				if (col.onupdate) {
					onupdate.push({columnid: col.columnid, expression: col.onupdate});
				}

				table.columns.push(newcol);
				table.xcolumns[newcol.columnid] = newcol;
				addSchemaColumn(table, newcol);
			});
		}
		schema.defaults = defaults;
		schema.onupdate = onupdate;
		build();

		constraints.forEach(function (con) {
			if (con.type === 'PRIMARY KEY') {
				if (table.pk) {
					throw new Error('Primary key already exists');
				}
				schema.pk = {columns: con.columns, prefixes: con.prefixes, name: con.constraintid};
				build();
				// Mark columns with primarykey property
				table.pk.columns.forEach(function (columnid) {
					if (table.xcolumns[columnid]) {
						table.xcolumns[columnid].primarykey = true;
					}
				});
			} else if (con.type === 'CHECK') {
				schema.checks.push({
					order: checkOrder(schema),
					name: con.constraintid,
					expression: quotedColumns(con.expression, columnids),
				});
				build();
			} else if (con.type === 'UNIQUE') {
				schema.uniques.push({
					columns: con.columns.map(function (expr) {
						return expr.expression instanceof yy.Column ? expr.expression.columnid : null;
					}),
					expressions: con.columns,
					name: con.constraintid,
				});
				build();
			} else if (con.type === 'INDEX') {
				// Register the index the way CREATE INDEX does, so INSERT keeps it up to date
				var rightfns = con.columns
					.map(function (columnid, i) {
						var prefix = con.prefixes && con.prefixes[i];
						if (prefix === undefined) {
							return new yy.Column({columnid: columnid}).toJS('r', '');
						}
						return columnPrefixToJS(columnid, prefix);
					})
					.join("+'`'+");
				var hh = hash(rightfns);
				table.inddefs[con.indexid] = {rightfns: rightfns, hh: hh};
				table.indices[hh] = {};
			} else if (con.type === 'FOREIGN KEY') {
				var fk = con.fktable;
				if (con.fkcolumns && con.fkcolumns.length > 0) {
					//Composite foreign keys
					fk.fkcolumns = con.fkcolumns;
				}
				var fkdb = internal.bind.table(fk, databaseid).db;
				var fktable = fkdb.tables[fk.tableid];
				if (typeof fk.fkcolumns === 'undefined') {
					if (!fktable.pk) {
						throw new Error('FOREIGN KEY allowed only to tables with PRIMARY KEYs');
					}
					//Composite foreign keys
					fk.fkcolumns = fktable.pk.columns;
				}
				fk.columns = con.columns;

				if (fk.fkcolumns.length > fk.columns.length) {
					throw new Error('Invalid foreign key on table ' + tableid);
				}

				// Mark columns with foreignkey property
				fk.columns.forEach(function (columnid, i) {
					if (table.xcolumns[columnid]) {
						table.xcolumns[columnid].foreignkey = {
							tableid: fk.tableid,
							columnid: fk.fkcolumns[i],
							constraintid: con.constraintid,
						};
					}
				});

				schema.foreignKeys.push({
					order: checkOrder(schema),
					columns: fk.columns,
					table: {databaseid: fk.databaseid || databaseid, tableid: fk.tableid},
					refColumns: fk.fkcolumns,
					name: con.constraintid,
				});
				build();
			}
		});

		if (this.view && this.viewcolumns) {
			var self = this;
			this.viewcolumns.forEach(function (vcol, idx) {
				self.select.columns[idx].as = vcol.columnid;
			});
		}

		//Used in 420from queryfn when table.view = true!
		if (this.view && this.select) {
			table.view = true;
			// Store the uncompiled select statement and databaseid for lazy compilation
			table.viewSelect = this.select;
			table.viewDatabaseid = viewDatabaseid;
		}
	}

	// table.insert, table.update and table.delete of a memory table
	function addWriteMethods(table, databaseid, params) {
		startKeyIndexes(table);

		table.insert = function (r, orreplace, ignore) {
			var oldinserted = alasql.inserted;
			alasql.inserted = [r];

			var table = this;

			// orreplace and ignore are mutually exclusive - orreplace takes precedence
			if (orreplace && ignore) {
				ignore = false;
			}

			/*
		// IDENTINY or AUTO_INCREMENT
		// if(table.identities && table.identities.length>0) {
		// 	table.identities.forEach(function(ident){
		// 		r[ident.columnid] = ident.value;
		// 	});
		// }
*/
			// Trigger prevent functionality
			var prevent = false;
			for (var tr in table.beforeinsert) {
				var trigger = table.beforeinsert[tr];
				if (trigger) {
					if (alasql.executeTrigger(trigger, databaseid, r) === false) {
						prevent = prevent || true;
					}
				}
			}
			if (prevent) return;

			// Trigger prevent functionality
			var escape = false;
			for (tr in table.insteadofinsert) {
				escape = true;
				trigger = table.insteadofinsert[tr];
				if (trigger) {
					alasql.executeTrigger(trigger, databaseid, r);
				}
			}
			if (escape) return;

			//console.log(262,r);
			//console.log(263,table.identities)
			for (var columnid in table.identities) {
				var ident = table.identities[columnid];
				//			console.log(ident);
				// Only auto-assign identity value if not explicitly provided or if NULL
				if (typeof r[columnid] === 'undefined' || r[columnid] === null) {
					r[columnid] = ident.value;
				}
				//			console.log(ident);
			}
			//console.log(270,r);

			checkRow(table, r, {}, alasql);
			syncKeyIndexes(table);

			var toreplace;
			if (orreplace) {
				toreplace = rowToReplace(table, r);
			} else {
				var conflict = keyConflict(table, r);
				if (conflict && ignore) {
					alasql.inserted = oldinserted;
					return false; // Silently skip insertion and indicate it was skipped
				}
				if (conflict) throw new Error(alreadyExists[conflict.kind]);
			}

			if (toreplace) {
				// Do UPDATE!!!
				//			console.log();
				table.update(
					function (t) {
						for (var f in r) setOwn(t, f, r[f]);
					},
					table.data.indexOf(toreplace),
					params
				);
			} else {
				table.data.push(r);

				// Final change before insert

				// Update indices

				for (var columnid in table.identities) {
					var ident = table.identities[columnid];
					//			console.log(ident);
					// Only increment if we used the auto-generated value
					// If user provided explicit value >= current counter, update counter
					if (
						typeof r[columnid] !== 'undefined' &&
						r[columnid] !== null &&
						+r[columnid] >= ident.value
					) {
						ident.value = +r[columnid] + ident.step;
					} else {
						ident.value += ident.step;
					}
					//			console.log(ident);
				}

				indexRow(table, r);

				// Update regular indices (non-unique)
				if (table.inddefs) {
					for (var indexid in table.inddefs) {
						var indexdef = table.inddefs[indexid];
						var hh = indexdef.hh;
						if (table.indices[hh]) {
							var addr = new Function('r,params,alasql', 'return ' + indexdef.rightfns)(
								r,
								params,
								alasql
							);
							if (!table.indices[hh][addr]) {
								table.indices[hh][addr] = [];
							}
							table.indices[hh][addr].push(r);
						}
					}
				}
			}

			// Trigger prevent functionality
			for (var tr in table.afterinsert) {
				var trigger = table.afterinsert[tr];
				if (trigger) {
					alasql.executeTrigger(trigger, databaseid, r);
				}
			}
			alasql.inserted = oldinserted;
		};

		table.delete = function (index) {
			var table = this;
			var r = table.data[index];

			// Prevent trigger
			var prevent = false;
			for (var tr in table.beforedelete) {
				var trigger = table.beforedelete[tr];
				if (trigger) {
					if (alasql.executeTrigger(trigger, databaseid, r) === false) {
						prevent = prevent || true;
					}
				}
			}
			if (prevent) return false;

			// Trigger prevent functionality
			var escape = false;
			for (var tr in table.insteadofdelete) {
				escape = true;
				var trigger = table.insteadofdelete[tr];
				if (trigger) {
					alasql.executeTrigger(trigger, databaseid, r);
				}
			}
			if (escape) return;

			syncKeyIndexes(table);
			unindexRow(table, r);
		};

		table.deleteall = function () {
			this.data.length = 0;
			rebuildKeyIndexes(this);
		};

		table.update = function (assignfn, i, params) {
			var table = this;
			// TODO: Analyze the speed
			var r = cloneDeep(this.data[i]);

			syncKeyIndexes(table);
			var keys = keysBeforeUpdate(table, r, params);

			assignfn(r, params, alasql);

			// Prevent trigger
			var prevent = false;
			for (var tr in table.beforeupdate) {
				var trigger = table.beforeupdate[tr];
				if (trigger) {
					if (alasql.executeTrigger(trigger, databaseid, this.data[i], r) === false) {
						prevent = prevent || true;
					}
				}
			}
			if (prevent) return false;

			// Trigger prevent functionality
			var escape = false;
			for (var tr in table.insteadofupdate) {
				escape = true;
				var trigger = table.insteadofupdate[tr];
				if (trigger) {
					alasql.executeTrigger(trigger, databaseid, this.data[i], r);
				}
			}
			if (escape) return;

			checkRow(table, r, params, alasql);

			if (!keysAfterUpdate(table, r, keys)) throw new Error('Record already exists');
			reindexRow(table, r);

			this.data[i] = r;

			// Trigger prevent functionality
			for (var tr in table.afterupdate) {
				var trigger = table.afterupdate[tr];
				if (trigger) {
					alasql.executeTrigger(trigger, databaseid, this.data[i], r);
				}
			}
		};
	}

	internal.indexColumnToJS = indexColumnToJS;
}
