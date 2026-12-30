/*
	A subquery in an expression, compiled once (#3164). The parser gives it its kind where it
	adds it to the list of its SELECT (#2666), and the kind says what the expression reads:

	  SCALAR  (SELECT ...)           the first column of the first row
	  IN      IN and NOT IN          a lookup in the values of the first column
	  ALL     ALL, SOME and ANY      the values of the first column
	  EXISTS  EXISTS                 whether there is a row

	Whether a result is kept for the rest of the run is decided when the subquery is compiled.
	In a SELECT, a subquery runs once per run when it reads no outer row (the binding marks it
	correlated) and calls no function that gives a new value per call; else it runs per call.
	IN and NOT IN run once per run when they read no outer row, also when they call such a
	function, as in 4.x.
	Outside a SELECT (UPDATE, DELETE, INSERT VALUES, SET, IF, WHILE, PRINT) IN and NOT IN are
	kept and the other kinds run per call, as in 4.x. UPDATE itself runs its uncorrelated
	subqueries once, before the first row changes (#3145).

	INSERT, CREATE VERTEX and CREATE EDGE in parentheses have no kind. The expression calls the
	compiled statement.
*/

export default function install(alasql, internal) {
	const volatile = new Set([
		'RANDOM',
		'NEWID',
		'UUID',
		'GEN_RANDOM_UUID',
		'NOW',
		'GETDATE',
		'CURRENT_TIMESTAMP',
	]);

	const kinds = {
		SCALAR: rs => alasql.utils.flatArray(rs)[0],
		// A kept result is asked once per row, so it is a Set
		IN(rs, kept) {
			const values = alasql.utils.flatArray(rs);
			if (kept) return new Set(values);
			return {has: v => values.indexOf(v) > -1};
		},
		ALL: rs => alasql.utils.flatArray(rs),
		EXISTS: rs => rs.data.length > 0,
	};

	class Subquery {
		constructor(statement, kind, correlated, cache) {
			this.statement = statement;
			this.kind = kind;
			this.correlated = correlated;
			this.cache = cache;
			this.firstRow = kind === 'EXISTS' && firstRowDecides(statement.query);
		}

		// The rows of one run for the outer row
		run(ctx, outer) {
			// An engine can call back at once without returning the callback's result.
			// Only the callback tells us whether the rows are ready for the expression.
			const child = ctx.child(outer);
			let result, error;
			function done(rows, err) {
				result = rows;
				error = err;
			}
			child.cb = done;
			const returned = this.statement(ctx.params, undefined, outer, {
				modifier: 'RECORDSET',
				ctx: child,
				firstRow: this.firstRow,
			});
			if (error) throw error;
			if (result === undefined) {
				// 4.x: a function can return its rows and never call back (#3370)
				if (Array.isArray(returned)) return returned;
				child.cancelled = true;
				throw new Error(
					'A subquery in an expression cannot read an asynchronous source. Read the rows first and pass them as a parameter.'
				);
			}
			return result;
		}

		// What the expression reads
		get(ctx, outer) {
			if (!this.cache) return kinds[this.kind](this.run(ctx, outer), false);
			let value = ctx.caches.get(this);
			if (value === undefined && !ctx.caches.has(this)) {
				value = kinds[this.kind](this.run(ctx, outer), true);
				ctx.caches.set(this, value);
			}
			return value;
		}
	}

	// Whether there is a row as soon as one row passes WHERE. Grouping, a set operation, OFFSET,
	// PERCENT and PIVOT can turn rows into none, a sorted join collects its rows first, and INTO
	// writes every row.
	function firstRowDecides(q) {
		return !(
			q.groupfn ||
			q.unionfn ||
			q.unionallfn ||
			q.exceptfn ||
			q.intersectfn ||
			q.offset ||
			q.offsetParam !== undefined ||
			q.percent ||
			q.joinsorted ||
			q.pivotfn ||
			q.intofn
		);
	}

	function callsVolatile(select) {
		let found = false;
		select.walk(node => {
			if (found) return false;
			found =
				node instanceof alasql.yy.FuncValue &&
				!alasql.fn[node.funcid] &&
				volatile.has(node.funcid.toUpperCase());
		});
		return found;
	}

	/**
	 * Compiles the subqueries of a list
	 * @param {object[]} queries The list of a SELECT or of a statement, as the parser made it
	 * @param {string} databaseid
	 * @param {boolean} inSelect Whether it is the list of a SELECT
	 * @returns {Array} A Subquery for each subquery with a kind, the compiled statement for the rest
	 */
	internal.compileSubqueries = function (queries, databaseid, inSelect) {
		return queries.map(q => {
			const statement = q.compile(databaseid);
			if (!q.kind) return statement;
			const correlated = !!statement.query.columnScope.correlated;
			const cache = inSelect
				? !correlated && (q.kind === 'IN' || !callsVolatile(q))
				: q.kind === 'IN';
			return new Subquery(statement, q.kind, correlated, cache);
		});
	};
}
