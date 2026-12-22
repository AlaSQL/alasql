export default function install(alasql, internal) {
	var yy = alasql.yy;
	/*
//
// TRIGGER for Alasql.js
// Date: 29.12.2015
//
*/

	yy.CreateTrigger = function (params) {
		return Object.assign(this, params);
	};
	yy.CreateTrigger.prototype.toString = function () {
		var s = 'CREATE TRIGGER ' + (this.ifnotexists ? 'IF NOT EXISTS ' : '') + this.trigger + ' ';
		if (this.when) s += this.when + ' ';
		s += this.action + ' ON ';
		if (this.table.databaseid) s += this.table.databaseid + '.';
		s += this.table.tableid + ' ';
		s += this.statement.toString();
		return s;
	};

	const validTriggers = [
		'beforeinsert',
		'afterinsert',
		'insteadofinsert',
		'beforedelete',
		'afterdelete',
		'insteadofdelete',
		'beforeupdate',
		'afterupdate',
		'insteadofupdate',
	];

	yy.CreateTrigger.prototype.execute = function (databaseid, params, cb) {
		let res = 1; // No tables removed
		const triggerid = this.trigger;
		const ref = internal.bind.table(this.table, databaseid);
		databaseid = ref.databaseid;
		const db = ref.db;
		const {tableid} = this.table;

		if (this.ifnotexists && db.triggers[triggerid]) {
			return cb ? cb(0) : 0;
		}

		const trigger = {
			action: this.action,
			when: this.when,
			statement: this.statement,
			funcid: this.funcid,
			tableid,
		};

		db.triggers[triggerid] = trigger;
		const actionKey = `${this.when}${this.action}`.toLowerCase();

		if (validTriggers.includes(actionKey)) {
			// Ensure the existence of db.tables[tableid] and db.tables[tableid][actionKey]
			db.tables[tableid] = db.tables[tableid] || {};
			db.tables[tableid][actionKey] = db.tables[tableid][actionKey] || {};
			db.tables[tableid][actionKey][triggerid] = trigger;
			addSchemaTrigger(db.tables[tableid], {
				name: triggerid,
				when: this.when,
				action: this.action,
				statement: this.statement || null,
				funcid: this.funcid,
			});
		}

		if (cb) res = cb(res);
		return res;
	};

	// table.schema.triggers lists what the trigger hubs of the table hold. A trigger takes the
	// place of one of the same name and event, as in its hub.
	// 4.x: a name used again for another table or event keeps the first trigger where it was
	// (v5.0.0, issue to come)
	function addSchemaTrigger(table, trigger) {
		if (!table.schema) return;
		const event = (trigger.when + trigger.action).toLowerCase();
		const triggers = table.schema.triggers;
		const i = triggers.findIndex(
			t => t.name === trigger.name && (t.when + t.action).toLowerCase() === event
		);
		if (i < 0) triggers.push(trigger);
		else triggers[i] = trigger;
	}

	function dropSchemaTrigger(table, name) {
		if (!table.schema) return;
		table.schema.triggers = table.schema.triggers.filter(t => t.name !== name);
	}

	yy.DropTrigger = function (params) {
		return Object.assign(this, params);
	};
	yy.DropTrigger.prototype.toString = function () {
		var s = 'DROP TRIGGER ' + (this.ifexists ? 'IF EXISTS ' : '') + this.trigger;
		return s;
	};

	/**
	Drop trigger
	@param {string} databaseid Database id
	@param {object} params Parameters
	@param {callback} cb Callback function
	@return Number of dropped triggers
	@example
	DROP TRIGGER one;
*/
	yy.DropTrigger.prototype.execute = function (databaseid, params, cb) {
		let res = 0; // No tables removed
		const db = alasql.databases[databaseid];
		const triggerid = this.trigger;

		// Get the trigger
		const trigger = db.triggers[triggerid];

		// If the trigger exists
		if (trigger) {
			const {tableid} = trigger;

			if (tableid) {
				res = 1;

				// Delete the trigger from all trigger points
				validTriggers.forEach(point => {
					delete db.tables[tableid][point][triggerid];
				});
				dropSchemaTrigger(db.tables[tableid], triggerid);

				// Finally, delete the trigger itself
				delete db.triggers[triggerid];
			} else {
				throw new Error('Trigger Table not found');
			}
		} else if (!this.ifexists) {
			throw new Error('Trigger not found');
		}

		if (cb) res = cb(res);
		return res;
	};

	/**
	 * Helper function to execute a trigger with proper parameter passing
	 * @param {object} trigger - The trigger object
	 * @param {string} databaseid - Database ID for statement execution
	 * @param {...any} args - Arguments to pass to the trigger function
	 * @return {*} Result from trigger execution (typically boolean or undefined)
	 */
	alasql.executeTrigger = function (trigger, databaseid, ...args) {
		if (!trigger) return;

		if (trigger.funcid) {
			// Direct function ID (older syntax: CREATE TRIGGER ... tablename funcname)
			return alasql.fn[trigger.funcid](...args);
		} else if (trigger.statement) {
			// CALL funcname() without arguments gets the row data, like the older syntax
			const {statement} = trigger;
			const call = statement.expression;
			if (statement instanceof yy.ExpressionStatement && call?.funcid && !call.args?.length) {
				return alasql.fn[call.funcid](...args);
			}
			// Otherwise run the statement as written, with its own arguments
			return trigger.statement.execute(databaseid);
		}
	};
}
