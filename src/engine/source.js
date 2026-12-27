import {returnTrue} from '../utils/helpers.js';

// A source gives the rows of one run: open returns an array, or a promise of an array when the
// rows come later. { open(args, async, query, idx) }

export function reportError(err, query) {
	const error = err instanceof Error ? err : new Error(err);
	if (query && query.cb) query.cb(null, error);
	else throw error;
}

// The source behind each file function of alasql.from, so functionSource can open it without a
// callback
const sources = new WeakMap();

export function withSource(source, from) {
	sources.set(from, source);
	return from;
}

// Turns a source into a function of alasql.from, called as (arg, opts, cb, idx, query)
export function fromSource(source) {
	return withSource(source, function (arg, opts, cb, idx, query) {
		let rows;
		const done = r => {
			rows = cb ? cb(r, idx, query) : r;
		};
		const fail = e => reportError(e, query);

		let opened;
		try {
			opened = source.open([arg, opts], !!cb, query, idx);
		} catch (e) {
			fail(e);
			return;
		}

		// An error thrown by cb is not caught here (#2652). It leaves the promise as an uncaught
		// exception, as it did from the read callback of a file before.
		if (opened instanceof Promise) {
			opened.then(done, fail).catch(e =>
				queueMicrotask(() => {
					throw e;
				})
			);
		} else {
			done(opened);
		}
		return rows;
	});
}

// queryfn still uses the callback and its return value. Keep that fifth argument here until
// it calls open directly (#2652). Without it, open returns rows or a promise of rows.
function datafn(query, params, cb, idx) {
	return query.sources[idx].open(params, !!cb, query, idx, cb);
}

function rowsSource(rows) {
	return (params, async, query, idx, cb) => {
		const data = rows(params, query, idx);
		return cb ? cb(data, idx, query) : data;
	};
}

// Engines and user functions own the return value of their callback API. Some return cb's
// result, others return null or nothing. Forward the callback unchanged while queryfn uses it.
function callbackSource(read) {
	return (params, async, query, idx, cb) => {
		if (cb) return read(params, cb, idx, query);
		return callbackRows(done => read(params, done, idx, query));
	};
}

// A SELECT, a storage engine or a registered table function may answer through its callback
// before or after returning. Only create a promise if the callback hasn't run yet.
function callbackRows(read) {
	let answer, resolve, reject;
	function done(rows, err) {
		// Engines and table functions pass the source index as their second argument.
		if (err instanceof Error) {
			if (reject) return reject(err);
			throw err;
		}
		if (resolve) return resolve(rows);
		answer = {rows};
		return rows;
	}
	read(done);
	if (answer) return answer.rows;
	return new Promise((res, rej) => {
		resolve = res;
		reject = rej;
	});
}

// A SELECT read as a table gives its rows, whatever modifier it has of its own. The part that
// the head of (part) UNION ... reads gets the outer row of the head.
const asTable = {modifier: 'RECORDSET'};

function selectSource(statementOf, ofHead) {
	return (params, async, query, idx, cb) => {
		const statement = statementOf();
		const outer = ofHead ? query.oldscope : undefined;
		const read = done =>
			statement(params, (data, err) => done(data && data.data, err), outer, asTable);
		if (!cb) return callbackRows(read);

		let result;
		read((rows, err) => {
			if (err) return reportError(err, query);
			result = cb(rows, idx, query);
		});
		return result;
	};
}

function tableSource(alasql, source, join) {
	const {databaseid, tableid} = source;
	const db = alasql.databases[databaseid];
	const table = db.tables[tableid];
	source.columns = table.columns;
	if (alasql.options.autocommit && db.engineid && (join || !table.view)) {
		return callbackSource((params, cb, idx, query) => {
			const engine = alasql.engines[alasql.databases[databaseid].engineid];
			return engine.fromTable(databaseid, tableid, cb, idx, query);
		});
	}
	if (table.view) {
		// Compile the view on first use and again after a schema change.
		return selectSource(() => {
			const view = alasql.databases[databaseid].tables[tableid];
			if (view.viewSelect && (!view.select || view.selectSchemaVersion !== alasql.schemaVersion)) {
				view.select = view.viewSelect.compile(view.viewDatabaseid);
				view.selectSchemaVersion = alasql.schemaVersion;
			}
			return view.select;
		});
	}
	return rowsSource(() => alasql.databases[databaseid].tables[tableid].data);
}

