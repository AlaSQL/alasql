// A source gives the rows of one run: open returns an array, or a promise of an array when the
// rows come later. { open(args, async, query, idx) }

export function reportError(err, query) {
	const error = err instanceof Error ? err : new Error(err);
	if (query && query.cb) query.cb(null, error);
	else throw error;
}

// Turns a source into a function of alasql.from, called as (arg, opts, cb, idx, query)
export function fromSource(source) {
	return function (arg, opts, cb, idx, query) {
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

		// An error thrown by cb is not caught here (#2652). It leaves the promise as an uncaught
		// exception, as it did from the read callback of a file before.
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
	};
}
