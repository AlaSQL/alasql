/*
	The aggregates (#2660)

	Every aggregate has the same three functions:

	  init(options)          the state of a group that has read no row. options are the clauses
	                         of the call: {separator, direction}
	  step(state, ...args)   the state after one more row. It returns the state
	  result(state)          the value of the aggregate

	The state of each aggregate of a group is in g.aggs[j] (groupby.js). For most aggregates
	the state is the value. One that has a last step says so (finish): its result is worked
	out when all rows are read, and takes the place of the state.

	The functions are the reference. An aggregate can also have its step as text (firstJS for
	the first row of a group, stepJS for the rows after it), which groupby.js writes into the
	function that reads the rows: a call per row and aggregate costs too much there. The text
	gets the name of the state (s) and what the row gives as code (x, see readsOf in
	groupby.js). The text keeps the state in a value where the function has an object.
	AVG and DISTINCT keep the rest in g.help.

	The built-ins keep the type rules of 4.x, also where a result is not what SQL says: SUM of
	one text is that text, MIN and MAX leave text out, TOTAL of two texts is 0.
*/
export default function install(alasql, internal) {
	// The state of an aggregate that has read no row, where no value can say so
	const NONE = Object.freeze({});

	const isNumber = v => typeof v == 'number';
	const isMissing = v => typeof v == 'undefined' || v === null;
	// neither a number nor an object, or NULL
	const noAmount = v => v == null || (typeof v !== 'number' && typeof v !== 'object');

	const SUM = {
		init: () => NONE,
		step(state, value) {
			if (state === NONE) {
				if (value instanceof Date) return undefined;
				return value || isNumber(value) ? value : undefined;
			}
			if (state == null && value == null) return undefined;
			if (typeof state === 'bigint' || typeof value === 'bigint') {
				return BigInt(state) + BigInt(value);
			}
			if (noAmount(state) && noAmount(value)) return undefined;
			if (noAmount(state) && isNumber(value)) return value;
			if (isNumber(state) && value == null) return state;
			// a date and + would make a text
			if (state instanceof Date || value instanceof Date) return undefined;
			return state + (value || 0);
		},
		result: state => (state === NONE ? 0 : state),

		firstJS: (s, x) =>
			`${s}=(y=${x.v},(y instanceof Date)?undefined:((y||typeof y=='number')?y:undefined));`,
		stepJS(s, x) {
			return `{
				const __g_colas = ${s};
				const __colexp = ${x.v};
				const __typeof_colexp = typeof __colexp;
				if (__g_colas == null && __colexp == null) {
					${s} = undefined;
				} else if (typeof __g_colas === 'bigint' || typeof __colexp === 'bigint') {
					${s} = BigInt(__g_colas) + BigInt(__colexp);
				} else if ((typeof __g_colas !== 'object' && typeof __g_colas !== 'number' && __typeof_colexp !== 'object' && __typeof_colexp !== 'number') ||
					(__g_colas == null || (typeof __g_colas !== 'number' && typeof __g_colas !== 'object')) && (__colexp == null || (__typeof_colexp !== 'number' && __typeof_colexp !== 'object'))) {
					${s} = undefined;
				} else if (typeof __g_colas !== 'object' && typeof __g_colas !== 'number' && __typeof_colexp == 'number') {
					${s} = __colexp;
				} else if (typeof __g_colas == 'number' && __colexp == null) {
					${s} = __g_colas;
				} else if (__g_colas == null && __typeof_colexp == 'number') {
					${s} = __colexp;
				} else if (__g_colas instanceof Date || __colexp instanceof Date) {
					${s} = undefined;
				} else {
					${s} += __colexp || 0;
				}
			}`;
		},
	};

	const TOTAL = {
		init: () => NONE,
		step(state, value) {
			if (state === NONE) return value || isNumber(value) ? value : 0;
			const numeric = v => typeof v == 'string' && !isNaN(v);
			if (numeric(state) && numeric(value)) return Number(state) + Number(value);
			if (typeof state === 'bigint' || typeof value === 'bigint') {
				return BigInt(state || 0) + BigInt(value || 0);
			}
			if (typeof state == 'string' && typeof value == 'string') return 0;
			if (typeof state == 'string' && isNumber(value)) return value;
			if (typeof value == 'string' && isNumber(state)) return state;
			return state + (value || 0);
		},
		result: state => (state === NONE ? 0 : state),

		firstJS: (s, x) => `${s}=(y=${x.v},y||typeof y=='number'?y:0);`,
		stepJS: (s, x) => `{
				const __g_colas = ${s};
				const __colexp = ${x.v};
				const __typeof_g_colas = typeof __g_colas;
				const __typeof_colexp = typeof __colexp;
				if (__typeof_g_colas === 'string' && !isNaN(__g_colas) && typeof Number(__g_colas) === 'number' &&
					__typeof_colexp === 'string' && !isNaN(__colexp) && typeof Number(__colexp) === 'number') {
					${s} = Number(__g_colas) + Number(__colexp);
				} else if (__typeof_g_colas === 'bigint' || __typeof_colexp === 'bigint') {
					${s} = BigInt(__g_colas || 0) + BigInt(__colexp || 0);
				} else if (__typeof_g_colas === 'string' && __typeof_colexp === 'string') {
					${s} = 0;
				} else if (__typeof_g_colas === 'string' && __typeof_colexp === 'number') {
					${s} = __colexp;
				} else if (__typeof_colexp === 'string' && __typeof_g_colas === 'number') {
					${s} = __g_colas;
				} else {
					${s} += __colexp || 0;
				}
			}`,
	};

	// MIN and MAX: a number, a bigint, a date, or the number of any other object. The first
	// value of a group is taken even when it is 0 or 0n, which are falsy (#2967)
	const extreme = (better, op) => ({
		init: () => NONE,
		step(state, value) {
			if (state === NONE) {
				const counts =
					value !== null &&
					(isNumber(value) || typeof value == 'bigint' || typeof value == 'object');
				return counts ? value : undefined;
			}
			let y, take;
			if (state == null && value !== null) {
				y = value;
				take = y || y === 0 || typeof y == 'bigint';
			} else if (state !== null && value == null) {
				take = y = state;
			} else {
				y = value;
				take = better(y, state);
			}
			if (take) {
				if (isNumber(y) || typeof y == 'bigint') return y;
				if (typeof y == 'object') return y instanceof Date ? y : Number(y);
				return state;
			}
			const isObject = state !== null && typeof state == 'object';
			return isObject && !(y instanceof Date) ? Number(state) : state;
		},
		result: state => (state === NONE ? undefined : state),

		firstJS: (s, x) =>
			`${s}=(y=${x.v},y!==null&&(typeof y=='number'||typeof y=='bigint'||(typeof y=='object'&&(typeof Number(y)=='number'||y instanceof Date)))?y:undefined);`,
		stepJS(s, x) {
			return `y = ${x.v};
			if ((${s} == null && y !== null) ? y || y === 0 || typeof y == 'bigint' :
				(${s} !== null && y == null) ? y = ${s} :
				(y ${op} ${s})) {
				if (typeof y == 'number' || typeof y == 'bigint') {
					${s} = y;
				} else if (typeof y == 'object' && y instanceof Date) {
					${s} = y;
				} else if (typeof y == 'object' && typeof Number(y) == 'number') {
					${s} = Number(y);
				}
			} else if (${s} !== null && typeof ${s} == 'object' && y instanceof Date) {
				${s} = ${s};
			} else if (${s} !== null && typeof ${s} == 'object') {
				${s} = Number(${s});
			}`;
		},
	});

	const FIRST = {
		init: () => NONE,
		step: (state, value) => (state === NONE ? value : state),
		result: state => (state === NONE ? undefined : state),
		firstJS: (s, x) => `${s}=${x.v};`,
		stepJS: () => '',
	};

	const LAST = {
		init: () => NONE,
		step: (state, value) => value,
		result: state => (state === NONE ? undefined : state),
		firstJS: (s, x) => `${s}=${x.v};`,
		stepJS: (s, x) => `${s}=${x.v};`,
	};

	const ARRAY = {
		init: () => NONE,
		step(state, value) {
			if (state === NONE) return [value];
			state.push(value);
			return state;
		},
		result: state => (state === NONE ? undefined : state),
		firstJS: (s, x) => `${s}=[${x.v}];`,
		stepJS: (s, x) => `${s}.push(${x.v});`,
	};

	// COUNT(*) counts rows: its value is one that is never NULL (x.star in the text)
	const COUNT = {
		init: () => 0,
		step: (state, value) => (isMissing(value) ? state : state + 1),
		result: state => state,
		firstJS: (s, x) =>
			x.star ? `${s}=1;` : `${s}=(typeof ${x.v}=="undefined"||${x.v}===null)?0:1;`,
		stepJS: (s, x) => (x.star ? `${s}++;` : `if(typeof ${x.v}!="undefined"&&${x.v}!==null)${s}++;`),
	};

	// The state of AVG is {avg, sum, count}. The average is worked out with every row. A date
	// has no average. Of one row it is the value of that row as it is, text too.
	// The text keeps sum and count in places of their own (c.sum, c.count), and its state is
	// the average
	const AVG = {
		init: () => ({avg: undefined, sum: undefined, count: undefined}),
		step(state, value) {
			const isDate = value instanceof Date;
			if (state.count === undefined) {
				state.avg = isDate ? undefined : value;
				state.sum = isDate ? undefined : value || 0;
				state.count = isMissing(value) ? 0 : 1;
				return state;
			}
			state.count += isMissing(value) ? 0 : 1;
			if (isDate || (state.sum && state.sum instanceof Date)) {
				state.sum = undefined;
				state.avg = undefined;
			} else if (typeof state.sum === 'bigint' || typeof value === 'bigint') {
				state.sum = BigInt(state.sum) + BigInt(value || 0);
				state.avg = state.sum / BigInt(state.count);
			} else {
				state.sum += value || 0;
				state.avg = state.sum / state.count;
			}
			return state;
		},
		result: state => state.avg,

		parts: ['sum', 'count'],
		firstJS: (s, x, c) =>
			`${s}=(function(){var t=${x.v};return (t instanceof Date)?undefined:t;})();` +
			`${c.sum}=(function(){var t=${x.v};return (t instanceof Date)?undefined:(t||0);})();` +
			`${c.count}=(typeof ${x.v}=="undefined"||${x.v}===null)?0:1;`,
		stepJS: (s, x, c) => `
			y = (${x.v});
			${c.count} += (typeof y == "undefined" || y === null) ? 0 : 1;
			if (y instanceof Date || (${c.sum} && ${c.sum} instanceof Date)) {
				${c.sum} = undefined;
				${s} = undefined;
			} else if (typeof ${c.sum} === 'bigint' || typeof y === 'bigint') {
				${c.sum} = BigInt(${c.sum});
				${c.sum} += BigInt(y || 0);
				${s} = BigInt(${c.sum}) / BigInt(${c.count});
			} else {
				${c.sum} += (y || 0);
				${s} = ${c.sum} / ${c.count};
			}`,
	};

	// The state of GROUP_CONCAT is what alasql.aggr.GROUP_CONCAT keeps: the values that are
	// not NULL, with the separator and the direction of the call
	const GROUP_CONCAT = {
		finish: true,
		init: options => ({
			values: [],
			separator: options.separator === undefined ? ',' : options.separator,
			orderDirection: options.direction,
		}),
		step(state, value) {
			if (value !== null && value !== undefined) state.values.push(value);
			return state;
		},
		result(state) {
			// 4.x: no state gives no text, and a text is a result already (#3268)
			if (state === null || state === undefined) return undefined;
			if (typeof state === 'string') return state;
			let values = state.values;
			if (values.length === 0) return undefined;
			if (state.orderDirection) {
				const ascending = state.orderDirection === 'ASC';
				values = values.slice().sort((a, b) => {
					if (a === b) return 0;
					if (a === null || a === undefined) return 1;
					if (b === null || b === undefined) return -1;
					if (typeof a === 'string' && typeof b === 'string') {
						return ascending ? a.localeCompare(b) : b.localeCompare(a);
					}
					return ascending ? (a < b ? -1 : 1) : b < a ? -1 : 1;
				});
			}
			return values.join(state.separator);
		},
	};

	const builtin = new Map(
		Object.entries({
			SUM,
			TOTAL,
			MIN: extreme((a, b) => a < b, '<'),
			MAX: extreme((a, b) => a > b, '>'),
			FIRST,
			LAST,
			ARRAY,
			COUNT,
			AVG,
			GROUP_CONCAT,
		})
	);

	/**
	 * A user-defined aggregate, alasql.aggr.NAME(value, accumulator, stage), as an aggregate.
	 * The function gets the calls it got in 4.x: stage 1 for the first row with no accumulator,
	 * stage 2 for every next row, stage 3 once with no value. With several arguments the
	 * accumulator and the stage come after them (#2396).
	 * @param {function} fn The function
	 * @param {number} argCount The number of arguments of the call in the query
	 * @returns {object} {init, step, result}
	 */
	function fromStages(fn, argCount) {
		const noValues = Array(argCount).fill(undefined);
		return {
			finish: true,
			init: () => NONE,
			step: (state, ...args) =>
				state === NONE ? fn(...args, undefined, 1) : fn(...args, state, 2),
			result: state => fn(...noValues, state === NONE ? undefined : state, 3),
		};
	}

	/**
	 * DISTINCT: an aggregate that skips a value its group has read before. Its state is
	 * {seen, state}: the values read so far, as the keys of an object, and the state of the
	 * aggregate. So 1 and '1' are one value. The first row is always read, a later row not
	 * when its value is undefined.
	 * For COUNT(DISTINCT *) the value is the key of the row (alasql.utils.distinctRowKey).
	 * @param {object} agg The aggregate
	 * @returns {object} {init, step, result}
	 */
	function distinct(agg) {
		return {
			finish: agg.finish,
			init: options => ({seen: undefined, state: agg.init(options)}),
			step(d, value, ...more) {
				if (d.seen === undefined) {
					d.seen = {};
				} else if (typeof value == 'undefined' || d.seen[value]) {
					return d;
				}
				d.state = agg.step(d.state, value, ...more);
				d.seen[value] = true;
				return d;
			},
			result: d => agg.result(d.state),
		};
	}

	internal.aggregates = {builtin, fromStages, distinct, NONE};
	// for the tests of the reference functions
	alasql.private.aggregates = internal.aggregates;
}
