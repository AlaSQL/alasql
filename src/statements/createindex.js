import {hash} from '../utils/helpers.js';
import {addUniqueIndex} from './tablerules.js';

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

		var rightfns = this.columns
			.map(function (expr) {
				return indexColumnToJS(expr.expression, table);
			})
			.join("+'`'+");
		var rightfn = new Function('r,params,alasql', 'var y;return ' + rightfns);

		// Index the rows first, so that a duplicate leaves the table as it was
		var uniq = {};
		if (this.unique) {
			for (var i = 0, ilen = table.data.length; i < ilen; i++) {
				var addr = rightfn(table.data[i], params, alasql);
				if (typeof uniq[addr] !== 'undefined') {
					throw new Error('Cannot create unique index with duplicate values');
				}
				uniq[addr] = table.data[i];
			}
		}

		db.indices[indexid] = tableid;
		// The schema changed, so statements in the statement cache must be compiled again
		schemaChanged(db);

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

			table.uniqs[uniqueConstraint.hh] = uniq;
		} else {
			var hh = hash(rightfns);
			table.inddefs[indexid] = {rightfns: rightfns, hh: hh};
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
