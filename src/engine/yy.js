export default function install(alasql) {
	var alasqlparser = alasql.parser;
	var nextParamTableId = 0;
	/*
//
// Parser helper for Alasql.js
// Date: 03.11.2014
// (c) 2014, Andrey Gershun
//
*/

	// Base class for all yy classes
	class Base {
		constructor(params) {
			Object.assign(this, params);
		}
		toString() {}
		toType() {}
		toJS() {}
		exec() {}
		compile() {}
	}

	var yy = {
		// Utility
		/** @deprecated use `Object.assign` instead */
		extend: Object.assign,

		// Option for case sensitive
		casesensitive: alasql.options.casesensitive,
		Base,

		// Helper for ParamValue handling in UPDATE/DELETE/INSERT
		compileParamValue: function (paramIndex, operation, needsSync, databaseid, self, refProp) {
			return function (params, cb) {
				var data = params[paramIndex];
				if (!Array.isArray(data)) {
					var err = new Error(operation + ' requires an array for parameter ' + paramIndex);
					if (cb) return cb(null, err);
					throw err;
				}

				var db = alasql.databases[databaseid || 'alasql'];
				var tmpid;
				do {
					tmpid = '__p' + paramIndex + '_' + nextParamTableId++;
				} while (db.tables[tmpid]);
				var table = new alasql.Table({tableid: tmpid});
				table.data = data;
				db.tables[tmpid] = table;
				var finished = false;

				function finish(res, err) {
					finished = true;
					try {
						// Some writes replace the table's array. Copy its rows back before notifying the caller.
						if (!err && needsSync && table.data !== data) {
							data.length = 0;
							for (var row of table.data) data.push(row);
						}
					} catch (error) {
						res = null;
						err = error;
					} finally {
						delete db.tables[tmpid];
					}
					if (cb) return cb(res, err);
					if (err) throw err;
					return res;
				}

				try {
					var origRef = self[refProp];
					var stmt;
					try {
						// Only the write target is in memory. A SELECT can still read stored tables.
						self[refProp] = new yy.Table({
							tableid: tmpid,
							databaseid: db.databaseid,
							isParam: true,
						});
						stmt = self.compile(databaseid);
					} finally {
						self[refProp] = origRef;
					}
					return cb ? stmt(params, finish) : finish(stmt(params));
				} catch (err) {
					if (finished) throw err;
					return finish(null, err);
				}
			};
		},
	};

	function setOperationOf(select) {
		return select.union || select.unionall || select.except || select.intersect;
	}

	// Does a part of the chain have an ORDER BY, LIMIT or TOP of its own?
	function ordersOrLimits(head) {
		for (var select = head; select; select = setOperationOf(select)) {
			if (select.order || select.limit || select.top) return true;
			if (select.parenthesised && ordersOrLimits(select.from[0])) return true;
		}
		return false;
	}

	/*
		Each SELECT has its own list of the subqueries written in it (#2666). The parser opens
		the list when a SELECT starts and gives it to the SELECT when the SELECT ends. A subquery
		is pushed onto the open list with its kind (src/select/subquery.js), and its queriesidx is
		its position there. The SELECT compiles its list into queriesfn, and the code of the
		subquery's expression reads this.queriesfn[queriesidx].

		A subquery outside any SELECT (UPDATE, DELETE, INSERT VALUES, SET, IF, WHILE, PRINT) goes
		onto the list at the bottom, which AStatement gives to the statement. IF and WHILE mark
		that list before their condition and keep it, as the statement in them can take it over.

		The parser calls these on its own copy of yy for each parse, so they keep the lists on
		this and not on yy.
	*/
	Object.assign(yy, {
		openQueries() {
			if (!this.queriesStack) this.queriesStack = [];
			this.queriesStack.push(this.queries || []);
			this.queries = [];
		},

		closeQueries(select) {
			if (this.queries.length) select.queries = this.queries;
			this.queries = this.queriesStack.pop();
			// Where the list around the SELECT ended when the SELECT closed, for moveQueries
			if (!this.queriesMarks) this.queriesMarks = new WeakMap();
			this.queriesMarks.set(select, this.queries.length);
		},

		// A subquery: push it onto the open list
		addQuery(query, kind) {
			if (!this.queries) this.queries = [];
			if (kind) query.kind = kind;
			query.queriesidx = this.queries.length;
			this.queries.push(query);
			return query;
		},

		// The list of a SELECT is closed before the ORDER BY of its statement is read, and the
		// SELECT compiles that ORDER BY. Move the subqueries of the ORDER BY from the open list
		// to the list of that SELECT.
		moveQueries(select) {
			var mark = this.queriesMarks && this.queriesMarks.get(select);
			if (mark === undefined || !this.queries || this.queries.length <= mark) return;
			var moved = this.queries.splice(mark);
			if (!select.queries) select.queries = [];
			moved.forEach(function (query) {
				query.queriesidx = select.queries.length;
				select.queries.push(query);
			});
		},

		// head UNION rest: the set operation is kept on the head, the first SELECT of the chain
		setOperation(head, {op, corresponding}, rest) {
			head[op] = rest;
			if (corresponding) head.corresponding = true;
			return head;
		},

		// part UNION rest: a part in parentheses with a LIMIT, TOP or set operation keeps it to
		// itself. The head is then a new SELECT that reads the part as its only source, like
		// SELECT * FROM (part), and takes over what belongs to the statement.
		headOfPart(part, rest, parenthesised) {
			var keepsRows = part.limit || setOperationOf(part) || (parenthesised && part.top);
			// 4.x rule, removed in a later breaking step: an ORDER BY alone in the first part, and
			// a TOP in a first part without parentheses, are for the whole result when no other
			// part has an ORDER BY, LIMIT or TOP
			if (!keepsRows && !((part.order || part.top) && ordersOrLimits(rest))) return part;

			var head = new this.Select({
				columns: [new this.Column({columnid: '*'})],
				from: [part],
				parenthesised: true,
				modifier: part.modifier,
				into: part.into,
			});
			part.as = 'default';
			delete part.modifier;
			delete part.into;
			this.queriesMarks.set(head, this.queries.length);
			return head;
		},

		// Before the condition of IF or WHILE: the list its subqueries go onto, and its length
		markQueries() {
			if (!this.queries) this.queries = [];
			return {list: this.queries, length: this.queries.length};
		},

		// After IF or WHILE: it keeps the list of its condition when the condition put a
		// subquery on it. The list can also hold the subqueries of the statement in it, which
		// then shares it, with the same positions.
		keepQueries(statement, mark) {
			if (mark.list.length > mark.length) statement.queries = mark.list;
		},

		// CREATE TRIGGER shares the list of the statement in it, unless that is a SELECT, whose
		// list is its own
		takeQueries(statement, inner) {
			for (var i = 0; i < inner.length; i++) {
				var s = inner[i];
				if (s && s.queries && !(s instanceof yy.Select)) {
					statement.queries = s.queries;
					return;
				}
			}
		},
	});

	alasqlparser.yy = alasql.yy = yy;
}
