import {undefinedOrValue} from '../utils/helpers.js';
import {isNull} from '../engine/nullvalue.js';
import {Node} from '../expression/node.js';

// Stateless, so other modules import it directly; install() also keeps it on alasql.utils, where users reach it.

export let re_invalidFnNameChars = /[^0-9A-Z_$]+/i;

export default function install(alasql, internal) {
	var yy = alasql.yy;
	/*
//
// Functions for Alasql.js
// Date: 03.11.2014
// (c) 2014, Andrey Gershun
//
*/

	yy.FuncValue = class FuncValue extends Node {
		// The name of a built-in function is found in any case, as toString() writes it; a
		// user-defined function is found by its exact name
		sameFields(other) {
			return sameFuncid(this.funcid, other.funcid) && super.sameFields(other);
		}
	};
	yy.FuncValue.children = ['args', 'over'];
	yy.FuncValue.fields = ['newid'];

	function sameFuncid(a, b) {
		if (a === b) return true;
		if (typeof a !== 'string' || typeof b !== 'string') return false;
		if (alasql.fn[a] || alasql.fn[b] || alasql.aggr[a] || alasql.aggr[b]) return false;
		return a.toUpperCase() === b.toUpperCase();
	}

	yy.FuncValue.prototype.toString = function () {
		let s = '';

		if (alasql.fn[this.funcid]) s += this.funcid;
		else if (alasql.aggr[this.funcid]) s += this.funcid;
		else if (alasql.stdlib[this.funcid.toUpperCase()] || alasql.stdfn[this.funcid.toUpperCase()])
			s += this.funcid.toUpperCase().replace(re_invalidFnNameChars, '');

		if (this.funcid !== 'CURRENT_TIMESTAMP') {
			s += '(';
			if (this.args && this.args.length > 0) {
				s += this.args
					.map(function (arg) {
						return arg.toString();
					})
					.join(',');
			}
			s += ')';
		}

		// Add OVER clause if present
		if (this.over) {
			s += ' ' + this.over.toString();
		}

		return s;
	};

	yy.FuncValue.prototype.execute = function (databaseid, params, cb) {
		let res = 1;
		alasql.precompile(this, databaseid, params); // Precompile queries
		//	console.log(34,this.toJS('','',null));
		let expr = new Function('params,alasql', 'var y;return ' + this.toJS('', '', null));
		expr(params, alasql);
		if (cb) res = cb(res);
		return res;
	};

	yy.FuncValue.prototype.toJS = function (context, tableid, defcols) {
		if (internal.nullIsNull()) return callJS(this, context, tableid, defcols);
		var s = '';
		var funcid = this.funcid;
		// The grammar gives these a lowercase id when casesensitive is false. Without a function of
		// that name, one registered under the uppercase name is used as before (#3080)
		if (
			/^(dateadd|datediff|timestampdiff)$/.test(funcid) &&
			!alasql.fn[funcid] &&
			alasql.fn[funcid.toUpperCase()]
		) {
			funcid = funcid.toUpperCase();
		}
		// IF this is standard compile functions
		if (!alasql.fn[funcid] && alasql.stdlib[funcid.toUpperCase()]) {
			if (this.args && this.args.length > 0) {
				// Inside a SELECT a column in the arguments is written from the binding, with the
				// rules of this place (bind.read, #2723): Column.toJS sees the place on the scope.
				// A bare column that two tables define has always been read from the first table
				// inside a built-in function, and queries rely on that (#2917).
				var scope = internal.bind.current();
				var argcols = defcols;
				var placeBefore = scope && internal.bind.place('function');
				try {
					s += alasql.stdlib[funcid.toUpperCase()].apply(
						this,
						this.args.map(function (arg) {
							return arg.toJS(context, tableid, argcols);
						})
					);
				} finally {
					if (scope) internal.bind.place(placeBefore);
				}
			} else {
				s += alasql.stdlib[funcid.toUpperCase()]();
			}
		} else if (!alasql.fn[funcid] && alasql.stdfn[funcid.toUpperCase()]) {
			if (this.newid) s += 'new ';
			s += 'alasql.stdfn[' + JSON.stringify(this.funcid.toUpperCase()) + '](';
			if (this.args && this.args.length > 0) {
				s += this.args
					.map(function (arg) {
						return arg.toJS(context, tableid, defcols);
					})
					.join(',');
			}
			s += ')';
		} else {
			// This is user-defined run-time function
			// TODO arguments!!!
			//		var s = '';
			if (this.newid) s += 'new ';
			s += 'alasql.fn[' + JSON.stringify(funcid) + '](';
			if (this.args && this.args.length > 0) {
				s += this.args
					.map(function (arg) {
						return arg.toJS(context, tableid, defcols);
					})
					.join(',');
			}
			s += ')';
		}
		return s;
	};
	// The functions that are NULL when one of their arguments is NULL, as in SQLite. MAX, MIN and
	// their other names are here as functions of several values, not as aggregates
	const strict = new Set(
		(
			'ABS ASCII CEIL CEILING CHAR DATE DATEADD DATEDIFF DATE_ADD DATE_SUB ADDDATE SUBDATE DAY ' +
			'DAYOFMONTH DAYOFWEEK WEEKDAY EXP FLOOR GREATEST HOUR INSTR INTERVAL LCASE LEAST LEN ' +
			'LENGTH LOWER LTRIM MAX MID MIN MINUTE MONTH OBJECT_ID POWER RANDOM REGEXP_LIKE REPLACE ' +
			'ROUND RTRIM SECOND SQRT SUBSTR SUBSTRING TRIM UCASE UPPER YEAR'
		).split(' ')
	);

	/*
		With the feature flag nullValue (#2588): a built-in function of NULL is NULL, unless it is
		there to handle NULL, as COALESCE is. The result of every function is null where it is
		undefined or NaN, also for a function of the user.
	*/
	function callJS(call, context, tableid, defcols) {
		const args = call.args || [];
		const {kind, name} = functionOf(call.funcid);
		const argsJS = () => args.map(arg => arg.toJS(context, tableid, defcols));

		if (kind === 'stdlib') {
			const compile = values => alasql.stdlib[name].apply(call, values);
			// The place of a column inside a built-in function (bind.read, #2917)
			const scope = args.length > 0 && internal.bind.current();
			const placeBefore = scope && internal.bind.place('function');
			let values;
			try {
				values = argsJS();
			} finally {
				if (scope) internal.bind.place(placeBefore);
			}
			if (args.length === 0) return compile([]);
			return strict.has(name)
				? internal.strictJS(values, compile)
				: internal.orNullJS(compile(values));
		}

		const run = values =>
			`${call.newid ? 'new ' : ''}alasql.${kind}[${JSON.stringify(name)}](${values.join(',')})`;
		const values = argsJS();
		if (args.length > 0 && isStrict(kind, name)) return internal.strictJS(values, run);
		// CONCAT_WS leaves out a NULL value, and only its separator makes it NULL
		if (kind === 'stdfn' && name === 'CONCAT_WS' && args.length > 0) {
			const [separator, ...others] = values;
			return internal.strictJS([separator], ([y]) => run([y, ...others]));
		}
		return internal.orNullJS(run(values));
	}

	// Where the function of a call is found: one of the user first, then the built-in ones
	function functionOf(funcid) {
		const upper = funcid.toUpperCase();
		// See toJS for these names (#3080)
		if (
			/^(dateadd|datediff|timestampdiff)$/.test(funcid) &&
			!alasql.fn[funcid] &&
			alasql.fn[upper]
		) {
			return {kind: 'fn', name: upper};
		}
		if (!alasql.fn[funcid] && alasql.stdlib[upper]) return {kind: 'stdlib', name: upper};
		if (!alasql.fn[funcid] && alasql.stdfn[upper]) return {kind: 'stdfn', name: upper};
		return {kind: 'fn', name: funcid};
	}

	// Number, String, Boolean, Date and TIMESTAMPDIFF are built in, but live in alasql.fn, where
	// the user can set another function of the same name
	internal.strictFns = new WeakSet([Number, String, Boolean, Date]);
	const isStrict = (kind, name) =>
		kind === 'fn' ? internal.strictFns.has(alasql.fn[name]) : strict.has(name);

	/*
//
// SQL FUNCTIONS COMPILERS
// Based on SQLite functions

// IMPORTANT: These are compiled functions

//alasql.fn = {}; // Keep for compatibility
//alasql.userlib = alasql.fn;
*/

	var stdlib = (alasql.stdlib = {});
	var stdfn = (alasql.stdfn = {});

	stdlib.ABS = function (a) {
		return 'Math.abs(' + a + ')';
	};
	stdlib.CLONEDEEP = function (a) {
		return 'alasql.utils.cloneDeep(' + a + ')';
	};

	stdfn.CONCAT = function () {
		return Array.prototype.slice.call(arguments).join('');
	};
	stdlib.EXP = function (a) {
		return 'Math.pow(Math.E,' + a + ')';
	};

	stdlib.IIF = function (a, b, c) {
		if (arguments.length === 3) {
			return `((${a}) ? (${b}) : (${c}))`;
		} else {
			throw new Error('Number of arguments of IFF is not equals to 3');
		}
	};
	stdlib.IFNULL = function (a, b) {
		return `((${a}) ?? (${b}))`;
	};
	stdlib.INSTR = function (s, p) {
		return `((${s}).indexOf(${p}) + 1)`;
	};

	//stdlib.LEN = stdlib.LENGTH = function(s) {return '('+s+'+"").length';};

	stdlib.LEN = stdlib.LENGTH = function (s) {
		return undefinedOrValue(s, 'y.length');
	};
	//stdlib.LENGTH = function(s) {return '('+s+').length'};

	stdlib.LOWER = stdlib.LCASE = function (s) {
		return undefinedOrValue(s, 'String(y).toLowerCase()');
	};
	//stdlib.LCASE = function(s) {return '('+s+').toLowerCase()';}

	// Returns a character expression after it removes leading blanks.
	// see https://docs.microsoft.com/en-us/sql/t-sql/functions/ltrim-transact-sql
	stdlib.LTRIM = function (s) {
		return undefinedOrValue(s, 'y.replace(/^[ ]+/,"")');
	};

	// Returns a character string after truncating all trailing spaces.
	// see https://docs.microsoft.com/en-us/sql/t-sql/functions/rtrim-transact-sql
	stdlib.RTRIM = function (s) {
		return undefinedOrValue(s, 'y.replace(/[ ]+$/,"")');
	};

	stdlib.MAX = stdlib.GREATEST = function () {
		return (
			'[' +
			Array.prototype.join.call(arguments, ',') +
			'].reduce(function (a, b) { return a > b ? a : b; })'
		);
	};

	stdlib.MIN = stdlib.LEAST = function () {
		return (
			'[' +
			Array.prototype.join.call(arguments, ',') +
			'].reduce(function (a, b) { return a < b ? a : b; })'
		);
	};

	stdlib.SUBSTRING =
		stdlib.SUBSTR =
		stdlib.MID =
			function (a, b, c) {
				if (arguments.length == 2) return undefinedOrValue(a, 'y.substr(' + b + '-1)');
				else if (arguments.length == 3)
					return undefinedOrValue(a, 'y.substr(' + b + '-1,' + c + ')');
			};

	stdfn.REGEXP_LIKE = function (a, b, c) {
		//	console.log(a,b,c);
		// Convert MySQL word boundaries to JavaScript word boundaries
		// [[:<:]] -> \b (start of word)
		// [[:>:]] -> \b (end of word)
		var pattern = b.replace(/\[\[:<:\]\]/g, '\\b').replace(/\[\[:>:\]\]/g, '\\b');
		return (a || '').search(RegExp(pattern, c)) > -1;
	};

	// Here we uses undefined instead of null
	stdlib.ISNULL = stdlib.NULLIF = function (a, b) {
		return `((a, b) => (a == b ? undefined : a))(${a}, ${b})`;
	};

	stdlib.POWER = function (a, b) {
		return 'Math.pow(' + a + ',' + b + ')';
	};

	stdlib.RANDOM = function (r) {
		if (arguments.length == 0) {
			return 'Math.random()';
		} else {
			return '(Math.random()*(' + r + ')|0)';
		}
	};
	stdfn.ROUND = function (s, d) {
		if (s == null || (typeof s === 'string' && s.trim() === '')) return undefined;
		s = Number(s);
		if (isNaN(s)) return undefined;
		if (arguments.length < 2) return Math.round(s);
		return Math.round(s * Math.pow(10, d)) / Math.pow(10, d);
	};
	stdlib.CEIL = stdlib.CEILING = function (s) {
		return 'Math.ceil(' + s + ')';
	};
	stdlib.FLOOR = function (s) {
		return 'Math.floor(' + s + ')';
	};

	stdlib.ROWNUM = function () {
		return '1';
	};
	stdlib.ROW_NUMBER = function () {
		return '1';
	};
	stdlib.GROUP_ROW_NUMBER = function () {
		return '1';
	};

	stdlib.SQRT = function (s) {
		return 'Math.sqrt(' + s + ')';
	};

	stdlib.TRIM = function (s) {
		return undefinedOrValue(s, 'y.trim()');
	};

	stdlib.UPPER = stdlib.UCASE = function (s) {
		return undefinedOrValue(s, 'String(y).toUpperCase()');
	};

	// Concatination of strings
	stdfn.CONCAT_WS = function () {
		var args = Array.prototype.slice.call(arguments);
		args = args.filter(x => !isNull(x));
		return args.slice(1, args.length).join(args[0] || '');
	};

	//stdlib.UCASE = function(s) {return '('+s+').toUpperCase()';}
	//REPLACE
	// RTRIM
	// SUBSTR
	// TRIM
	//REPLACE
	// RTRIM
	// SUBSTR
	// TRIM

	// Aggregator for joining strings
	// Can be called with options: alasql.aggr.GROUP_CONCAT(v, s, stage, separator, orderDirection)
	alasql.aggr.group_concat = alasql.aggr.GROUP_CONCAT = function (
		v,
		s,
		stage,
		separator,
		orderDirection
	) {
		// Default separator is comma
		if (separator === undefined) {
			separator = ',';
		}

		if (stage === 1) {
			// Initialize: create array to collect values
			// Store as object with values array and metadata
			if (isNull(v)) {
				return {values: [], separator: separator, orderDirection: orderDirection};
			}
			return {values: [v], separator: separator, orderDirection: orderDirection};
		} else if (stage === 2) {
			// Accumulate: add to values array, skip null values
			if (isNull(v)) {
				return s;
			}
			// If accumulator is null/undefined, initialize it
			if (isNull(s)) {
				return {values: [v], separator: separator, orderDirection: orderDirection};
			}
			// Handle both old string format (for backwards compatibility) and new object format
			if (typeof s === 'string') {
				// Old format - convert to new format
				s = {values: s.split(','), separator: ',', orderDirection: undefined};
			}
			s.values.push(v);
			return s;
		} else {
			// Stage 3 (or final): sort if needed and join
			if (isNull(s)) {
				return undefined;
			}
			// Handle both old string format and new object format
			if (typeof s === 'string') {
				return s; // Already formatted
			}

			let values = s.values;

			// If no values were collected (all nulls), return undefined
			if (values.length === 0) {
				return undefined;
			}

			// Sort if orderDirection is provided (check for actual undefined, not the string 'undefined')
			if (s.orderDirection && s.orderDirection !== undefined) {
				let ascending = s.orderDirection === 'ASC';
				values = values.slice().sort((a, b) => {
					if (a === b) return 0;
					if (isNull(a)) return 1;
					if (isNull(b)) return -1;
					if (typeof a === 'string' && typeof b === 'string') {
						return ascending ? a.localeCompare(b) : b.localeCompare(a);
					}
					// For numbers and other types - add parentheses for clarity
					return ascending ? (a < b ? -1 : 1) : b < a ? -1 : 1;
				});
			}

			return values.join(s.separator);
		}
	};

	alasql.aggr.median = alasql.aggr.MEDIAN = function (v, s, stage) {
		if (stage === 2) {
			if (v !== null) {
				s.push(v);
			}
			return s;
		}

		if (stage === 1) {
			if (v === null) {
				return [];
			}
			return [v];
		}

		if (!s.length) {
			return undefined;
		}

		let r = s.sort((a, b) => {
			if (a > b) return 1;
			if (a < b) return -1;
			return 0;
		});

		let middle = (r.length + 1) / 2;
		let middleFloor = middle | 0;
		let el = r[middleFloor - 1];

		if (middle === middleFloor || (typeof el !== 'number' && !(el instanceof Number))) {
			return el;
		} else {
			return (el + r[middleFloor]) / 2;
		}
	};
	// A Map compares objects by identity, so equal dates are counted under their time (#2631)
	const modeKey = v => (v instanceof Date ? '\u0000date:' + v.getTime() : v);

	alasql.aggr.mode = alasql.aggr.MODE = function (v, s, stage) {
		if (stage === 1) {
			if (v == null) {
				return {counts: new Map(), values: new Map(), maxCount: 0};
			}
			return {counts: new Map([[modeKey(v), 1]]), values: new Map([[modeKey(v), v]]), maxCount: 1};
		}

		if (stage === 2) {
			if (!s || !s.counts) {
				s = {counts: new Map(), values: new Map(), maxCount: 0};
			}
			if (v == null) {
				return s;
			}
			const key = modeKey(v);
			const count = (s.counts.get(key) || 0) + 1;
			s.counts.set(key, count);
			if (!s.values.has(key)) s.values.set(key, v);
			if (count > s.maxCount) {
				s.maxCount = count;
			}
			return s;
		}

		if (stage === 3) {
			if (!s || s.maxCount === 0) {
				return undefined;
			}

			let result;
			let hasResult = false;

			for (const [key, count] of s.counts) {
				if (count !== s.maxCount) {
					continue;
				}
				const value = s.values.get(key);
				if (!hasResult || value < result) {
					result = value;
					hasResult = true;
				}
			}

			return result;
		}

		return undefined;
	};

	alasql.aggr.QUART = function (v, s, stage, nth) {
		//Quartile (first quartile per default or input param)
		if (stage === 2) {
			if (v !== null) {
				s.push(v);
			}
			return s;
		}

		if (stage === 1) {
			if (v === null) {
				return [];
			}
			return [v];
		}
		if (!s.length) {
			return s;
		}

		nth = !nth ? 1 : nth;
		var r = s.sort(function (a, b) {
			if (a === b) return 0;

			if (a > b) return 1;

			return -1;
		});

		let p = (nth * (r.length + 1)) / 4;

		if (Number.isInteger(p)) {
			return r[p - 1]; //Integer value
		}

		return r[Math.floor(p)]; //Math.ceil -1 or Math.floor
	};

	alasql.aggr.QUART2 = function (v, s, stage) {
		//Second Quartile
		return alasql.aggr.QUART(v, s, stage, 2);
	};
	alasql.aggr.QUART3 = function (v, s, stage) {
		//Third Quartile
		return alasql.aggr.QUART(v, s, stage, 3);
	};

	// Standard deviation
	alasql.aggr.VAR = function (v, s, stage) {
		if (stage === 1) {
			// Initialise sum, sum of squares, and count
			return v === null ? {sum: 0, sumSq: 0, count: 0} : {sum: v, sumSq: v * v, count: 1};
		} else if (stage === 2) {
			// Update sum, sum of squares, and count
			if (v !== null) {
				s.sum += v;
				s.sumSq += v * v;
				s.count++;
			}
			return s;
		} else {
			// Calculate variance using the formula: variance = (sumSq - (sum^2 / count)) / (count - 1)
			// This avoids the need to store and iterate over all values
			if (s.count > 1) {
				return (s.sumSq - (s.sum * s.sum) / s.count) / (s.count - 1);
			} else {
				// Handling for cases with less than 2 values (variance is undefined or zero)
				return 0;
			}
		}
	};

	alasql.aggr.STDEV = function (v, s, stage) {
		if (stage === 1 || stage === 2) {
			return alasql.aggr.VAR(v, s, stage);
		} else {
			return Math.sqrt(alasql.aggr.VAR(v, s, stage));
		}
	};

	alasql.aggr.STDEV = function (v, s, stage) {
		if (stage === 1 || stage === 2) {
			return alasql.aggr.VAR(v, s, stage);
		} else {
			return Math.sqrt(alasql.aggr.VAR(v, s, stage));
		}
	};

	alasql.aggr.VARP = function (value, accumulator, stage) {
		if (stage === 1) {
			// Initialise accumulator with count, sum, and sum of squares
			return {count: 1, sum: value, sumSq: value * value};
		} else if (stage === 2) {
			// Update accumulator
			accumulator.count++;
			accumulator.sum += value;
			accumulator.sumSq += value * value;
			return accumulator;
		} else {
			// Final stage: Calculate variance
			if (accumulator.count > 0) {
				const mean = accumulator.sum / accumulator.count;
				const variance = accumulator.sumSq / accumulator.count - mean * mean;
				return variance;
			} else {
				return 0; // Return 0 variance if no values were aggregated
			}
		}
	};

	alasql.aggr.STD =
		alasql.aggr.STDDEV =
		alasql.aggr.STDEVP =
			function (v, s, stage) {
				if (stage == 1 || stage == 2) {
					return alasql.aggr.VARP(v, s, stage);
				} else {
					return Math.sqrt(alasql.aggr.VARP(v, s, stage));
				}
			};

	alasql._aggrOriginal = alasql.aggr;
	alasql.aggr = {};
	Object.keys(alasql._aggrOriginal).forEach(function (k) {
		alasql.aggr[k] = function (v, s, stage) {
			if (stage === 3 && typeof s === 'undefined') return undefined;
			return alasql._aggrOriginal[k].apply(null, arguments);
		};
	});

	// String functions
	stdfn.REPLACE = function (target, pattern, replacement) {
		var targetString = String(target ?? '');
		// A NULL pattern keeps its old result: NULL handling changes only in a major version
		if (pattern === '') return targetString;
		return targetString.split(String(pattern ?? '')).join(String(replacement ?? ''));
	};

	// This array is required for fast GUID generation
	var lut = [];
	for (var i = 0; i < 256; i++) {
		lut[i] = (i < 16 ? '0' : '') + i.toString(16);
	}

	stdfn.NEWID =
		stdfn.UUID =
		stdfn.GEN_RANDOM_UUID =
			function () {
				var d0 = (Math.random() * 0xffffffff) | 0;
				var d1 = (Math.random() * 0xffffffff) | 0;
				var d2 = (Math.random() * 0xffffffff) | 0;
				var d3 = (Math.random() * 0xffffffff) | 0;
				return (
					lut[d0 & 0xff] +
					lut[(d0 >> 8) & 0xff] +
					lut[(d0 >> 16) & 0xff] +
					lut[(d0 >> 24) & 0xff] +
					'-' +
					lut[d1 & 0xff] +
					lut[(d1 >> 8) & 0xff] +
					'-' +
					lut[((d1 >> 16) & 0x0f) | 0x40] +
					lut[(d1 >> 24) & 0xff] +
					'-' +
					lut[(d2 & 0x3f) | 0x80] +
					lut[(d2 >> 8) & 0xff] +
					'-' +
					lut[(d2 >> 16) & 0xff] +
					lut[(d2 >> 24) & 0xff] +
					lut[d3 & 0xff] +
					lut[(d3 >> 8) & 0xff] +
					lut[(d3 >> 16) & 0xff] +
					lut[(d3 >> 24) & 0xff]
				);
			};
}
