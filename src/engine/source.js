import {returnTrue} from '../utils/helpers.js';

// A source gives the rows of one run: open returns an array, or a promise of an array when the
// rows come later. { open(args, async, query, idx) }

export function asError(err) {
	return err instanceof Error ? err : new Error(err);
}

export function reportError(err, query) {
	if (query && query.cb) query.cb(null, asError(err));
	else throw asError(err);
}

// The source behind each file function of alasql.from, so functionSource can open it without a
// callback. whileReading, when a source has it, gives what a statement returns until the rows are in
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

		// An error thrown by cb is not caught here. It leaves the promise as an uncaught exception,
		// as it did from the read callback of a file before.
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

function rowsSource(rows) {
	return (params, async, query, idx) => rows(params, query, idx);
}

/*
	Storage engines and the functions of alasql.from answer through a callback. In 4.x the
	statement ran inside that callback, so its result was what the callback gave back, and what
	the function returned was what the statement returned. Most functions end with
	return cb(rows). Some return null, nothing or the rows. An async function gives a promise of
	what cb gave. The callback now gives an object to stand for the result, which has a then for
	an async function, and any other return value is kept for runQuery (#3370).
*/
function callbackSource(read) {
	return (params, async, query, idx) =>
		callbackRows((done, fail) => {
			const result = {then: (resolve, reject) => query.outcome().then(resolve, reject)};
			const value = read(
				params,
				(rows, err) => {
					// Engines and table functions pass the source index as their second argument.
					if (err instanceof Error) fail(err);
					else done(rows);
					return result;
				},
				idx,
				query
			);
			if (value !== result) keepReturned(query, idx, value);
		});
}

function keepReturned(query, idx, value) {
	if (value === undefined && query.returned) value = query.returned.value;
	query.returned = {value, last: idx === query.sources.length - 1};
}

// Something that answers through a callback, before or after it returns. Only create a promise
// if it hasn't answered yet.
function callbackRows(read) {
	let answer, resolve, reject;
	read(
		rows => (resolve ? resolve(rows) : (answer = answer || {rows})),
		error => (reject ? reject(error) : (answer = answer || {error}))
	);
	if (!answer) {
		return new Promise((res, rej) => {
			resolve = res;
			reject = rej;
		});
	}
	if ('error' in answer) throw answer.error;
	return answer.rows;
}

// What the SELECT of an APPLY gives for one outer row, or a promise of it when one of its
// sources answers later
export function statementRows(statement, params, outer) {
	return callbackRows((done, fail) =>
		statement(params, (data, err) => (err ? fail(err) : done(data)), outer)
	);
}

// A SELECT read as a table gives its rows, whatever modifier it has of its own. The part that
// the head of (part) UNION ... reads gets the outer row of the head.
const asTable = {modifier: 'RECORDSET'};

function selectSource(source, statementOf, ofHead) {
	source.statementOf = statementOf;
	return (params, async, query) =>
		callbackRows((done, fail) => {
			let insync = true;
			const answer = (data, err) => {
				if (!err) done(data && data.data);
				// 4.x: see errorsToCallback
				else if (insync) reportError(err, query);
				else fail(asError(err));
			};
			statementOf()(params, answer, ofHead ? query.oldscope : undefined, asTable);
			insync = false;
		});
}

/*
	4.x: when a statement has a callback and every source answers at once, an error is thrown and
	not given to the callback. Only a SELECT without sources gives it to the callback, and so does
	a SELECT that reads such a SELECT as its last source, which ran inside that callback (#2652).
*/
export function errorsToCallback(query) {
	const last = query.sources[query.sources.length - 1];
	return !last || (!!last.statementOf && errorsToCallback(last.statementOf().query));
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
		return selectSource(source, () => {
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

	return (params, async, query, idx) => {
		// The function can be replaced after the query was compiled, so look it up for each run
		const source = sources.get(alasql.from[name]);
		if (!source) return byCallback(params, async, query, idx);
		const rows = source.open(read(params, undefined, idx, query), async, query, idx);
		if (rows instanceof Promise && source.whileReading) {
			keepReturned(query, idx, source.whileReading());
		}
		return rows;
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
		source.open = selectSource(source, () => statement, ofHead);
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
