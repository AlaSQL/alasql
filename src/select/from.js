import {escapeq, returnTrue} from '../utils/helpers.js';

export default function install(alasql, internal) {
	var yy = alasql.yy;
	/*
//
// Select compiler part for Alasql.js
// Date: 03.11.2014
// (c) 2014, Andrey Gershun
//
*/

	/* global yy, alasql, Mongo, returnTrue */

	// A SELECT read as a table gives its rows, whatever modifier it has of its own
	const asTable = {modifier: 'RECORDSET'};

	// Rows of a SELECT read as a table: a subquery in FROM or JOIN, or a view. They come through
	// the callback, so a SELECT that reads a file gives them once the file is read (#3144). The
	// part that the head of (part) UNION ... reads gets the outer row of the head
	function selectDatafn(statementOf, ofHead) {
		return (query, params, cb, idx, alasql) => {
			let res;
			statementOf()(
				query.params,
				(data, err) => {
					// An error after a file source goes to the caller of the query around it (#3155)
					if (err) {
						if (query.cb) return query.cb(null, err);
						throw err;
					}
					res = data.data;
					if (cb) res = cb(res, idx, query);
				},
				ofHead ? query.oldscope : undefined,
				asTable
			);
			return res;
		};
	}

	// Rows of a view in FROM or JOIN. Its select is compiled on first use, and again after a schema change
	function viewDatafn(source) {
		return selectDatafn(() => {
			const table = alasql.databases[source.databaseid].tables[source.tableid];
			if (
				table.viewSelect &&
				(!table.select || table.selectSchemaVersion !== alasql.schemaVersion)
			) {
				table.select = table.viewSelect.compile(table.viewDatabaseid, undefined, false);
				table.selectSchemaVersion = alasql.schemaVersion;
			}
			return table.select;
		});
	}

	yy.Select.prototype.compileFrom = function (query) {
		const self = this;
		query.sources = [];
		query.aliases = {};

		if (!self.from) return;

		self.from.forEach((tq, i) => {
			// the key of its row, which bind.scope decided: the scope lists FROM, then JOIN (#2604)
			const alias = query.columnScope.sources[i].alias;
			if (tq instanceof yy.Table) {
				query.aliases[alias] = {
					tableid: tq.tableid,
					databaseid: internal.bind.table(tq, query.database.databaseid).databaseid,
					type: 'table',
				};
			} else if (tq instanceof yy.Select) {
				query.aliases[alias] = {type: 'subquery'};
			} else if (tq instanceof yy.Search) {
				query.aliases[alias] = {type: 'subsearch'};
			} else if (tq instanceof yy.ParamValue) {
				query.aliases[alias] = {type: 'paramvalue'};
			} else if (tq instanceof yy.FuncValue) {
				query.aliases[alias] = {type: 'funcvalue'};
			} else if (tq instanceof yy.VarValue) {
				query.aliases[alias] = {type: 'varvalue'};
			} else if (tq instanceof yy.FromData) {
				query.aliases[alias] = {type: 'fromdata'};
			} else if (tq instanceof yy.Json) {
				query.aliases[alias] = {type: 'json'};
			} else if (tq.inserted) {
				query.aliases[alias] = {type: 'inserted'};
			} else {
				throw new Error('Wrong table at FROM');
			}

			const source = {
				alias: alias,
				// a subquery or a function in FROM has no database of its own: the query's database
				databaseid: internal.bind.table(tq, query.database.databaseid).databaseid,
				tableid: tq.tableid,
				joinmode: 'INNER',
				onmiddlefn: returnTrue,
				srcwherefns: '', // for optimization
				srcwherefn: returnTrue,
			};

			if (tq instanceof yy.Table) {
				source.columns = alasql.databases[source.databaseid].tables[source.tableid].columns;
				if (
					alasql.options.autocommit &&
					alasql.databases[source.databaseid].engineid &&
					!alasql.databases[source.databaseid].tables[source.tableid].view
				) {
					source.datafn = (query, params, cb, idx, alasql) => {
						return alasql.engines[alasql.databases[source.databaseid].engineid].fromTable(
							source.databaseid,
							source.tableid,
							cb,
							idx,
							query
						);
					};
				} else if (alasql.databases[source.databaseid].tables[source.tableid].view) {
					source.datafn = viewDatafn(source);
				} else {
					source.datafn = (query, params, cb, idx, alasql) => {
						let res = alasql.databases[source.databaseid].tables[source.tableid].data;
						if (cb) res = cb(res, idx, query);
						return res;
					};
				}
			} else if (tq instanceof yy.Select) {
				const subquery = tq.compile(query.database.databaseid);
				// If the subquery could not resolve all its columns at compile time
				// (e.g. SELECT * over parameter data), its columns list is incomplete,
				// so leave the columns unknown and let SELECT * expand from the data
				source.columns = subquery.query.dirtyColumns ? [] : subquery.query.columns;

				source.datafn = selectDatafn(() => subquery, self.parenthesised);
			} else if (tq instanceof yy.Search) {
				source.subsearch = tq;
				source.columns = [];
				source.datafn = (query, params, cb, idx, alasql) => {
					let res;
					source.subsearch.execute(query.database.databaseid, query.params, data => {
						res = data;
						if (cb) res = cb(res, idx, query);
					});
					return res;
				};
			} else if (tq instanceof yy.ParamValue) {
				let ps = `var res = alasql.prepareFromData(params['${escapeq(tq.param)}']`;
				if (tq.array) ps += ',true';
				ps += ');if(cb)res=cb(res,idx,query);return res';
				source.datafn = new Function('query,params,cb,idx,alasql', ps);
			} else if (tq.inserted) {
				let ps = 'var res = alasql.prepareFromData(alasql.inserted';
				if (tq.array) ps += ',true';
				ps += ');if(cb)res=cb(res,idx,query);return res';
				source.datafn = new Function('query,params,cb,idx,alasql', ps);
			} else if (tq instanceof yy.Json) {
				let ps = 'var res = alasql.prepareFromData(' + tq.toJS();
				if (tq.array) ps += ',true';
				ps += ');if(cb)res=cb(res,idx,query);return res';
				source.datafn = new Function('query,params,cb,idx,alasql', ps);
			} else if (tq instanceof yy.VarValue) {
				let ps = `var res = alasql.prepareFromData(alasql.vars['${tq.variable}']`;
				if (tq.array) ps += ',true';
				ps += ');if(cb)res=cb(res,idx,query);return res';
				source.datafn = new Function('query,params,cb,idx,alasql', ps);
			} else if (tq instanceof yy.FuncValue) {
				let ps = 'var res=alasql.from[' + JSON.stringify(tq.funcid.toUpperCase()) + '](';

				if (tq.args && tq.args.length > 0) {
					if (tq.args[0]) {
						ps += tq.args[0].toJS('query.oldscope') + ',';
					} else {
						ps += 'null,';
					}

					if (tq.args[1]) {
						ps += tq.args[1].toJS('query.oldscope') + ',';
					} else {
						ps += 'null,';
					}
				} else {
					ps += 'null,null,';
				}
				ps += 'cb,idx,query); return res';
				source.datafn = new Function('query,params,cb,idx,alasql', ps);
			} else if (tq instanceof yy.FromData) {
				source.datafn = (query, params, cb, idx, alasql) => {
					let res = tq.data;
					if (cb) res = cb(res, idx, query);
					return res;
				};
			} else {
				throw new Error('Wrong table at FROM');
			}
			query.sources.push(source);
		});
		query.defaultTableid = query.sources[0].alias;
	};

	alasql.prepareFromData = function (data, array) {
		let res = data;
		if (typeof data === 'string') {
			res = data.split(/\r?\n/);
			if (array) {
				res = res.map(item => [item]);
			}
		} else if (array) {
			res = data.map(item => [item]);
		} else if (typeof data === 'object' && !Array.isArray(data)) {
			if (
				typeof Mongo !== 'undefined' &&
				typeof Mongo.Collection !== 'undefined' &&
				data instanceof Mongo.Collection
			) {
				res = data.find().fetch();
			} else {
				res = [];
				for (const key in data) {
					if (data.hasOwnProperty(key)) res.push([key, data[key]]);
				}
			}
		}
		return res;
	};

	internal.selectDatafn = selectDatafn;
	internal.viewDatafn = viewDatafn;
}
