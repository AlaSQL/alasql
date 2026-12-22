import {cloneDeep, hash, setOwn} from '../utils/helpers.js';
import {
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
	// Whether the referenced table has a row with the key values in rr. In a table with a primary
	// key, the index of the key with the named columns is used. Otherwise the named columns are
	// searched, as SQL-92 allows a foreign key to a UNIQUE column (#2779, #3153)
	function foreignKeyExists(fktable, rr) {
		var columnids = Object.keys(rr);
		var hasPk = fktable.pk && fktable.pk.columns && fktable.pk.columns.length > 0;
		var key =
			hasPk &&
			[fktable.pk].concat(fktable.uk || []).find(function (key) {
				return (
					key.columns.length === columnids.length &&
					// the columns of UNIQUE (a, b) are expressions
					key.columns.every(col =>
						columnids.includes(col.expression ? col.expression.columnid : col)
					)
				);
			});
		if (key) {
			// The key can hold only a prefix of the values, so compare the whole values (#2883)
			var parent = fktable.uniqs[key.hh][key.onrightfn(rr)];
			var found =
				!!parent &&
				columnids.every(function (columnid) {
					return String(parent[columnid]) === String(rr[columnid]);
				});
			if (found || key === fktable.pk) return found;
		}
		return fktable.data.some(function (row) {
			return columnids.every(function (columnid) {
				return row[columnid] != null && String(row[columnid]) === String(rr[columnid]);
			});
		});
	}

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
 JS for a column of an index, or with a prefix length for its first `prefix` characters,
 as in MySQL's a(N) (#406)
 */
	function columnPrefixToJS(columnid, prefix) {
		var col = 'r[' + JSON.stringify(columnid) + ']';
		if (prefix === undefined) {
			return col;
		}
		return '(' + col + '==null?' + col + ':String(' + col + ').substr(0,' + prefix + '))';
	}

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

		var columns = this.columns;
		var constraints = this.constraints || [];
		var columnids = (columns || []).map(function (col) {
			return col.columnid;
		});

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
		// The schema changed, so statements in the statement cache must be compiled again
		schemaChanged(db);
		// If this is a class
		if (this.class) {
			table.isclass = true;
		}

		var ss = []; // DEFAULT function components
		var uss = []; // ON UPDATE function components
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
					table.identities[col.columnid] = {
						value: +col.identity.value,
						step: +col.identity.step,
					};
				}
				if (col.check) {
					table.checks.push({
						id: col.check.constrantid,
						fn: new Function(
							'r,params,alasql',
							'var y;return ' + quotedColumns(col.check.expression, columnids).toJS('r', '')
						),
					});
				}

				if (col.default) {
					ss.push(JSON.stringify('' + col.columnid) + ':' + col.default.toJS('r', ''));
				}

				// Check for primary key
				if (col.primarykey) {
					var pk = (table.pk = {});
					pk.columns = [col.columnid];
					pk.onrightfns = `r[${JSON.stringify(col.columnid)}]`;
					pk.onrightfn = new Function('r', 'var y;return ' + pk.onrightfns);
					pk.hh = hash(pk.onrightfns);
					table.uniqs[pk.hh] = {};
				}

				// UNIQUE clause
				if (col.unique) {
					var uk = {};
					table.uk = table.uk || [];
					table.uk.push(uk);
					uk.columns = [col.columnid];
					uk.onrightfns = `r[${JSON.stringify(col.columnid)}]`;
					uk.onrightfn = new Function('r', 'var y;return ' + uk.onrightfns);
					uk.hh = hash(uk.onrightfns);
					table.uniqs[uk.hh] = {};
				}

				// UNIQUE clause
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
					var fkfn = function (r) {
						var rr = {};
						var val = r[col.columnid];
						// Only check foreign key if value is not null, undefined, or NaN
						if (val != null && !(typeof val === 'number' && isNaN(val))) {
							rr[fkcolumnid] = val;
							// Get the table when checking, as storage engines can replace the table object
							var fkdb = internal.bind.table(fk, databaseid).db;
							var fktable = fkdb.tables[fk.tableid];
							if (!foreignKeyExists(fktable, rr)) {
								throw new Error(
									'Foreign key "' + val + '" not found in table "' + fk.tableid + '"'
								);
							}
						}
						return true;
					};
					table.checks.push({fn: fkfn, fk: true});
				}

				if (col.onupdate) {
					uss.push(`r[${JSON.stringify(col.columnid)}]=` + col.onupdate.toJS('r', ''));
				}

				table.columns.push(newcol);
				table.xcolumns[newcol.columnid] = newcol;
			});
		}
		table.defaultfns = ss.join(',');
		table.onupdatefns = uss.join(';');

		constraints.forEach(function (con) {
			var checkfn;

			if (con.type === 'PRIMARY KEY') {
				if (table.pk) {
					throw new Error('Primary key already exists');
				}
				var pk = (table.pk = {});
				pk.columns = con.columns;
				pk.onrightfns = pk.columns
					.map(function (columnid, i) {
						return columnPrefixToJS(columnid, con.prefixes && con.prefixes[i]);
					})
					.join("+'`'+");
				pk.onrightfn = new Function('r', 'var y;return ' + pk.onrightfns);
				pk.hh = hash(pk.onrightfns);
				table.uniqs[pk.hh] = {};
				// Mark columns with primarykey property
				pk.columns.forEach(function (columnid) {
					if (table.xcolumns[columnid]) {
						table.xcolumns[columnid].primarykey = true;
					}
				});
			} else if (con.type === 'CHECK') {
				checkfn = new Function(
					'r,params,alasql',
					'var y;return ' + quotedColumns(con.expression, columnids).toJS('r', '')
				);
			} else if (con.type === 'UNIQUE') {
				var uk = {};
				table.uk = table.uk || [];
				table.uk.push(uk);
				uk.columns = con.columns;
				uk.onrightfns = uk.columns
					.map(function (expr) {
						return indexColumnToJS(expr.expression, table);
					})
					.join("+'`'+");
				// The key can call functions that compile to alasql.*, as UNIQUE (ROUND(a)) does (#2876)
				var ukfn = new Function('r,params,alasql', 'var y;return ' + uk.onrightfns);
				uk.onrightfn = function (r, params) {
					return ukfn(r, params, alasql);
				};
				uk.hh = hash(uk.onrightfns);
				table.uniqs[uk.hh] = {};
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
				db.indices[con.indexid] = tableid;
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

				checkfn = function (r) {
					var rr = {};

					//Composite foreign keys
					fk.fkcolumns.forEach(function (colFk, i) {
						var val = r[fk.columns[i]];
						// Only include non-null, non-undefined, non-NaN values
						if (val != null && !(typeof val === 'number' && isNaN(val))) {
							rr[colFk] = val;
						}
					});

					if (Object.keys(rr).length === 0) {
						//all values of foreign key was null
						return true;
					}
					if (Object.keys(rr).length !== fk.columns.length) {
						throw new Error('Invalid foreign key on table ' + tableid);
					}
					//reset fkTable as we need an up to date uniqs
					var fkdb = internal.bind.table(fk, databaseid).db;
					var fktable = fkdb.tables[fk.tableid];
					if (!foreignKeyExists(fktable, rr)) {
						var keyValues = fk.columns.map(function (col) {
							return r[col];
						});
						throw new Error(
							'Foreign key "' + keyValues.join(', ') + '" not found in table "' + fk.tableid + '"'
						);
					}
					return true;
				};
			}
			if (checkfn) {
				table.checks.push({
					fn: checkfn,
					id: con.constraintid,
					fk: con.type === 'FOREIGN KEY',
				});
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
			table.viewDatabaseid = ref.databaseid;
		}

		if (db.engineid) {
			return alasql.engines[db.engineid].createTable(ref.databaseid, tableid, this.ifnotexists, cb);
		}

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

		// Track the row of each active UPDATE, including replacements by nested
		// UPDATEs. A DELETE can shift an unrelated row into the same slot (#3287).
		const updating = [];
		table.update = function (assignfn, i, params) {
			const current = {row: this.data[i], replacement: null};
			updating.push(current);
			try {
				return updateRow(this, assignfn, i, params, current);
			} finally {
				updating.pop();
			}
		};

		function updateRow(table, assignfn, i, params, current) {
			var r = cloneDeep(current.row);

			syncKeyIndexes(table);
			var keys = keysBeforeUpdate(table, r, params, current);

			assignfn(r, params, alasql);

			// Prevent trigger
			var prevent = false;
			for (var tr in table.beforeupdate) {
				var trigger = table.beforeupdate[tr];
				if (trigger) {
					if (alasql.executeTrigger(trigger, databaseid, table.data[i], r) === false) {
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
					alasql.executeTrigger(trigger, databaseid, table.data[i], r);
				}
			}
			if (escape) return;

			checkRow(table, r, params, alasql);

			if (table.data[i] !== current.row && (table.pk || (table.uk && table.uk.length))) {
				throw new Error('Row moved or removed during UPDATE');
			}
			if (!keysAfterUpdate(table, r, keys, current)) throw new Error('Record already exists');
			if (keys.length && table.data[i] !== current.row)
				throw new Error('Row moved or removed during UPDATE');
			reindexRow(table, r, keys);

			table.data[i] = r;
			// Only an UPDATE of this same row changes what an outer UPDATE replaces.
			for (let j = 0; j < updating.length - 1; j++) {
				if (updating[j].row === current.row) {
					updating[j].row = r;
					updating[j].replacement = keys;
				}
			}

			// Trigger prevent functionality
			for (var tr in table.afterupdate) {
				var trigger = table.afterupdate[tr];
				if (trigger) {
					alasql.executeTrigger(trigger, databaseid, table.data[i], r);
				}
			}
		}

		var res;

		if (!alasql.options.nocount) {
			res = 1;
		}

		if (cb) res = cb(res);
		return res;
	};

	internal.indexColumnToJS = indexColumnToJS;
}
