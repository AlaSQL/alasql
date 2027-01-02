import {hash} from '../utils/helpers.js';
import {addUniqueIndex, readsColumn} from './tablerules.js';

export default function install(alasql, internal) {
	var schemaChanged = internal.schemaChanged;
	var yy = alasql.yy;
	var indexColumnToJS = internal.indexColumnToJS;
	/*
//
// CREATE TABLE for Alasql.js
// Date: 03.11.2014
// (c) 2014, Andrey Gershun
//
*/

	yy.CreateIndex = function (params) {
		return Object.assign(this, params);
	};
	yy.CreateIndex.prototype.toString = function () {
		var s = 'CREATE';
		if (this.unique) s += ' UNIQUE';
		s +=
			' INDEX ' +
			(this.ifnotexists ? 'IF NOT EXISTS ' : '') +
			this.indexid +
			' ON ' +
			this.table.toString();
		s += '(' + this.columns.toString() + ')';
		return s;
	};

	// CREATE TABLE
	yy.CreateIndex.prototype.execute = function (databaseid, params, cb) {
		//	var self = this;
		var db = internal.bind.table(this.table, databaseid).db;
		var tableid = this.table.tableid;
		var table = db.tables[tableid];
		var indexid = this.indexid;
		if (this.ifnotexists && db.indices[indexid]) {
			return cb ? cb(0) : 0;
		}
		db.indices[indexid] = tableid;
		// The schema changed, so statements in the statement cache must be compiled again
		schemaChanged(db);

		var rightfns = this.columns
			.map(function (expr) {
				return indexColumnToJS(expr.expression, table);
			})
			.join("+'`'+");

		if (this.unique) {
			addUniqueIndex(
				table,
				{
					columns: this.columns.map(function (expr) {
						return expr.expression instanceof yy.Column ? expr.expression.columnid : null;
					}),
					expressions: this.columns,
					name: indexid,
					index: true,
				},
				alasql,
				internal
			);
			var uniqueConstraint = table.uk[table.uk.length - 1];

			// Store in uniqdefs for reference
			table.uniqdefs[indexid] = {
				rightfns: rightfns,
				hh: uniqueConstraint.hh,
			};

			// Initialize the unique index
			table.uniqs[uniqueConstraint.hh] = {};

			// Populate existing data and check for duplicates.
			// 4.x: a duplicate stops it, and the key stays with the rows before it (v5.0.0, #3295)
			if (table.data.length > 0) {
				for (var i = 0, ilen = table.data.length; i < ilen; i++) {
					var addr = uniqueConstraint.onrightfn(table.data[i], params);
					if (typeof table.uniqs[uniqueConstraint.hh][addr] !== 'undefined') {
						throw new Error('Cannot create unique index with duplicate values');
					}
					table.uniqs[uniqueConstraint.hh][addr] = table.data[i];
				}
			}
		} else {
			var rightfn = new Function('r,params,alasql', 'var y;return ' + rightfns);
			var hh = hash(rightfns);
			// DROP COLUMN reads which columns the index uses
			var indexed = Object.keys(table.xcolumns || {}).filter(columnid =>
				this.columns.some(expr => readsColumn(expr.expression, columnid, yy))
			);
			table.inddefs[indexid] = {rightfns: rightfns, hh: hh, columns: indexed};
			table.indices[hh] = {};

			var ix = (table.indices[hh] = {});
			if (table.data.length > 0) {
				for (var i = 0, ilen = table.data.length; i < ilen; i++) {
					var addr = rightfn(table.data[i], params, alasql);
					if (!ix[addr]) {
						ix[addr] = [];
					}
					ix[addr].push(table.data[i]);
				}
			}
		}
		var res = 1;
		if (cb) res = cb(res);
		return res;
	};

	yy.Reindex = function (params) {
		return Object.assign(this, params);
	};
	yy.Reindex.prototype.toString = function () {
		var s = 'REINDEX ' + this.indexid;
		return s;
	};

	// CREATE TABLE
	yy.Reindex.prototype.execute = function (databaseid, params, cb) {
		//	var self = this;
		var db = alasql.databases[databaseid];
		var indexid = this.indexid;
		//	console.log(db.indices);
		var tableid = db.indices[indexid];
		var table = db.tables[tableid];
		table.indexColumns();
		var res = 1;
		if (cb) res = cb(res);
		return res;
	};
}
