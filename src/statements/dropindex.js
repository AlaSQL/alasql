import {removeUniqueIndex} from './tablerules.js';

export default function install(alasql, internal) {
	var yy = alasql.yy;
	/*
//
// DROP TABLE for Alasql.js
// Date: 03.11.2014
// (c) 2014, Andrey Gershun
//
*/

	yy.DropIndex = function (params) {
		return Object.assign(this, params);
	};
	yy.DropIndex.prototype.toString = function () {
		return 'DROP INDEX ' + (this.ifexists ? 'IF EXISTS ' : '') + this.indexid;
	};

	yy.DropIndex.prototype.compile = function (db) {
		var indexid = this.indexid;
		var ifexists = this.ifexists;
		return function () {
			var database = alasql.databases[db];
			var tableid = database.indices[indexid];
			if (!tableid) return ifexists ? 0 : 1;

			var table = database.tables[tableid];
			if (table && table.uniqdefs[indexid]) {
				removeUniqueIndex(table, indexid);
			} else if (table && table.inddefs[indexid]) {
				var hh = table.inddefs[indexid].hh;
				delete table.inddefs[indexid];
				if (!Object.values(table.inddefs).some(def => def.hh === hh)) delete table.indices[hh];
			}
			delete database.indices[indexid];
			internal.schemaChanged(database);
			return 1;
		};
	};
}
