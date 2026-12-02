// What one run of a statement holds. A compiled statement is shared by the statement cache and
// by alasql.compile(), so nothing of a run is written to it or to the parsed statement (#2667).
export class RunContext {
	constructor(params, db, cb) {
		this.params = params;
		this.db = db;
		this.outer = null;
		this.caches = {};
		this.cb = cb;
		this.limit = undefined;
		this.offset = undefined;
		this.top = undefined;
	}
}
