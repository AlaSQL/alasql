import {setOwn} from '../utils/helpers.js';

/**
 * The OUTPUT clause of INSERT, UPDATE and DELETE (#2649)
 * @param {object} alasql
 * @param {object} internal
 * @param {object} output The parsed clause: columns, and intotable (with intocolumns) or intovar
 * @param {string} databaseid The database the statement runs in
 * @returns {function} (rows, params) => the output rows. rows holds {inserted, deleted} for each
 *   changed row. An INSERT gives only inserted and a DELETE only deleted, and INSERTED and DELETED
 *   both read that row. With INTO the rows are also written to the variable or table, and the
 *   statement still returns them as in 4.x.
 */
export function compileOutput(alasql, internal, output, databaseid) {
	var yy = alasql.yy;

	// A missing INTO table is an error before the statement changes any row
	if (output.intotable) {
		var into = internal.bind.table(output.intotable, databaseid);
		if (!into.db || !into.db.tables[into.tableid]) {
			throw new Error("Table '" + into.tableid + "' not exists");
		}
	}

	var columns = output.columns.map(function (col) {
		if (col instanceof yy.Column) {
			return {column: col};
		}
		// An expression reads INSERTED.x and DELETED.x from the pseudo-tables, and a bare x from the row
		return {
			name: col.as || col.toString(),
			fn: new Function('r,params,alasql', 'var y;return ' + col.toJS('r', '')),
		};
	});

	function outputRow(row, params) {
		var inserted = row.inserted || row.deleted;
		var deleted = row.deleted || row.inserted;
		var res = {};
		columns.forEach(function (c) {
			var col = c.column;
			if (col && col.columnid === '*') {
				for (var key in inserted) {
					setOwn(res, key, inserted[key]);
				}
			} else if (col) {
				var src = col.tableid === 'DELETED' ? deleted : inserted;
				setOwn(res, col.as || col.columnid, src[col.columnid]);
			} else {
				var r = Object.create(inserted);
				r.INSERTED = inserted;
				r.DELETED = deleted;
				setOwn(res, c.name, c.fn(r, params, alasql));
			}
		});
		return res;
	}

	return function (rows, params) {
		var res = rows.map(function (row) {
			return outputRow(row, params);
		});

		if (output.intovar) {
			if (output.method === '@') {
				alasql.vars[output.intovar] = res;
			} else {
				params[output.intovar] = res;
			}
			return res;
		}

		if (output.intotable) {
			var into = internal.bind.table(output.intotable, databaseid);
			var table = into.db && into.db.tables[into.tableid];
			if (!table) {
				throw new Error("Table '" + into.tableid + "' not exists");
			}
			table.dirty = true;
			res.forEach(function (row) {
				// A copy, so the returned rows and the rows of the table are not the same objects
				var r = {};
				if (output.intocolumns) {
					var values = Object.keys(row).map(function (key) {
						return row[key];
					});
					output.intocolumns.forEach(function (col, i) {
						setOwn(r, col.columnid, values[i]);
					});
				} else {
					for (var key in row) {
						setOwn(r, key, row[key]);
					}
				}
				if (table.insert) {
					table.insert(r);
				} else {
					table.data.push(r);
				}
			});
			return res;
		}

		return res;
	};
}
