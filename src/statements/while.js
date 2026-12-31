import {RunContext} from '../engine/runcontext.js';

export default function install(alasql, internal) {
	var yy = alasql.yy;
	/*
//
// WHILE, BREAK, CONTINUE, and BEGIN...END for Alasql.js
// Date: 03.11.2014
// (c) 2014, Andrey Gershun
//
*/

	// Control flow exception types for BREAK and CONTINUE statements.
	// A WHILE loop catches them; the message is only seen when there is no loop.
	function createControlFlowException(name) {
		var Exception = function () {
			this.message = name + ' can only be used inside a WHILE loop';
		};
		Exception.prototype = Object.create(Error.prototype);
		Exception.prototype.constructor = Exception;
		return Exception;
	}

	yy.BreakException = createControlFlowException('BREAK');
	yy.ContinueException = createControlFlowException('CONTINUE');
	// An asynchronous WHILE loop gives the event loop a turn after this many milliseconds
	var WHILE_YIELD_MS = 16;

	// Give the event loop a turn. Browsers make nested timers wait at least 4 ms,
	// so a timer is only the last choice.
	var yieldToEventLoop = (function () {
		if (typeof scheduler === 'object' && scheduler && typeof scheduler.yield === 'function') {
			return function (fn, reject) {
				scheduler.yield().then(fn, reject);
			};
		}
		if (typeof setImmediate === 'function') {
			return function (fn) {
				setImmediate(fn);
			};
		}
		if (typeof MessageChannel === 'function') {
			var queue = [];
			var channel = new MessageChannel();
			channel.port1.onmessage = function () {
				queue.shift()();
			};
			return function (fn) {
				queue.push(fn);
				channel.port2.postMessage(null);
			};
		}
		return function (fn) {
			setTimeout(fn, 0);
		};
	})();
	internal.yieldToEventLoop = yieldToEventLoop;

	// A statement in WHILE or BEGIN ... END that is not compiled (IF, WHILE, BEGIN ... END, SET)
	// compiles its subqueries first, as alasql.exec does for a statement at the top (#2666)
	function prepare(statement, databaseid, params) {
		if (!statement.compile) alasql.precompile(statement, databaseid, params);
	}

	yy.While = function (params) {
		return Object.assign(this, params);
	};
	yy.While.prototype.toString = function () {
		var s = 'WHILE ';
		s += this.expression.toString();
		s += ' ' + this.loopstat.toString();
		return s;
	};

	yy.While.prototype.execute = function (databaseid, params, cb) {
		var self = this;
		var res = [];
		//	console.log(this.expression.toJS());
		// Run with the WHILE as this, as a subquery in the condition reads this.queriesfn (#2666).
		// Each round has a run context of its own, so an IN or NOT IN subquery is read again
		// after the loop has changed its table (#3200)
		var condition = new Function('params,alasql,p', 'var y;return ' + this.expression.toJS());
		var fn = function (params, alasql) {
			var run = Object.create(self);
			run.ctx = new RunContext(params);
			return condition.call(run, params, alasql);
		};
		prepare(self.loopstat, databaseid, params);
		if (cb) {
			var lastYield = Date.now();
			var running = false;
			var again = false;

			// Run the next round. A round that ends at once only marks that another one follows,
			// so a long loop does not grow the stack.
			var loop = function () {
				if (running) {
					again = true;
					return;
				}
				running = true;
				try {
					do {
						again = false;
						round();
					} while (again);
				} finally {
					running = false;
				}
			};

			const resume = function () {
				lastYield = Date.now();
				loop();
			};
			const next = function (data) {
				res.push(data);
				loop();
			};
			if (cb[internal.batchMember]) next[internal.batchMember] = true;
			var round = function () {
				if (Date.now() - lastYield >= WHILE_YIELD_MS) {
					yieldToEventLoop(internal.inBatchDatabase(resume, cb));
					return;
				}
				if (!fn(params, alasql)) {
					res = cb(res);
					return;
				}
				try {
					self.loopstat.execute(databaseid, params, next);
				} catch (err) {
					if (err instanceof yy.BreakException) {
						res = cb(res);
					} else if (err instanceof yy.ContinueException) {
						loop();
					} else {
						throw err;
					}
				}
			};
			loop();
		} else {
			while (fn(params, alasql)) {
				try {
					var res1 = self.loopstat.execute(databaseid, params);
					res.push(res1);
				} catch (err) {
					if (err instanceof yy.BreakException) {
						break;
					} else if (err instanceof yy.ContinueException) {
						continue;
					} else {
						throw err;
					}
				}
			}
		}
		return res;
	};

	yy.Break = function (params) {
		return Object.assign(this, params);
	};
	yy.Break.prototype.toString = function () {
		var s = 'BREAK';
		return s;
	};

	yy.Break.prototype.execute = function (databaseid, params, cb, scope) {
		throw new yy.BreakException();
	};

	yy.Continue = function (params) {
		return Object.assign(this, params);
	};
	yy.Continue.prototype.toString = function () {
		var s = 'CONTINUE';
		return s;
	};

	yy.Continue.prototype.execute = function (databaseid, params, cb, scope) {
		throw new yy.ContinueException();
	};

	yy.BeginEnd = function (params) {
		return Object.assign(this, params);
	};
	yy.BeginEnd.prototype.toString = function () {
		var s = 'BEGIN ' + this.statements.toString() + ' END';
		return s;
	};

	yy.BeginEnd.prototype.execute = function (databaseid, params, cb, scope) {
		var self = this;
		var res = [];

		if (cb) {
			// Asynchronous execution with callback
			var idx = 0;
			runone();
			function runone() {
				prepare(self.statements[idx], databaseid, params);
				const next = function (data) {
					res.push(data);
					idx++;
					if (idx < self.statements.length) return runone();
					if (cb) res = cb(res);
				};
				if (cb[internal.batchMember]) next[internal.batchMember] = true;
				self.statements[idx].execute(databaseid, params, next);
			}
		} else {
			// Synchronous execution
			for (var i = 0; i < self.statements.length; i++) {
				prepare(self.statements[i], databaseid, params);
				var res1 = self.statements[i].execute(databaseid, params);
				res.push(res1);
			}
		}
		return res;
	};
}
