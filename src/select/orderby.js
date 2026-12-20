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
	yy.Select.prototype.compileOrder = function (query, params) {
		var self = this;
		self.orderColumns = [];
		// A position counts in the columns of the first SELECT, also when the head of
		// (part) UNION ... reads that SELECT as its source
		var columns = self.columns;
		for (var select = self; select.parenthesised; select = select.from[0]) {
			columns = select.from[0].columns;
		}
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

			var items = [];
			this.order.forEach(function (ord) {
				// console.log(ord instanceof yy.Expression);
				// console.log(ord.toJS('a',''));
				// console.log(ord.expression instanceof yy.Column);

				if (ord.expression instanceof yy.NumValue) {
					// Validate that column number is at least 1
					if (ord.expression.value < 1) {
						throw new Error(
							`Invalid column number ${ord.expression.value}. Column numbers must be at least 1.`
						);
					}

					var v = columns[ord.expression.value - 1];
					// Check if we're dealing with SELECT * case
					var hasWildcard =
						columns.length === 1 && columns[0] instanceof yy.Column && columns[0].columnid === '*';

					if (hasWildcard) {
						// With SELECT *, use positional ordering (resolved at runtime)
						// Skip validation as we don't know the column count at compile time
						v = {_useColumnIndex: true, columnIndex: ord.expression.value - 1};
					} else {
						// With explicit columns, validate the column number
						if (ord.expression.value > columns.length) {
							throw new Error(
								`You are trying to order by column number ${ord.expression.value} but you have only selected ${columns.length} columns.`
							);
						}
						// Also check if the resolved column is a wildcard (shouldn't happen but be safe)
						if (v instanceof yy.Column && v.columnid === '*') {
							v = {_useColumnIndex: true, columnIndex: ord.expression.value - 1};
						}
					}
				} else if (ord.expression instanceof yy.StringValue) {
					// Treat quoted strings in ORDER BY as column references
					var v = new yy.Column({columnid: ord.expression.value});
				} else {
					var v = ord.expression;
				}
				self.orderColumns.push(v);

				// Date conversion - get columnid based on expression type
				var valueOf = false;
				var columnid;
				if (ord.expression instanceof yy.Column) {
					columnid = ord.expression.columnid;
				} else if (ord.expression instanceof yy.ParamValue) {
					columnid = params[ord.expression.param];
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
			var s = internal.compare.v4.orderJS(items, function (side, i) {
				return side + '[' + i + ']';
			});
			query.orderfns = s;
			return new Function('a,b', 'var y;' + s);
		}
	};
}
