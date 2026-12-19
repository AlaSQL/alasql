import {cloneDeep, hash, setOwn} from '../utils/helpers.js';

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
	function keyColumnids(key) {
		return key.columns.map(function (col) {
			var expr = col && col.expression ? col.expression : col;
			if (typeof expr === 'string') return expr;
			if (expr instanceof yy.StringValue && expr.doubleQuoted) return expr.value;
			return expr && expr.columnid;
		});
	}

	function sameColumns(key, columnids) {
		var columns = keyColumnids(key);
		return (
			columns.length === columnids.length &&
			columns.every(function (columnid) {
				return columnids.includes(columnid);
			})
		);
	}

	function findReferencedKey(fktable, columnids) {
		var pk = fktable.pk;
		if (pk && pk.columns && pk.columns.length > 0 && sameColumns(pk, columnids)) {
			return pk;
		}
		return (fktable.uk || []).find(function (key) {
			return sameColumns(key, columnids);
		});
	}

	function foreignKeyExistsInRows(fktable, columnids, values) {
		return fktable.data.some(function (row) {
			return columnids.every(function (columnid) {
				return row[columnid] != null && String(row[columnid]) === String(values[columnid]);
			});
		});
	}

	// Rebuild one key index from the current rows. If they hold duplicate keys, the last one wins.
	function rebuildKeyIndex(table, key) {
		var index = (table.uniqs[key.hh] = {});
		table.data.forEach(function (row) {
			index[key.onrightfn(row)] = row;
		});
	}

	var keyIndexStates = new WeakMap();

	function rememberKeyIndexes(table) {
		keyIndexStates.set(table, {data: table.data, length: table.data.length});
	}

	// table.data can be replaced from outside (alasql.tables.t.data = rows), and rows can be
	// pushed into it, which leaves the key indexes describing the old rows.
	function syncKeyIndexes(table) {
		var state = keyIndexStates.get(table);
		if (state && state.data === table.data && state.length === table.data.length) {
			return;
		}
		if (table.pk) rebuildKeyIndex(table, table.pk);
		(table.uk || []).forEach(function (uk) {
			rebuildKeyIndex(table, uk);
		});
		rememberKeyIndexes(table);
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
		var foreignKeyRules = [];

		function registerForeignKey(
			childColumnids,
			fk,
			namedColumnids,
			referencedColumnids,
			constraintid
		) {
			var fkref = internal.bind.table(fk, databaseid);
			var fktable = fkref.db && fkref.db.tables ? fkref.db.tables[fk.tableid] : undefined;
			table.schema = table.schema || {};
			table.schema.foreignKeys = table.schema.foreignKeys || [];
			var foreignKey = {
				columns: childColumnids.slice(),
				table: {databaseid: fkref.databaseid, tableid: fk.tableid},
				refColumns: namedColumnids ? namedColumnids.slice() : null,
				name: constraintid,
				key: null,
			};
			table.schema.foreignKeys.push(foreignKey);
			var rule = {
				foreignKey: foreignKey,
				fk: fk,
				fktable: fktable,
				fkuniqs: fktable && fktable.uniqs,
				childColumnids: childColumnids,
				referencedColumnids: referencedColumnids,
				keyColumnids: null,
			};
			foreignKeyRules.push(rule);
			return rule;
		}

		function resolveForeignKey(rule) {
			rule.foreignKey.key = findReferencedKey(rule.fktable, rule.referencedColumnids) || null;
			rule.keyColumnids = rule.foreignKey.key ? keyColumnids(rule.foreignKey.key) : null;
		}

		function checkForeignKey(rule, r) {
			var values = {};
			rule.referencedColumnids.forEach(function (colFk, i) {
				var val = r[rule.childColumnids[i]];
				// Only include non-null, non-undefined, non-NaN values
				if (val != null && !(typeof val === 'number' && isNaN(val))) {
					values[colFk] = val;
				}
			});

			if (Object.keys(values).length === 0) {
				//all values of foreign key was null
				return true;
			}
			if (Object.keys(values).length !== rule.childColumnids.length) {
				throw new Error('Invalid foreign key on table ' + tableid);
			}

			if (!rule.fktable) {
				var fkdb = internal.bind.table(rule.fk, databaseid).db;
				rule.fktable = fkdb && fkdb.tables ? fkdb.tables[rule.foreignKey.table.tableid] : undefined;
				rule.fkuniqs = rule.fktable && rule.fktable.uniqs;
				if (rule.fktable) resolveForeignKey(rule);
			}

			var key = rule.foreignKey.key;
			var found;
			if (key) {
				var rr = {};
				rule.keyColumnids.forEach(function (columnid) {
					rr[columnid] = values[columnid];
				});
				syncKeyIndexes(rule.fktable);
				// The key can hold only a prefix of the values, so compare the whole values (#2883)
				var parent = rule.fkuniqs[key.hh][key.onrightfn(rr)];
				found =
					!!parent &&
					rule.keyColumnids.every(function (columnid) {
						return String(parent[columnid]) === String(rr[columnid]);
					});
			} else {
				found = foreignKeyExistsInRows(rule.fktable, rule.referencedColumnids, values);
			}

			if (!found) {
				var keyValues = rule.childColumnids.map(function (col) {
					return r[col];
				});
				throw new Error(
					'Foreign key "' +
						keyValues.join(', ') +
						'" not found in table "' +
						rule.foreignKey.table.tableid +
						'"'
				);
			}
			return true;
		}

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

				// FOREIGN KEY clause
				if (col.foreignkey) {
					var fk = col.foreignkey.table;
					// The check uses the named column when the referenced table has it (#3153),
					// otherwise the primary key of that table, as in 4.x (#1846)
					var fkcolumnid = col.foreignkey.columnid;
					var namedColumnids = typeof fkcolumnid === 'undefined' ? null : [fkcolumnid];
					var fkdb = internal.bind.table(fk, databaseid).db;
					var fktable = fkdb && fkdb.tables ? fkdb.tables[fk.tableid] : undefined;
					var hasColumn =
						typeof fkcolumnid !== 'undefined' &&
						!!fktable &&
						!!fktable.xcolumns &&
						Object.prototype.hasOwnProperty.call(fktable.xcolumns, fkcolumnid);
					if (
						!hasColumn &&
						fktable &&
						fktable.pk &&
						fktable.pk.columns &&
						fktable.pk.columns.length > 0
					) {
						fkcolumnid = fktable.pk.columns[0];
					} else if (typeof fkcolumnid === 'undefined') {
						throw new Error('FOREIGN KEY allowed only to tables with PRIMARY KEYs');
					}
					var rule = registerForeignKey(
						[col.columnid],
						fk,
						namedColumnids,
						[fkcolumnid],
						undefined
					);
					// Store foreignkey property in column for later access
					newcol.foreignkey = {
						tableid: fk.tableid,
						columnid: fkcolumnid,
					};
					var fkfn = function (r) {
						return checkForeignKey(rule, r);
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
				var namedColumnids = con.fkcolumns && con.fkcolumns.length > 0 ? con.fkcolumns : null;
				var fkdb = internal.bind.table(fk, databaseid).db;
				var fktable = fkdb && fkdb.tables ? fkdb.tables[fk.tableid] : undefined;
				if (!namedColumnids && (!fktable || !fktable.pk)) {
					throw new Error('FOREIGN KEY allowed only to tables with PRIMARY KEYs');
				}
				//Composite foreign keys
				var referencedColumnids = namedColumnids || fktable.pk.columns;
				var childColumnids = con.columns;

				if (referencedColumnids.length > childColumnids.length) {
					throw new Error('Invalid foreign key on table ' + tableid);
				}

				var rule = registerForeignKey(
					childColumnids,
					fk,
					namedColumnids,
					referencedColumnids,
					con.constraintid
				);

				// Mark columns with foreignkey property
				childColumnids.forEach(function (columnid, i) {
					if (table.xcolumns[columnid]) {
						table.xcolumns[columnid].foreignkey = {
							tableid: fk.tableid,
							columnid: referencedColumnids[i],
							constraintid: con.constraintid,
						};
					}
				});

				checkfn = function (r) {
					return checkForeignKey(rule, r);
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

		foreignKeyRules.forEach(function (rule) {
			if (rule.fktable) resolveForeignKey(rule);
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

		table.insert = function (r, orreplace, ignore) {
			var oldinserted = alasql.inserted;
			alasql.inserted = [r];

			var table = this;

			// orreplace and ignore are mutually exclusive - orreplace takes precedence
			if (orreplace && ignore) {
				ignore = false;
			}

			var toreplace = false; // For INSERT OR REPLACE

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

			if (table.checks && table.checks.length > 0) {
				table.checks.forEach(function (check) {
					// In SQL, CHECK constraints treat NULL (undefined) as passing
					// Only fail if the check explicitly returns false
					if (check.fn(r, {}, alasql) === false) {
						//					if(orreplace) toreplace=true; else
						throw new Error('Violation of CHECK constraint ' + (check.id || ''));
					}
				});
			}

			table.columns.forEach(function (column) {
				if (column.notnull && typeof r[column.columnid] === 'undefined') {
					throw new Error('Wrong NULL value in NOT NULL column ' + column.columnid);
				}
			});
			syncKeyIndexes(table);
			if (table.pk) {
				var pk = table.pk;
				var addr = pk.onrightfn(r);

				if (typeof table.uniqs[pk.hh][addr] !== 'undefined') {
					//console.log(pk,addr,pk.onrightfn({ono:1}));
					//console.log(r, pk.onrightfn(r), pk.onrightfns);
					if (orreplace) toreplace = table.uniqs[pk.hh][addr];
					else if (ignore) {
						alasql.inserted = oldinserted;
						return false; // Silently skip insertion and indicate it was skipped
					} else
						throw new Error('Cannot insert record, because it already exists in primary key index');
				}
				//			table.uniqs[pk.hh][addr]=r;
			}

			if (table.uk && table.uk.length) {
				for (var i = 0; i < table.uk.length; i++) {
					var uk = table.uk[i];
					var ukaddr = uk.onrightfn(r);
					if (typeof table.uniqs[uk.hh][ukaddr] !== 'undefined') {
						if (orreplace) {
							toreplace = table.uniqs[uk.hh][ukaddr];
						} else if (ignore) {
							alasql.inserted = oldinserted;
							return false; // Silently skip insertion and indicate it was skipped
						} else {
							throw new Error('Cannot insert record, because it already exists in unique index');
						}
					}
					//				table.uniqs[uk.hh][ukaddr]=r;
				}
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

				if (table.pk) {
					var pk = table.pk;
					var addr = pk.onrightfn(r);
					table.uniqs[pk.hh][addr] = r;
				}
				if (table.uk && table.uk.length) {
					table.uk.forEach(function (uk) {
						var ukaddr = uk.onrightfn(r);
						table.uniqs[uk.hh][ukaddr] = r;
					});
				}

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
				rememberKeyIndexes(table);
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
			if (this.pk) {
				var pk = this.pk;
				var addr = pk.onrightfn(r);
				if (typeof this.uniqs[pk.hh][addr] === 'undefined') {
					throw new Error('Something wrong with primary key index on table');
				} else {
					this.uniqs[pk.hh][addr] = undefined;
				}
			}
			if (table.uk && table.uk.length) {
				table.uk.forEach(function (uk) {
					var ukaddr = uk.onrightfn(r);
					if (typeof table.uniqs[uk.hh][ukaddr] === 'undefined') {
						throw new Error('Something wrong with unique index on table');
					}
					table.uniqs[uk.hh][ukaddr] = undefined;
				});
			}
		};

		table.deleteall = function () {
			this.data.length = 0;
			if (this.pk) {
				//						var r = this.data[i];
				this.uniqs[this.pk.hh] = {};
			}
			if (table.uk && table.uk.length) {
				table.uk.forEach(function (uk) {
					table.uniqs[uk.hh] = {};
				});
			}
			rememberKeyIndexes(this);
		};

		table.update = function (assignfn, i, params) {
			// TODO: Analyze the speed
			var r = cloneDeep(this.data[i]);

			var pk;
			// PART 1 - PRECHECK
			syncKeyIndexes(this);
			if (this.pk) {
				pk = this.pk;
				pk.pkaddr = pk.onrightfn(r, params);
				// The row may have been added to table.data without going through INSERT.
				if (typeof this.uniqs[pk.hh][pk.pkaddr] === 'undefined') {
					rebuildKeyIndex(this, pk);
				}
			}
			if (table.uk && table.uk.length) {
				table.uk.forEach(function (uk) {
					uk.ukaddr = uk.onrightfn(r);
					if (typeof table.uniqs[uk.hh][uk.ukaddr] === 'undefined') {
						rebuildKeyIndex(table, uk);
					}
				});
			}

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

			// PART 2 - POST CHECK
			if (table.checks && table.checks.length > 0) {
				table.checks.forEach(function (check) {
					// In SQL, CHECK constraints treat NULL (undefined) as passing
					// Only fail if the check explicitly returns false
					if (check.fn(r, params, alasql) === false) {
						throw new Error('Violation of CHECK constraint ' + (check.id || ''));
					}
				});
			}

			table.columns.forEach(function (column) {
				if (column.notnull && typeof r[column.columnid] === 'undefined') {
					throw new Error('Wrong NULL value in NOT NULL column ' + column.columnid);
				}
			});
			if (this.pk) {
				pk.newpkaddr = pk.onrightfn(r);
				if (typeof this.uniqs[pk.hh][pk.newpkaddr] !== 'undefined' && pk.newpkaddr !== pk.pkaddr) {
					throw new Error('Record already exists');
				}
			}

			if (table.uk && table.uk.length) {
				table.uk.forEach(function (uk) {
					uk.newukaddr = uk.onrightfn(r);
					if (
						typeof table.uniqs[uk.hh][uk.newukaddr] !== 'undefined' &&
						uk.newukaddr !== uk.ukaddr
					) {
						throw new Error('Record already exists');
					}
				});
			}

			// PART 3 UPDATE
			if (this.pk) {
				this.uniqs[pk.hh][pk.pkaddr] = undefined;
				this.uniqs[pk.hh][pk.newpkaddr] = r;
			}
			if (table.uk && table.uk.length) {
				table.uk.forEach(function (uk) {
					table.uniqs[uk.hh][uk.ukaddr] = undefined;
					table.uniqs[uk.hh][uk.newukaddr] = r;
				});
			}

			this.data[i] = r;

			// Trigger prevent functionality
			for (var tr in table.afterupdate) {
				var trigger = table.afterupdate[tr];
				if (trigger) {
					alasql.executeTrigger(trigger, databaseid, this.data[i], r);
				}
			}
		};

		var res;

		if (!alasql.options.nocount) {
			res = 1;
		}

		if (cb) res = cb(res);
		return res;
	};

	internal.indexColumnToJS = indexColumnToJS;
}
