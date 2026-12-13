export default function install(alasql) {
	//
	// 91indexeddb.js
	// AlaSQL IndexedDB module
	// Date: 18.04.2015
	// (c) Andrey Gershun
	//

	/* global alasql, yy, utils*/

	var IDB = (alasql.engines.INDEXEDDB = function () {
		'';
	});

	/**
	 * @param {string} name
	 * @returns {Promise<{name: string, version: number}|0>}
	 */
	async function _databaseExists(name) {
		const indexedDB = globalThis.indexedDB;

		if (!indexedDB) {
			throw new Error('IndexedDB is not supported in this browser');
		}

		if (indexedDB.databases) {
			const dbs = await indexedDB.databases();
			const db = dbs.find(db => db.name === name);
			// @ts-ignore
			return db || 0;
		}

		// Try if it exist
		const req = indexedDB.open(name);

		return new Promise(function (resolve, reject) {
			req.onsuccess = () => {
				req.result.close();
				resolve({name, version: req.result.version});
			};

			req.onupgradeneeded = evt => {
				evt.target.transaction.abort();
				resolve(0);
			};

			req.onerror = () => {
				reject(new Error('IndexedDB error'));
			};

			req.onblocked = () => {
				resolve({name, version: req.result.version});
			};
		});
	}

	/**
	 * The names of the object stores and the properties their rows have, in the order first seen
	 * @param {string} ixdbid
	 * @returns {Promise<Object<string, string[]>>}
	 */
	function _readColumns(ixdbid) {
		return new Promise((resolve, reject) => {
			const request = indexedDB.open(ixdbid);
			request.onerror = () => reject(request.error);
			request.onsuccess = () => {
				const ixdb = request.result;
				const stores = Array.from(ixdb.objectStoreNames);
				const res = {};
				stores.forEach(storeid => (res[storeid] = []));
				if (!stores.length) {
					ixdb.close();
					resolve(res);
					return;
				}
				const tx = ixdb.transaction(stores);
				stores.forEach(storeid => {
					const cur = tx.objectStore(storeid).openCursor();
					cur.onsuccess = () => {
						const cursor = cur.result;
						if (!cursor) return;
						const r = cursor.value;
						// A row stored by other code can be a value that is not a record
						if (r && typeof r === 'object' && !Array.isArray(r)) {
							Object.keys(r).forEach(columnid => {
								if (!res[storeid].includes(columnid)) res[storeid].push(columnid);
							});
						}
						cursor.continue();
					};
				});
				tx.oncomplete = () => {
					ixdb.close();
					resolve(res);
				};
				tx.onabort = () => {
					ixdb.close();
					reject(tx.error);
				};
			};
		});
	}

	//
	// SHOW DATABASES
	// work only in chrome
	//
	IDB.showDatabases = function (like, cb) {
		if (!indexedDB.databases) {
			cb(null, new Error('SHOW DATABASE is not supported in this browser'));
			return;
		}

		indexedDB.databases().then(dblist => {
			const res = [];
			const relike = like && new RegExp(like.value.replace(/\%/g, '.*'), 'g');

			for (var i = 0; i < dblist.length; i++) {
				if (!like || dblist[i].name.match(relike)) {
					res.push({databaseid: dblist[i].name});
				}
			}

			cb(res);
		});
	};

	IDB.createDatabase = async function (ixdbid, args, ifnotexists, dbid, cb) {
		const found = await _databaseExists(ixdbid).catch(err => {
			if (cb) {
				cb(null, err);
				return null;
			}
			throw err;
		});

		if (found === null) {
			return; // Error already handled via callback
		}

		if (found) {
			if (ifnotexists) {
				cb && cb(0);
			} else {
				const err = new Error(
					`IndexedDB: Cannot create new database "${ixdbid}" because it already exists`
				);
				if (cb) {
					cb(null, err);
					return;
				}
				throw err;
			}
		} else {
			const request = indexedDB.open(ixdbid, 1);
			request.onsuccess = () => {
				request.result.close();
				cb(1);
			};
		}
	};

	IDB.dropDatabase = async function (ixdbid, ifexists, cb) {
		const found = await _databaseExists(ixdbid).catch(err => {
			if (cb) {
				cb(null, err);
				return null;
			}
			throw err;
		});

		if (found === null) {
			return; // Error already handled via callback
		}

		if (found) {
			const request = indexedDB.deleteDatabase(ixdbid);
			request.onsuccess = () => {
				if (cb) cb(1);
			};
		} else {
			if (ifexists) {
				cb && cb(0);
			} else {
				if (cb) {
					cb(
						null,
						new Error(`IndexedDB: Cannot drop database "${ixdbid}" because it does not exist`)
					);
					return;
				}
				throw new Error(`IndexedDB: Cannot drop database "${ixdbid}" because it does not exist`);
			}
		}
	};

	IDB.attachDatabase = async function (ixdbid, dbid, args, params, cb) {
		const found = await _databaseExists(ixdbid).catch(err => {
			if (cb) {
				cb(null, err);
				return null;
			}
			throw err;
		});

		if (found === null) {
			return; // Error already handled via callback
		}

		if (!found) {
			const err = new Error(
				`IndexedDB: Cannot attach database "${ixdbid}" because it does not exist`
			);
			if (cb) {
				cb(null, err);
				return;
			}
			throw err;
		}

		// IndexedDB keeps no schema, so the columns of a table are the properties of its rows. Without
		// them SHOW COLUMNS returned nothing and ALTER TABLE failed on the table (#1152)
		const columns = await _readColumns(ixdbid).catch(err => {
			if (cb) {
				cb(null, err);
				return null;
			}
			throw err;
		});

		if (columns === null) {
			return; // Error already handled via callback
		}

		const db = new alasql.Database(dbid || ixdbid);
		db.engineid = 'INDEXEDDB';
		db.ixdbid = ixdbid;
		db.tables = [];

		for (const tableid in columns) {
			const table = new alasql.Table({
				columns: columns[tableid].map(columnid => ({columnid})),
			});
			table.indexColumns();
			db.tables[tableid] = table;
		}

		/*/*
		if (!alasql.options.autocommit) {
			if (db.tables) {
				for(var tbid in db.tables) {
					db.tables[tbid].data = LS.get(db.lsdbid+'.'+tbid);
				}
			}
		}
	*/

		if (cb) cb(1);
	};

	IDB.createTable = async function (databaseid, tableid, ifnotexists, cb) {
		const ixdbid = alasql.databases[databaseid].ixdbid;
		const found = await _databaseExists(ixdbid).catch(err => {
			if (cb) {
				cb(null, err);
				return null;
			}
			throw err;
		});

		if (found === null) {
			return; // Error already handled via callback
		}

		if (!found) {
			const err = new Error(
				'IndexedDB: Cannot create table in database "' + ixdbid + '" because it does not exist'
			);
			if (cb) {
				cb(null, err);
				return;
			}
			throw err;
		}

		const request = indexedDB.open(ixdbid, found.version + 1);
		request.onupgradeneeded = function (event) {
			request.result.createObjectStore(tableid, {autoIncrement: true});
		};
		request.onsuccess = function (event) {
			request.result.close();
			if (cb) cb(1);
		};
		request.onerror = evt => {
			cb(null, evt);
		};
		request.onblocked = function (event) {
			cb(
				null,
				new Error(`Cannot create table "${tableid}" because database "${databaseid}"  is blocked`)
			);
		};
	};

	IDB.dropTable = async function (databaseid, tableid, ifexists, cb) {
		const ixdbid = alasql.databases[databaseid].ixdbid;
		const found = await _databaseExists(ixdbid).catch(err => {
			if (cb) {
				cb(null, err);
				return null;
			}
			throw err;
		});

		if (found === null) {
			return; // Error already handled via callback
		}

		if (!found) {
			const err = new Error(
				'IndexedDB: Cannot drop table in database "' + ixdbid + '" because it does not exist'
			);
			if (cb) {
				cb(null, err);
				return;
			}
			throw err;
		}

		const request = indexedDB.open(ixdbid, found.version + 1);

		let err;
		request.onupgradeneeded = function (evt) {
			var ixdb = request.result;
			if (ixdb.objectStoreNames.contains(tableid)) {
				ixdb.deleteObjectStore(tableid);
				delete alasql.databases[databaseid].tables[tableid];
			} else {
				if (!ifexists) {
					err = new Error(`IndexedDB: Cannot drop table "${tableid}" because it does not exist`);
					evt.target.transaction.abort();
				}
			}
		};
		request.onsuccess = function (event) {
			request.result.close();
			if (cb) cb(1);
		};
		request.onerror = function (event) {
			cb && cb(null, err || event);
		};
		request.onblocked = function (event) {
			cb(
				null,
				new Error(`Cannot drop table "${tableid}" because database "${databaseid}" is blocked`)
			);
		};
	};

	/**
	 * ALTER TABLE ... RENAME TO: the rows are kept in an object store named after the table, so the
	 * store is renamed too (#1152)
	 */
	IDB.renameTable = async function (databaseid, tableid, newtableid, cb) {
		const ixdbid = alasql.databases[databaseid].ixdbid;
		const found = await _databaseExists(ixdbid).catch(err => {
			if (cb) {
				cb(null, err);
				return null;
			}
			throw err;
		});

		if (found === null) {
			return; // Error already handled via callback
		}

		if (!found) {
			const err = new Error(
				`IndexedDB: Cannot rename table "${tableid}" because database "${ixdbid}" does not exist`
			);
			if (cb) {
				cb(null, err);
				return;
			}
			throw err;
		}

		const request = indexedDB.open(ixdbid, found.version + 1);

		let err;
		request.onupgradeneeded = function (evt) {
			if (request.result.objectStoreNames.contains(tableid)) {
				request.transaction.objectStore(tableid).name = newtableid;
			} else {
				err = new Error(`IndexedDB: Cannot rename table "${tableid}" because it does not exist`);
				evt.target.transaction.abort();
			}
		};
		request.onsuccess = function () {
			request.result.close();
			if (cb) cb(1);
		};
		request.onerror = function (event) {
			cb && cb(null, err || event);
		};
		request.onblocked = function () {
			cb &&
				cb(
					null,
					new Error(`Cannot rename table "${tableid}" because database "${databaseid}" is blocked`)
				);
		};
	};

	/*/*
// IDB.intoTable = function(databaseid, tableid, value, cb) {
// //	console.log('intoTable',databaseid, tableid, value, cb);
// 	var ixdbid = alasql.databases[databaseid].ixdbid;
// 	var request1 = indexedDB.open(ixdbid);
// 	request1.onsuccess = function(event) {
// 		var ixdb = event.target.result;
// 		var tx = ixdb.transaction([tableid],"readwrite");
// 		var tb = tx.objectStore(tableid);
// 		// console.log(tb.keyPath);
// 		// console.log(tb.indexNames);
// 		// console.log(tb.autoIncrement);
// 		for(var i=0, ilen = value.length;i<ilen;i++) {
// 			tb.add(value[i]);
// 		};
// 		tx.oncomplete = function() {
// 			ixdb.close();
// //			console.log('indexeddb',203,ilen);
// 			cb(ilen);
// 		}
// 	};

// 	// var tb = LS.get(lsdbid+'.'+tableid);
// 	// if(!tb) tb = [];
// 	// tb = tb.concat(value);
// 	// LS.set(lsdbid+'.'+tableid, tb);
// //	console.log(lsdbid+'.'+tableid, tb);
// //	console.log(localStorage[lsdbid+'.'+tableid]);
// 	// if(cb) cb(res);
// 	// return res;
// };
*/

	IDB.intoTable = function (databaseid, tableid, value, columns, cb) {
		const ixdbid = alasql.databases[databaseid].ixdbid;
		const request = indexedDB.open(ixdbid);
		var db = alasql.databases[databaseid];
		var table = db.tables[tableid];

		request.onupgradeneeded = evt => {
			evt.target.transaction.abort();
			const err = new Error(
				`Cannot insert into table "${tableid}" because database "${databaseid}" does not exist`
			);
			if (cb) cb(null, err);
		};

		request.onsuccess = () => {
			var ixdb = request.result;
			var tx = ixdb.transaction([tableid], 'readwrite');
			var tb = tx.objectStore(tableid);
			// Apply AUTOINCREMENT / IDENTITY values before inserting (only when table has identity columns)
			if (table && table.identities && Object.keys(table.identities).length > 0) {
				for (var columnid in table.identities) {
					var ident = table.identities[columnid];
					for (var i = 0; i < value.length; i++) {
						var userProvided =
							typeof value[i][columnid] !== 'undefined' && value[i][columnid] !== null;
						if (!userProvided) {
							value[i][columnid] = ident.value;
						}
						// Advance counter: if the inserted value is >= current, sync counter past it
						if (userProvided && +value[i][columnid] >= ident.value) {
							ident.value = +value[i][columnid] + ident.step;
						} else {
							ident.value += ident.step;
						}
					}
				}
			}
			for (var i = 0, ilen = value.length; i < ilen; i++) {
				tb.add(value[i]);
			}
			tx.oncomplete = function () {
				ixdb.close();
				for (var tr in table.afterinsert) {
					if (table.afterinsert[tr]) {
						var trigger = table.afterinsert[tr];
						if (trigger.funcid) {
							alasql.fn[trigger.funcid](value);
						} else if (trigger.statement) {
							trigger.statement.execute(databaseid);
						}
					}
				}
				if (cb) cb(ilen);
			};
		};
	};

	IDB.fromTable = function (databaseid, tableid, cb, idx, query) {
		const ixdbid = alasql.databases[databaseid].ixdbid;
		const request = indexedDB.open(ixdbid);

		request.onupgradeneeded = evt => {
			evt.target.transaction.abort();
			const err = new Error(
				`Cannot select from table "${tableid}" because database "${databaseid}" does not exist`
			);
			if (cb) cb(null, err);
		};

		request.onsuccess = () => {
			const res = [];
			const ixdb = request.result;
			const cur = ixdb.transaction([tableid]).objectStore(tableid).openCursor();

			cur.onsuccess = () => {
				const cursor = cur.result;
				if (cursor) {
					// if keyPath(columns) is not present then we take the key and value as object.
					const cursorValue =
						typeof cursor === 'object' ? cursor.value : {[cursor.key]: cursor.value};
					res.push(cursorValue);
					cursor.continue();
				} else {
					ixdb.close();
					if (cb) cb(res, idx, query);
				}
			};
		};
	};

	IDB.deleteFromTable = function (databaseid, tableid, wherefn, params, cb) {
		const ixdbid = alasql.databases[databaseid].ixdbid;
		const request = indexedDB.open(ixdbid);

		request.onsuccess = () => {
			const ixdb = request.result;
			const cur = ixdb.transaction([tableid], 'readwrite').objectStore(tableid).openCursor();

			let num = 0;
			cur.onsuccess = () => {
				var cursor = cur.result;
				if (cursor) {
					if (!wherefn || wherefn(cursor.value, params, alasql)) {
						cursor.delete();
						num++;
					}
					cursor.continue();
				} else {
					ixdb.close();
					if (cb) cb(num);
				}
			};
		};
	};

	IDB.updateTable = function (databaseid, tableid, assignfn, wherefn, params, cb) {
		const ixdbid = alasql.databases[databaseid].ixdbid;
		const request = indexedDB.open(ixdbid);
		request.onsuccess = function () {
			const ixdb = request.result;
			const cur = ixdb.transaction([tableid], 'readwrite').objectStore(tableid).openCursor();

			let num = 0;
			cur.onsuccess = () => {
				var cursor = cur.result;
				if (cursor) {
					if (!wherefn || wherefn(cursor.value, params)) {
						var r = cursor.value;
						assignfn(r, params);
						cursor.update(r);
						num++;
					}
					cursor.continue();
				} else {
					ixdb.close();
					if (cb) cb(num);
				}
			};
		};
	};

	/**
	 * Commit transaction for IndexedDB
	 * Note: IndexedDB operations are auto-committed per operation
	 * This method provides API compatibility
	 */
	IDB.commit = function (databaseid, cb) {
		// IndexedDB auto-commits each operation's transaction
		// No additional action needed
		return cb ? cb(1) : 1;
	};

	/**
	 * Begin transaction - alias to commit for IndexedDB
	 * Similar to LOCALSTORAGE pattern
	 */
	IDB.begin = IDB.commit;

	/**
	 * Rollback transaction for IndexedDB
	 * Note: IndexedDB operations are auto-committed per operation
	 * Manual rollback not supported - operations cannot be undone
	 */
	IDB.rollback = function (databaseid, cb) {
		// IndexedDB auto-commits each operation
		// Cannot rollback already-committed operations
		// This provides API compatibility only
		return cb ? cb(1) : 1;
	};
}
