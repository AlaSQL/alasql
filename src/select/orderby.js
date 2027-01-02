import {escapeq} from '../utils/helpers.js';

// Keep the first row of each DISTINCT value, and so its sort keys, as SQLite does.
// A Map, unlike an object, keeps integer-like keys in input order for a stable sort.
export function distinctIndexes(rows, keyOf) {
	const first = new Map();
	rows.forEach((row, i) => {
		const key = keyOf(row);
		if (!first.has(key)) first.set(key, i);
	});
	return Array.from(first.values());
}

// Shared with compileToJS, which embeds this function in the generated statement.
export function sortRows(rows, keys, compare) {
	// A function passed to .OrderBy() compares the rows themselves.
	if (!keys) return rows.sort(compare);
	// Each entry ends with the row. Only the preceding keys take part in comparisons.
	return keys.sort(compare).map(entry => entry[entry.length - 1]);
}

// Sorts the rows as sortRows does and moves a second array, with one item per row, the same way.
export function sortRowsWith(rows, keys, compare, beside) {
	const entries = keys || rows;
	const at = rows.map((row, i) => i).sort((a, b) => compare(entries[a], entries[b]));
	return {rows: at.map(i => rows[i]), beside: at.map(i => beside[i])};
}

export default function install(alasql, internal) {
	var yy = alasql.yy;

	// Does the expression read what the row of a set operation does not have: a column written
	// as source.column, or an aggregate?
	function readsBeyondRow(node) {
		var found = false;
		node.walk(function (n) {
			if ((n instanceof yy.Column && n.tableid) || n instanceof yy.AggrValue) found = true;
		});
		return found;
	}

	/*
		The function that makes the sort keys of one row, from what bind.order says each ORDER BY
		item refers to. It is the same for a plain query, a grouped query and a set operation.
		The function sees the source row (p) or the group (g), and the output row (r). The rows
		of a set operation have no source: there an expression reads the output row, with the
		names of its columns as columns.

		A number that points into a * is the key at that position of an output row. The keys are
		known here when every source of the query declares its columns. Else they are the keys of
		the first output row of the run, kept on the run (this) and used for every row.
	*/
	function compileOrderKeys(resolved, outs, place, query) {
		var names = false;
		var keys = resolved.map(function (to) {
			if (to.output !== undefined) return "r['" + escapeq(to.output) + "']";
			// The statement is cached, so the name is read from the parameters of each run
			if (to.param !== undefined) return "r[params['" + escapeq(to.param) + "']]";
			if (to.star !== undefined) {
				if (outs.keys) {
					return to.star < outs.keys.length
						? "r['" + escapeq(outs.keys[to.star]) + "']"
						: 'undefined';
				}
				names = true;
				return 'r[n[' + to.star + ']]';
			}
			if (to.group !== undefined) return internal.group.nameJS(query.group, to.group);
			if (place === 'grouped') {
				return internal.group.rewrite(to.expression, query, 'order').toJS('g', '');
			}
			if (place === 'set') {
				// The row of a set operation has no source and no group. An expression that reads
				// one has no value, and the item no effect
				return readsBeyondRow(to.expression) ? 'undefined' : to.expression.toJS('r', '');
			}
			return to.expression.toJS('p', query.defaultTableid, query.columnScope);
		});
		// Carry the row in the last slot to avoid a second allocation per sort entry.
		keys.push('r');
		return new Function(
			(place === 'grouped' ? 'g' : 'p') + ',r,params,alasql',
			'var y;' +
				(place === 'grouped' ? query.group.prelude : '') +
				(names ? 'var n=this.ordernames||(this.ordernames=Object.keys(r));' : '') +
				'return [' +
				keys.join(',') +
				']'
		);
	}

	yy.Select.prototype.compileOrder = function (query, params) {
		if (this.order) {
			//			console.log(990, this.order);
			if (
				this.order &&
				this.order.length == 1 &&
				this.order[0].expression &&
				typeof this.order[0].expression == 'function'
			) {
				//			console.log(991, this.order[0]);
				var func = this.order[0].expression;
				//			console.log(994, func);
				var nullsOrder =
					this.order[0].nullsOrder == 'FIRST' ? -1 : this.order[0].nullsOrder == 'LAST' ? +1 : 0;
				return function (a, b) {
					var ra = func(a),
						rb = func(b);
					if (nullsOrder) {
						if (ra == null) return rb == null ? 0 : nullsOrder;
						if (rb == null) return -nullsOrder;
					}
					if (ra > rb) return 1;
					if (ra == rb) return 0;
					return -1;
				};
			}

			// In a set operation ORDER BY reads the combined rows, after the operation
			var place =
				this.union || this.unionall || this.except || this.intersect
					? 'set'
					: this.group || query.selectGroup.length > 0
						? 'grouped'
						: 'plain';
			var outs = internal.bind.outputs(this, query);
			var resolved = [];
			var items = [];
			this.order.forEach(function (ord) {
				resolved.push(internal.bind.order(ord, outs, place));

				// Date conversion - get columnid based on expression type
				// The column of a parameter is not known yet, and it can hold dates
				var valueOf = ord.expression instanceof yy.ParamValue;
				var columnid;
				if (ord.expression instanceof yy.Column) {
					columnid = ord.expression.columnid;
				} else if (ord.expression instanceof yy.StringValue) {
					columnid = ord.expression.value;
				}
				if (columnid) {
					if (alasql.options.valueof) {
						valueOf = true;
					} else if (query.xcolumns[columnid]) {
						var dbtypeid = query.xcolumns[columnid].dbtypeid;
						if (
							dbtypeid == 'DATE' ||
							dbtypeid == 'DATETIME' ||
							dbtypeid == 'DATETIME2' ||
							dbtypeid == 'STRING' ||
							dbtypeid == 'NUMBER'
						)
							valueOf = true;
					}
				}

				items.push({
					direction: ord.direction,
					nullsOrder: ord.nullsOrder,
					nocase: ord.nocase,
					valueOf: valueOf,
				});
			});
			var s = internal.compare[internal.rules.compare].orderJS(items, function (side, i) {
				return side + '[' + i + ']';
			});
			query.orderfns = s;
			var orderfn = new Function('a,b', 'var y;' + s);
			var keysfn = compileOrderKeys(resolved, outs, place, query);
			if (place === 'set') query.setorderkeysfn = keysfn;
			else query.orderkeysfn = keysfn;
			if (place === 'grouped') {
				// for compileToJS, which sorts source rows with these keys (group.byName)
				query.group.orderkeysOfRow = function () {
					return internal.group.byName(query.group, function () {
						return compileOrderKeys(resolved, outs, place, query);
					});
				};
			}
			return orderfn;
		}
	};
}
