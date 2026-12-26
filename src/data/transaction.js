import {cloneDeep, setOwn} from '../utils/helpers.js';
import {rebuildKeyIndexes} from '../statements/tablerules.js';

export default function install(alasql, internal) {
	var schemaChanged = internal.schemaChanged;

	/*
		What a rollback brings back: the rows of every table, and where its IDENTITY columns
		were. The tables and their row objects stay the ones they are, so the Database, its
		Table objects, their rules and their triggers are untouched, and an index still holds
		the rows of the table.

		Not brought back: what CREATE, ALTER and DROP changed. A table made after the snapshot
		keeps its rows, and a dropped table stays dropped.
	*/
	function keepRows(db) {
		const kept = new Map();
		for (const tableid in db.tables) {
			const table = db.tables[tableid];
			if (!Array.isArray(table.data)) continue;
			const indices = {};
			for (const hh in table.indices) {
				indices[hh] = {};
				for (const addr in table.indices[hh]) {
					const rows = table.indices[hh][addr];
					indices[hh][addr] = Array.isArray(rows) ? rows.slice() : rows;
				}
			}
			kept.set(table, {
				rows: table.data.slice(),
				copies: cloneDeep(table.data),
				identities: cloneDeep(table.identities),
				indices,
			});
		}
		return kept;
	}

	function restoreRows(db, kept) {
		for (const tableid in db.tables) {
			const table = db.tables[tableid];
			const was = kept.get(table);
			if (!was) continue;
			table.data = was.rows.map((row, i) => rowAsItWas(row, was.copies[i]));
			table.identities = was.identities;
			table.indices = was.indices;
			rebuildKeyIndexes(table);
		}
		// what a cached statement kept of the rows is no longer true
		schemaChanged(db);
	}

	// The same row object with the values of the copy, as indexes and other rows refer to it
	function rowAsItWas(row, copy) {
		if (row === null || typeof row !== 'object' || Array.isArray(row)) return copy;
		for (const key of Object.keys(row)) delete row[key];
		for (const key of Object.keys(copy)) setOwn(row, key, copy[key]);
		return row;
	}

	internal.keepRows = keepRows;
	internal.restoreRows = restoreRows;
	/*
//
// Transaction class for Alasql.js
// Date: 03.11.2014
// (c) 2014, Andrey Gershun
//
*/

	class Transaction {
		transactionid = Date.now();

		committed = false;

		/** The rows at the start, until the transaction ends */
		bank;

		constructor(databaseid) {
			this.databaseid = databaseid;
			this.dbversion = alasql.databases[databaseid].dbversion;
			this.bank = keepRows(alasql.databases[databaseid]);
		}

		/** Commit transaction */
		commit() {
			this.committed = true;
			schemaChanged(alasql.databases[this.databaseid]);
			delete this.bank;
		}

		/** Rollback transaction */
		rollback() {
			if (this.committed) throw new Error('Transaction already commited');
			if (!this.bank) throw new Error('Transaction already rolled back');
			var db = alasql.databases[this.databaseid];
			// a database that was dropped has no rows to bring back
			if (db) restoreRows(db, this.bank);
			delete this.bank;
		}

		/**
		 * Execute SQL statement
		 * @param {string} sql SQL statement
		 * @param {object} params Parameters
		 * @param {function} cb Callback function
		 * @return result
		 */
		exec(sql, params, cb) {
			return alasql.dexec(this.databaseid, sql, params, cb);
		}

		/*
	queryArray (sql, params, cb) {
		return flatArray(this.exec(sql, params, cb));
	}

	queryArrayOfArrays (sql, params, cb) {
		return arrayOfArrays(this.exec(sql, params, cb));
	}

	querySingle (sql, params, cb) {
		return this.exec(sql, params, cb)[0];
	}

	queryValue (sql, params, cb) {
		var res = this.querySingle(sql, params, cb);
		return res[Object.keys(res)[0]];
	}
	*/
	}

	Transaction.prototype.executeSQL = Transaction.prototype.exec;

	// Transaction.prototype.query = Database.prototype.exec;
	// Transaction.prototype.run = Database.prototype.exec;

	alasql.Transaction = Transaction;
}