function functionSource(alasql, item) {
	const name = item.funcid.toUpperCase();
	const args = item.args || [];
	const arg = i => (args[i] ? args[i].toJS('query.oldscope') : 'null');
	const values = arg(0) + ',' + arg(1);
	// Calls the function with a callback. Without one it gives the arguments, to open a source with
	const call = new Function(
		'query,params,cb,idx,alasql',
		'if(cb)return alasql.from[' +
			JSON.stringify(name) +
			'](' +
			values +
			',cb,idx,query);return [' +
			values +
			'];'
	);
	// A subquery in an argument finds this.queriesfn on the current run.
	const read = (params, cb, idx, query) => call.call(query, query, params, cb, idx, alasql);
	const byCallback = callbackSource(read);

	return (params, async, query, idx, cb) => {
		// The function can be replaced after the query was compiled, so look it up for each run
		const source = !cb && sources.get(alasql.from[name]);
		if (source) return source.open(read(params, undefined, idx, query), async, query, idx);
		return byCallback(params, async, query, idx, cb);
	};
}

// FROM and JOIN bind the same kinds of input. Only the join conditions are compiled separately.
export function compileSource(alasql, bind, query, item, ofHead) {
	const yy = alasql.yy;
	const join = item instanceof yy.Join;
	const alias = query.columnScope.sources[query.sources.length].alias;
	const source = {
		alias,
		joinmode: join || item instanceof yy.Apply ? item.joinmode : 'INNER',
		onmiddlefn: returnTrue,
		srcwherefns: '',
		srcwherefn: returnTrue,
		datafn,
	};

	if (item instanceof yy.Apply) {
		// APPLY reads its SELECT per outer row in doJoin.
		source.applymode = item.applymode;
		source.applyselect = item.select.compile(query.database.databaseid);
		source.columns = source.applyselect.query.dirtyColumns ? [] : source.applyselect.query.columns;
		source.open = rowsSource(() => undefined);
		return source;
	}

	const input = join
		? item.table || item.select || item.param || item.func || item.variable || item.json
		: item;
	const databaseid = query.database.databaseid;
	if (!join || item.table) {
		source.databaseid = bind.table(input, databaseid).databaseid;
		source.tableid = input.tableid;
	}

	if (input instanceof yy.Table) {
		const {databaseid, tableid} = source;
		query.aliases[alias] = join ? {tableid, databaseid} : {tableid, databaseid, type: 'table'};
		source.open = tableSource(alasql, source, join);
		return source;
	}

	let type;
	const array = item.array;
	if (input instanceof yy.Select) {
		type = 'subquery';
		const statement = input.compile(databaseid);
		// Let SELECT * expand from the data when the subquery only knows some of its columns.
		source.columns = statement.query.dirtyColumns ? [] : statement.query.columns;
		source.open = selectSource(() => statement, ofHead);
	} else if (input instanceof yy.Search) {
		type = 'subsearch';
		const search = input.compile(databaseid);
		source.columns = [];
		source.open = rowsSource(params => search(params));
	} else if (input instanceof yy.ParamValue) {
		type = 'paramvalue';
		source.open = rowsSource(params => alasql.prepareFromData(params[input.param], array));
	} else if (input instanceof yy.VarValue) {
		type = 'varvalue';
		source.open = rowsSource((params, query, idx) => {
			const data = alasql.vars[input.variable];
			// doJoin finds a missing FROM input itself. A JOIN builds its index or filters first
			if (join && data === undefined) {
				throw new Error('Data source number ' + idx + ' in undefined');
			}
			return alasql.prepareFromData(data, array);
		});
	} else if (input instanceof yy.Json) {
		type = 'json';
		const value = new Function('query,params,alasql', 'return ' + input.toJS());
		source.open = rowsSource((params, query) =>
			alasql.prepareFromData(value.call(query, query, params, alasql), array)
		);
	} else if (input.inserted) {
		type = 'inserted';
		source.open = rowsSource(() => alasql.prepareFromData(alasql.inserted, array));
	} else if (input instanceof yy.FromData) {
		type = 'fromdata';
		source.open = rowsSource(() => input.data);
	} else if (input instanceof yy.FuncValue) {
		type = 'funcvalue';
		source.open = functionSource(alasql, input);
	} else {
		throw new Error('Wrong table at FROM');
	}
	query.aliases[alias] = {type};
	return source;
}
