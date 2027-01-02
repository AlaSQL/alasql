// What one run of a statement holds. A compiled statement is shared by the statement cache and
// by alasql.compile(), so nothing of a run is written to it or to the parsed statement (#2667).
export class RunContext {
	constructor(params, db, cb, caches) {
		this.params = params;
		this.db = db;
		this.outer = null;
		// The results of the subqueries that run once per run of the statement, by subquery
		this.caches = caches || new Map();
		this.cb = cb;
		this.limit = undefined;
		this.offset = undefined;
		this.top = undefined;
	}

	// The context of a run of a subquery for one outer row. It shares the parameters, the
	// database and the caches of this run.
	child(outer) {
		const ctx = new RunContext(this.params, this.db, undefined, this.caches);
		ctx.outer = outer;
		return ctx;
	}
}
