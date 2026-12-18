import {Node} from '../expression/node.js';
import {RunContext} from '../engine/runcontext.js';

export default function install(alasql, internal) {
	var yy = alasql.yy;
	/*
//
// EXISTS and other subqueries functions for AlaSQL.js
// Date: 03.11.2014
// (c) 2014, Andrey Gershun
// Modified by: Midwayne
//
*/

	yy.ExistsValue = class ExistsValue extends Node {
		toString() {
			return 'EXISTS(' + this.value.toString() + ')';
		}

		toType() {
			return 'boolean';
		}

		toJS(context, tableid, defcols) {
			const outerContext = context === 'g' ? '(this.groupSources.get(g) || g)' : context;
			return `this.queriesfn[${this.value.queriesidx}].get(this.ctx, ${outerContext})`;
		}
	};

	yy.ExistsValue.children = ['value'];

	//
	// Prepare subqueries and EXISTS
	//
	alasql.precompile = function (statement, databaseid, params) {
		if (!statement) return;
		statement.params = params;
		// IF, WHILE and PRINT run their code bound to the parsed statement, so the run context is
		// found there, as the parameters are
		statement.ctx = new RunContext(params);
		// The subqueries outside any SELECT, as in IF, WHILE and PRINT. A SELECT compiles its own.
		if (statement.queries) {
			statement.queriesfn = internal.compileSubqueries(
				statement.queries,
				databaseid || statement.database.databaseid
			);
		}
	};
}
