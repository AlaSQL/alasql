export default function install(alasql, internal) {
	var yy = alasql.yy;

	// The open transaction of each in-memory database: the rows BEGIN TRANSACTION found.
	// A storage engine keeps its own.
	const open = new WeakMap();
	/*
//
// Commit for Alasql.js
// Date: 01.12.2014
// (c) 2014, Andrey Gershun
//
*/
	yy.BeginTransaction = function (params) {
		return Object.assign(this, params);
	};
	yy.BeginTransaction.prototype.toString = function () {
		return 'BEGIN TRANSACTION';
	};

	yy.BeginTransaction.prototype.execute = function (databaseid, params, cb) {
		var res = 1;
		if (alasql.databases[databaseid].engineid) {
			return alasql.engines[alasql.databases[alasql.useid].engineid].begin(databaseid, cb);
		}
		// A BEGIN inside a transaction starts a new one, and what was written so far stays
		var db = alasql.databases[databaseid];
		open.set(db, internal.keepRows(db));
		if (cb) res = cb(res);
		return res;
	};

	yy.CommitTransaction = function (params) {
		return Object.assign(this, params);
	};
	yy.CommitTransaction.prototype.toString = function () {
		return 'COMMIT TRANSACTION';
	};

	yy.CommitTransaction.prototype.execute = function (databaseid, params, cb) {
		var res = 1;
		if (alasql.databases[databaseid].engineid) {
			return alasql.engines[alasql.databases[alasql.useid].engineid].commit(databaseid, cb);
		}
		open.delete(alasql.databases[databaseid]);
		if (cb) res = cb(res);
		return res;
	};

	yy.RollbackTransaction = function (params) {
		return Object.assign(this, params);
	};
	yy.RollbackTransaction.prototype.toString = function () {
		return 'ROLLBACK TRANSACTION';
	};

	yy.RollbackTransaction.prototype.execute = function (databaseid, params, cb) {
		var res = 1;
		if (alasql.databases[databaseid].engineid) {
			return alasql.engines[alasql.databases[databaseid].engineid].rollback(databaseid, cb);
		}
		// Without a BEGIN TRANSACTION there is nothing to bring back
		var db = alasql.databases[databaseid];
		var kept = open.get(db);
		if (kept) {
			open.delete(db);
			internal.restoreRows(db, kept);
		}
		if (cb) res = cb(res);
		return res;
	};
}
