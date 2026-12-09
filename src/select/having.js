export default function install(alasql, internal) {
	var yy = alasql.yy;
	/* global yy */

	// A name in HAVING that is not a column of a source table reads the SELECT alias
	// of that name, as in SQLite (#887). Aggregates and subqueries keep their own names.
	function resolveHavingAliases(node, query) {
		if (!node || typeof node !== 'object') return;
		if (node instanceof yy.Select || node instanceof yy.AggrValue) return;
		if (node instanceof yy.Column) {
			// A table that is not in FROM here can be one of the SELECT around this one (#3178). The
			// names of the sources, as tables of one name from two databases have other keys (#2604)
			node.maybeOuter =
				!!node.tableid && !query.columnScope.sources.some(s => s.name === node.tableid);
			var nick = query.groupColumns[node.columnid];
			if (
				!node.tableid &&
				nick !== undefined &&
				nick !== node.columnid &&
				!(query.columnScope && internal.bind.owner(query.columnScope, node.columnid))
			) {
				node.nick = nick;
			}
			return;
		}
		for (var key in node) {
			resolveHavingAliases(node[key], query);
		}
	}

	yy.Select.prototype.compileHaving = function (query) {
		if (this.having) {
			resolveHavingAliases(this.having, query);
			var s = this.having.toJS('g', -1);
			query.havingfns = s;
			//		console.log(s);
			return new Function('g,params,alasql', 'var y;return ' + s);
		}

		return function () {
			return true;
		};
	};
}
