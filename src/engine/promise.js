export default function install(alasql, internal) {
	var utils = alasql.utils;
	//
	// Promises for AlaSQL
	//

	if (!utils.global.Promise) {
		utils.global.Promise = Promise;
	}

	// Each batch has its own clock. Resume in the selected database, even if other work
	// ran a USE while this batch gave the event loop a turn.
	internal.batchYield = function () {
		const {yieldIntervalMs, yieldFn} = alasql.options;
		if (!Number.isFinite(yieldIntervalMs) || yieldIntervalMs < 0) return;
		let last = Date.now();
		return function (resume) {
			if (Date.now() - last < yieldIntervalMs) return;
			const database = alasql.useid;
			// A synchronous statement reports its progress as its callback returns.
			return utils.global.Promise.resolve().then(async () => {
				try {
					if (yieldFn) await yieldFn();
					else await new utils.global.Promise(internal.yieldToEventLoop);
				} finally {
					alasql.use(database);
				}
				last = Date.now();
				return resume();
			});
		};
	};

	var promiseExec = function (sql, params, counterStep, counterTotal, rememberDatabase) {
		return new utils.global.Promise(function (resolve, reject) {
			function done(data, err) {
				if (err) {
					reject(err);
				} else {
					if (rememberDatabase) rememberDatabase();
					if (counterStep && counterTotal && alasql.options.progress !== false) {
						alasql.options.progress(counterStep, counterTotal);
					}
					resolve(data);
				}
			}
			if (rememberDatabase) done[internal.batchMember] = true;
			alasql(sql, params, done);
		});
	};

	const sequentialPromiseResolver = (promiseData, Promise) => {
		var startingPoint = Promise.resolve([]);
		const pause = promiseData.length > 1 && internal.batchYield();
		let database = alasql.useid;
		// Save USE before another batch can run its next microtask.
		const remember =
			pause &&
			(() => {
				database = alasql.useid;
			});

		promiseData.forEach(p => {
			startingPoint = startingPoint.then(previousResult => {
				if (pause) alasql.use(database);
				const run = () =>
					promiseExec(p.sql, p.params, p.i, p.length, remember).then(result => [
						...previousResult,
						result,
					]);
				return (p.i && pause && pause(run)) || run();
			});
		});

		return startingPoint;
	};

	var promiseAll = function (sqlParamsArray) {
		if (sqlParamsArray.length < 1) {
			return;
		}

		var active, sql, params;

		var execArray = [];

		for (var i = 0; i < sqlParamsArray.length; i++) {
			active = sqlParamsArray[i];

			if (typeof active === 'string') {
				active = [active];
			}

			if (!utils.isArray(active) || active.length < 1 || 2 < active.length) {
				throw new Error('Error in .promise parameter');
			}

			sql = active[0];
			params = active[1] || undefined;

			execArray.push({
				sql,
				params,
				i,
				length: sqlParamsArray.length,
			});
		}

		// in case of indexdb the version does not update
		// if create table queries are run in parallel
		// this causes certain DML queries to not execute
		// running them sequentially fixes this issue
		return sequentialPromiseResolver(execArray, utils.global.Promise);
	};

	alasql.promise = function (sql, params) {
		if (typeof Promise === 'undefined') {
			throw new Error('Please include a Promise/A+ library');
		}

		if (typeof sql === 'string') {
			return promiseExec(sql, params);
		}

		if (!utils.isArray(sql) || sql.length < 1 || typeof params !== 'undefined') {
			throw new Error('Error in .promise parameters');
		}
		return promiseAll(sql);
	};
}
