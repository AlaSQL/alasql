export default function install(alasql) {
	/*
//
// Database class for Alasql.js
// Date: 03.11.2014
// (c) 2014, Andrey Gershun
//
*/

	// Main Database class

	/**
    @class Database
 */

	var Database = (alasql.Database = function (databaseid) {
		var self = this;
		//		self = function(a){console.log('OK',a);}
		//		self.prototype = this;

		if (self === alasql) {
			if (databaseid) {
				//			if(alasql.databases[databaseid]) {
				self = alasql.databases[databaseid];
				//			} else {
				alasql.databases[databaseid] = self;
				//			}
				if (!self) {
					throw new Error(`Database ${databaseid} not found`);
				}
			} else {
				// Create new database (or get alasql?)
				self = alasql.databases.alasql;
				// For SQL Server examples, USE tempdb
				if (alasql.options.tsql) {
					alasql.databases.tempdb = alasql.databases.alasql;
				}
				//			self = new Database(databaseid); // to call without new
			}
		}
		if (!databaseid) {
			databaseid = 'db' + alasql.databasenum++; // Random name
		}

		// Step 1
		self.databaseid = databaseid;
		alasql.databases[databaseid] = self;
		// Writing dbversion by hand is a known way to force a recompile, so a write also increases
		// alasql.schemaVersion, which alasql.compile() statements and views check (#2626)
		let dbversion = 0;
		Object.defineProperty(self, 'dbversion', {
			enumerable: true,
			configurable: true,
			get: () => dbversion,
			set: value => {
				dbversion = value;
				alasql.schemaVersion++;
			},
		});

		//Steps 2-5
		self.tables = {};
		self.views = {};
		self.triggers = {};
		self.indices = {};

		// Step 6: Objects storage
		self.objects = {};
		self.counter = 0;

		self._clearSqlCache();
		return self;
	});

	/**
    Force all SQL to be compiled again: cached statements, statements from alasql.compile()
    and views (#2626)
 */

	Database.prototype.resetSqlCache = function () {
		this._clearSqlCache();
		this.dbversion++;
	};

	// Empty the caches of this database only, for USE and for the cache size limit
	Database.prototype._clearSqlCache = function () {
		this.sqlCache = {}; // Cache for compiled SQL statements
		this.sqlCacheSize = 0;
		this.astCache = {}; // Cache for AST objects
		this.astCacheSize = 0;
	};

	// Main SQL function

	/**
    Run SQL statement on database
    @param {string} sql SQL statement
    @param [object] params Parameters
    @param {function} cb callback
 */

	Database.prototype.exec = function (sql, params, cb) {
		return alasql.dexec(this.databaseid, sql, params, cb);
	};

	Database.prototype.autoval = function (tablename, colname, getNext) {
		return alasql.autoval(tablename, colname, getNext, this.databaseid);
	};

	Database.prototype.transaction = function (cb) {
		var tx = new alasql.Transaction(this.databaseid);
		var res = cb(tx);
		return res;
	};

	/*/*
// 	// Compile
// 	var statement = this.compile(sql);
// 	// Run
// 	if(statement) {
// 		var data = statement(params, cb);
// 		return data;
// 	}
// 	return;
// };

// // Async version of exec


// Database.prototype.aexec = function(sql, params) {
// 	var self = this;
// 	return new Promise(function(resolve, reject){
// 		alasql.dexec(this.databaseid,sql,params,resolve);
// 	});
// };
*/

	// Aliases like MS SQL
	/*/*
Database.prototype.query = Database.prototype.exec;
Database.prototype.run = Database.prototype.exec;
Database.prototype.queryArray = function(sql, params, cb) {
	return flatArray(this.exec(sql, params, cb));
}

Database.prototype.queryArrayOfArrays = function(sql, params, cb) {
	return arrayOfArrays(this.exec(sql, params, cb));
}

Database.prototype.querySingle = function(sql, params, cb) {
	return this.exec(sql, params, cb)[0];
}
Database.prototype.queryValue = function(sql, params, cb) {
	var res = this.querySingle(sql, params, cb);
	return res[Object.keys(res)[0]];
}

Database.prototype.value  = Database.prototype.queryValue;
Database.prototype.row    = Database.prototype.querySingle;
Database.prototype.array  = Database.prototype.queryArray;
Database.prototype.matrix = Database.prototype.queryArrayOfArrays;


// Compile statements
Database.prototype.compile = function(sql, kind) {
	return alasql.compile(sql, kind, databaseid);
};

*/
}
