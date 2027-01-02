if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '2660'; // Use the ID of the issue being fixed by this PR

/*
	Except for the call results updated in #3271, these values were recorded before the aggregates got their
	init, step and result (the commit before the one that added this file). They pin what
	4.x gives, also where that is not what SQL says.
*/
describe(`Test ${testId} - every aggregate with init, step and result`, function () {
	const d1 = new Date(Date.UTC(2020, 0, 1));
	const d2 = new Date(Date.UTC(2021, 5, 5));
	// The value matrix: each list is the column v of a table, in row order
	const sets = {
		numbers: [3, 1, 2, 2],
		zero: [0, 0, 5],
		negative: [-1, -3, 2],
		bigints: [3n, 1n, 2n, 2n],
		bigintAndNumber: [2n, 1, 3],
		text: ['b', 'a', 'a'],
		numericText: ['10', '9', '9'],
		dates: [d2, d1, d1],
		nulls: [null, null],
		undefineds: [undefined, undefined],
		nullFirst: [null, 4, 2],
		nullLast: [4, 2, null],
		undefinedInside: [4, undefined, 2],
		textThenNumbers: ['a', 1, 2],
		numbersThenText: [1, 2, 'a'],
		numberAndDate: [5, d1, 6],
		sameAsText: [1, '1', 1],
		oneRow: [7],
		oneNull: [null],
		oneText: ['q'],
		noRows: [],
	};
	const builtins = [
		'SUM',
		'TOTAL',
		'MIN',
		'MAX',
		'FIRST',
		'LAST',
		'ARRAY',
		'COUNT',
		'AVG',
		'GROUP_CONCAT',
	];

	// A value as text that keeps its type: 1# is a number, "1" a text, 1n a bigint, D.. a date,
	// N is null and U is undefined
	const show = v =>
		v === undefined
			? 'U'
			: v === null
				? 'N'
				: typeof v == 'bigint'
					? v + 'n'
					: v instanceof Date
						? 'D' + v.toISOString().slice(0, 10)
						: typeof v == 'number'
							? v + '#'
							: typeof v == 'string'
								? JSON.stringify(v)
								: Array.isArray(v)
									? '[' + v.map(show).join(',') + ']'
									: '{' +
										Object.keys(v)
											.map(k => k + ':' + show(v[k]))
											.join(',') +
										'}';

	const rowsOf = values => values.map((v, i) => (v === undefined ? {g: i % 2} : {g: i % 2, v: v}));

	// The result of one statement, or the kind of error it throws
	const run = (sql, params) => {
		try {
			return show(alasql(sql, params));
		} catch (err) {
			return 'throws ' + err.constructor.name;
		}
	};
	// The text of a date depends on the time zone, so TOTAL and GROUP_CONCAT of dates are left out
	const hasDate = values => values.some(v => v instanceof Date);
	const textOfValues = {TOTAL: true, GROUP_CONCAT: true};
	// Every built-in over one value list, each in a statement of its own
	const all = (values, argument, tail) =>
		builtins
			.filter(name => !(hasDate(values) && textOfValues[name]))
			.map(name => {
				const out = run('SELECT VALUE ' + name + '(' + argument + ') FROM ?' + (tail || ''), [
					rowsOf(values),
				]);
				return name + ' ' + out;
			})
			.join(' | ');

	const calls = [];
	const called = (sql, values) => {
		calls.length = 0;
		const result = run(sql, [rowsOf(values)]);
		return [result, calls.slice()];
	};
	const define = () => {
		alasql.fn.TEST2660 = function (v) {
			return v == null ? 7 : v;
		};
		alasql.aggr.ONE2660 = function (value, state, stage) {
			calls.push([show(value), show(state), stage].join(' '));
			if (stage === 1) return 1;
			if (stage === 2) return state + 1;
			return state === undefined ? 'none' : state;
		};
		alasql.aggr.TWO2660 = function (a, b, state, stage) {
			calls.push([arguments.length, show(a), show(b), show(state), stage].join(' '));
			if (stage === 1) return [a + b];
			if (stage === 2) return state.concat([a + b]);
			return state ? state.join('+') : 'none';
		};
	};
	const selectAll = d => builtins.map(n => n + '(' + d + 'v) AS r_' + n).join(', ');
	const groupedSets = ['numbers', 'nullFirst', 'text', 'bigints', 'undefinedInside'];
	const grouped = name => [
		run('SELECT g, ' + selectAll('') + ' FROM ? GROUP BY g', [rowsOf(sets[name])]),
		run('SELECT g, ' + selectAll('DISTINCT ') + ' FROM ? GROUP BY g', [rowsOf(sets[name])]),
	];
	const callSets = ['numbers', 'nullFirst', 'nullLast', 'nulls', 'text'];
	const concats = [
		'GROUP_CONCAT(v)',
		"GROUP_CONCAT(v SEPARATOR '; ')",
		'GROUP_CONCAT(v ORDER BY v ASC)',
		"GROUP_CONCAT(v ORDER BY v DESC SEPARATOR '')",
		'GROUP_CONCAT(DISTINCT v)',
		"GROUP_CONCAT(DISTINCT v ORDER BY v DESC SEPARATOR '-')",
		"GROUP_CONCAT(v, '|')",
	];
	const concatSets = ['text', 'numbers', 'nullFirst', 'nulls', 'noRows', 'sameAsText'];
	const concat = name =>
		concats.map(a => run('SELECT VALUE ' + a + ' FROM ?', [rowsOf(sets[name])]));
	const userCases = {
		one: () => called('SELECT VALUE ONE2660(v) FROM ?', [5, null, 6]),
		oneNoRows: () => called('SELECT VALUE ONE2660(v) FROM ?', []),
		oneDistinct: () => called('SELECT VALUE ONE2660(DISTINCT v) FROM ?', [5, 5, 6, undefined, 5]),
		oneGrouped: () => called('SELECT g, ONE2660(v) AS r FROM ? GROUP BY g', [5, 6, 7]),
		// the last step runs once for every grouping set (#3268)
		oneRollup: () => called('SELECT g, ONE2660(v) AS r FROM ? GROUP BY ROLLUP(g)', [5, 6, 7]),
		two: () => called('SELECT VALUE TWO2660(v, g) FROM ?', [5, 6, 7]),
		twoNoRows: () => called('SELECT VALUE TWO2660(v, g) FROM ?', []),
	};
	const noRows = () => [
		run('SELECT ' + selectAll('') + ', COUNT(*) AS c_rows, ONE2660(v) AS c_user FROM ?', [[]]),
		run('SELECT ' + selectAll('DISTINCT ') + ' FROM ?', [[]]),
		run('SELECT g, SUM(v) AS s FROM ? GROUP BY g', [[]]),
		run('SELECT COUNT(*) AS c_rows, COUNT(DISTINCT *) AS c_distinct FROM ?', [
			[{a: 1}, {a: 1}, {a: 2}],
		]),
	];
	// compiled is a statement that was compiled before the function is replaced
	const replaced = compiled => {
		const stock = alasql.aggr.GROUP_CONCAT;
		alasql.aggr.GROUP_CONCAT = function (v, s, stage, separator, direction) {
			calls.push([show(v), stage, show(separator), show(direction)].join(' '));
			return stage === 3 ? 'mine' : 1;
		};
		try {
			const sql = "SELECT VALUE GROUP_CONCAT(v ORDER BY v DESC SEPARATOR '-') FROM ?";
			if (!compiled) return called(sql, ['a', 'b']);
			calls.length = 0;
			return [show(compiled([rowsOf(['a', 'b'])])), calls.slice()];
		} finally {
			alasql.aggr.GROUP_CONCAT = stock;
		}
	};
	const oldArguments = () => {
		const fn = alasql.aggr.GROUP_CONCAT;
		return [
			show(fn(undefined, fn('b', fn('a', undefined, 1, '-', 'DESC'), 2), 3)),
			show(fn('a', undefined, 1)),
		];
	};

	const recorded = {
		numbers: [
			'SUM 8# | TOTAL 8# | MIN 1# | MAX 3# | FIRST 3# | LAST 2# | ARRAY [3#,1#,2#,2#] | COUNT 4# | AVG 2# | GROUP_CONCAT "3,1,2,2"',
			'SUM 6# | TOTAL 6# | MIN 1# | MAX 3# | FIRST 3# | LAST 2# | ARRAY [3#,1#,2#] | COUNT 3# | AVG 2# | GROUP_CONCAT "3,1,2"',
		],
		zero: [
			'SUM 5# | TOTAL 5# | MIN 0# | MAX 5# | FIRST 0# | LAST 5# | ARRAY [0#,0#,5#] | COUNT 3# | AVG 1.6666666666666667# | GROUP_CONCAT "0,0,5"',
			'SUM 5# | TOTAL 5# | MIN 0# | MAX 5# | FIRST 0# | LAST 5# | ARRAY [0#,5#] | COUNT 2# | AVG 2.5# | GROUP_CONCAT "0,5"',
		],
		negative: [
			'SUM -2# | TOTAL -2# | MIN -3# | MAX 2# | FIRST -1# | LAST 2# | ARRAY [-1#,-3#,2#] | COUNT 3# | AVG -0.6666666666666666# | GROUP_CONCAT "-1,-3,2"',
			'SUM -2# | TOTAL -2# | MIN -3# | MAX 2# | FIRST -1# | LAST 2# | ARRAY [-1#,-3#,2#] | COUNT 3# | AVG -0.6666666666666666# | GROUP_CONCAT "-1,-3,2"',
		],
		bigints: [
			'SUM 8n | TOTAL 8n | MIN 1n | MAX 3n | FIRST 3n | LAST 2n | ARRAY [3n,1n,2n,2n] | COUNT 4# | AVG 2n | GROUP_CONCAT "3,1,2,2"',
			'SUM 6n | TOTAL 6n | MIN 1n | MAX 3n | FIRST 3n | LAST 2n | ARRAY [3n,1n,2n] | COUNT 3# | AVG 2n | GROUP_CONCAT "3,1,2"',
		],
		bigintAndNumber: [
			'SUM 6n | TOTAL 6n | MIN 1# | MAX 3# | FIRST 2n | LAST 3# | ARRAY [2n,1#,3#] | COUNT 3# | AVG 2n | GROUP_CONCAT "2,1,3"',
			'SUM 6n | TOTAL 6n | MIN 1# | MAX 3# | FIRST 2n | LAST 3# | ARRAY [2n,1#,3#] | COUNT 3# | AVG 2n | GROUP_CONCAT "2,1,3"',
		],
		text: [
			'SUM U | TOTAL 0# | MIN U | MAX U | FIRST "b" | LAST "a" | ARRAY ["b","a","a"] | COUNT 3# | AVG U | GROUP_CONCAT "b,a,a"',
			'SUM U | TOTAL 0# | MIN U | MAX U | FIRST "b" | LAST "a" | ARRAY ["b","a"] | COUNT 2# | AVG U | GROUP_CONCAT "b,a"',
		],
		numericText: [
			'SUM U | TOTAL 19# | MIN U | MAX U | FIRST "10" | LAST "9" | ARRAY ["10","9","9"] | COUNT 3# | AVG 366.3333333333333# | GROUP_CONCAT "10,9,9"',
			'SUM U | TOTAL 19# | MIN U | MAX U | FIRST "10" | LAST "9" | ARRAY ["10","9"] | COUNT 2# | AVG 54.5# | GROUP_CONCAT "10,9"',
		],
		dates: [
			'SUM U | MIN D2020-01-01 | MAX D2021-06-05 | FIRST D2021-06-05 | LAST D2020-01-01 | ARRAY [D2021-06-05,D2020-01-01,D2020-01-01] | COUNT 3# | AVG U',
			'SUM U | MIN D2020-01-01 | MAX D2021-06-05 | FIRST D2021-06-05 | LAST D2020-01-01 | ARRAY [D2021-06-05,D2020-01-01] | COUNT 2# | AVG U',
		],
		nulls: [
			'SUM U | TOTAL 0# | MIN U | MAX U | FIRST N | LAST N | ARRAY [N,N] | COUNT 0# | AVG U | GROUP_CONCAT U',
			'SUM U | TOTAL 0# | MIN U | MAX U | FIRST N | LAST N | ARRAY [N] | COUNT 0# | AVG N | GROUP_CONCAT U',
		],
		undefineds: [
			'SUM U | TOTAL 0# | MIN U | MAX U | FIRST U | LAST U | ARRAY [U,U] | COUNT 0# | AVG U | GROUP_CONCAT U',
			'SUM U | TOTAL 0# | MIN U | MAX U | FIRST U | LAST U | ARRAY [U] | COUNT 0# | AVG U | GROUP_CONCAT U',
		],
		nullFirst: [
			'SUM 6# | TOTAL 6# | MIN 2# | MAX 4# | FIRST N | LAST 2# | ARRAY [N,4#,2#] | COUNT 2# | AVG 3# | GROUP_CONCAT "4,2"',
			'SUM 6# | TOTAL 6# | MIN 2# | MAX 4# | FIRST N | LAST 2# | ARRAY [N,4#,2#] | COUNT 2# | AVG 3# | GROUP_CONCAT "4,2"',
		],
		nullLast: [
			'SUM 6# | TOTAL 6# | MIN 2# | MAX 4# | FIRST 4# | LAST N | ARRAY [4#,2#,N] | COUNT 2# | AVG 3# | GROUP_CONCAT "4,2"',
			'SUM 6# | TOTAL 6# | MIN 2# | MAX 4# | FIRST 4# | LAST N | ARRAY [4#,2#,N] | COUNT 2# | AVG 3# | GROUP_CONCAT "4,2"',
		],
		undefinedInside: [
			'SUM 6# | TOTAL 6# | MIN 2# | MAX 4# | FIRST 4# | LAST 2# | ARRAY [4#,U,2#] | COUNT 2# | AVG 3# | GROUP_CONCAT "4,2"',
			'SUM 6# | TOTAL 6# | MIN 2# | MAX 4# | FIRST 4# | LAST 2# | ARRAY [4#,2#] | COUNT 2# | AVG 3# | GROUP_CONCAT "4,2"',
		],
		textThenNumbers: [
			'SUM 3# | TOTAL 3# | MIN 1# | MAX 2# | FIRST "a" | LAST 2# | ARRAY ["a",1#,2#] | COUNT 3# | AVG U | GROUP_CONCAT "a,1,2"',
			'SUM 3# | TOTAL 3# | MIN 1# | MAX 2# | FIRST "a" | LAST 2# | ARRAY ["a",1#,2#] | COUNT 3# | AVG U | GROUP_CONCAT "a,1,2"',
		],
		numbersThenText: [
			'SUM "3a" | TOTAL 3# | MIN 1# | MAX 2# | FIRST 1# | LAST "a" | ARRAY [1#,2#,"a"] | COUNT 3# | AVG U | GROUP_CONCAT "1,2,a"',
			'SUM "3a" | TOTAL 3# | MIN 1# | MAX 2# | FIRST 1# | LAST "a" | ARRAY [1#,2#,"a"] | COUNT 3# | AVG U | GROUP_CONCAT "1,2,a"',
		],
		numberAndDate: [
			'SUM 6# | MIN 5# | MAX 1577836800000# | FIRST 5# | LAST 6# | ARRAY [5#,D2020-01-01,6#] | COUNT 3# | AVG U',
			'SUM 6# | MIN 5# | MAX 1577836800000# | FIRST 5# | LAST 6# | ARRAY [5#,D2020-01-01,6#] | COUNT 3# | AVG U',
		],
		sameAsText: [
			'SUM 1# | TOTAL 2# | MIN 1# | MAX 1# | FIRST 1# | LAST 1# | ARRAY [1#,"1",1#] | COUNT 3# | AVG 37# | GROUP_CONCAT "1,1,1"',
			'SUM 1# | TOTAL 1# | MIN 1# | MAX 1# | FIRST 1# | LAST 1# | ARRAY [1#] | COUNT 1# | AVG 1# | GROUP_CONCAT "1"',
		],
		oneRow: [
			'SUM 7# | TOTAL 7# | MIN 7# | MAX 7# | FIRST 7# | LAST 7# | ARRAY [7#] | COUNT 1# | AVG 7# | GROUP_CONCAT "7"',
			'SUM 7# | TOTAL 7# | MIN 7# | MAX 7# | FIRST 7# | LAST 7# | ARRAY [7#] | COUNT 1# | AVG 7# | GROUP_CONCAT "7"',
		],
		oneNull: [
			'SUM U | TOTAL 0# | MIN U | MAX U | FIRST N | LAST N | ARRAY [N] | COUNT 0# | AVG N | GROUP_CONCAT U',
			'SUM U | TOTAL 0# | MIN U | MAX U | FIRST N | LAST N | ARRAY [N] | COUNT 0# | AVG N | GROUP_CONCAT U',
		],
		oneText: [
			'SUM "q" | TOTAL "q" | MIN U | MAX U | FIRST "q" | LAST "q" | ARRAY ["q"] | COUNT 1# | AVG "q" | GROUP_CONCAT "q"',
			'SUM "q" | TOTAL "q" | MIN U | MAX U | FIRST "q" | LAST "q" | ARRAY ["q"] | COUNT 1# | AVG "q" | GROUP_CONCAT "q"',
		],
		noRows: [
			'SUM 0# | TOTAL 0# | MIN U | MAX U | FIRST U | LAST U | ARRAY U | COUNT 0# | AVG U | GROUP_CONCAT U',
			'SUM 0# | TOTAL 0# | MIN U | MAX U | FIRST U | LAST U | ARRAY U | COUNT 0# | AVG U | GROUP_CONCAT U',
		],
	};

	const recordedGrouped = {
		numbers: [
			'[{g:0#,r_SUM:5#,r_TOTAL:5#,r_MIN:2#,r_MAX:3#,r_FIRST:3#,r_LAST:2#,r_ARRAY:[3#,2#],r_COUNT:2#,r_AVG:2.5#,r_GROUP_CONCAT:"3,2"},{g:1#,r_SUM:3#,r_TOTAL:3#,r_MIN:1#,r_MAX:2#,r_FIRST:1#,r_LAST:2#,r_ARRAY:[1#,2#],r_COUNT:2#,r_AVG:1.5#,r_GROUP_CONCAT:"1,2"}]',
			'[{g:0#,r_SUM:5#,r_TOTAL:5#,r_MIN:2#,r_MAX:3#,r_FIRST:3#,r_LAST:2#,r_ARRAY:[3#,2#],r_COUNT:2#,r_AVG:2.5#,r_GROUP_CONCAT:"3,2"},{g:1#,r_SUM:3#,r_TOTAL:3#,r_MIN:1#,r_MAX:2#,r_FIRST:1#,r_LAST:2#,r_ARRAY:[1#,2#],r_COUNT:2#,r_AVG:1.5#,r_GROUP_CONCAT:"1,2"}]',
		],
		nullFirst: [
			'[{g:0#,r_SUM:2#,r_TOTAL:2#,r_MIN:2#,r_MAX:2#,r_FIRST:N,r_LAST:2#,r_ARRAY:[N,2#],r_COUNT:1#,r_AVG:2#,r_GROUP_CONCAT:"2"},{g:1#,r_SUM:4#,r_TOTAL:4#,r_MIN:4#,r_MAX:4#,r_FIRST:4#,r_LAST:4#,r_ARRAY:[4#],r_COUNT:1#,r_AVG:4#,r_GROUP_CONCAT:"4"}]',
			'[{g:0#,r_SUM:2#,r_TOTAL:2#,r_MIN:2#,r_MAX:2#,r_FIRST:N,r_LAST:2#,r_ARRAY:[N,2#],r_COUNT:1#,r_AVG:2#,r_GROUP_CONCAT:"2"},{g:1#,r_SUM:4#,r_TOTAL:4#,r_MIN:4#,r_MAX:4#,r_FIRST:4#,r_LAST:4#,r_ARRAY:[4#],r_COUNT:1#,r_AVG:4#,r_GROUP_CONCAT:"4"}]',
		],
		text: [
			'[{g:0#,r_SUM:U,r_TOTAL:0#,r_MIN:U,r_MAX:U,r_FIRST:"b",r_LAST:"a",r_ARRAY:["b","a"],r_COUNT:2#,r_AVG:U,r_GROUP_CONCAT:"b,a"},{g:1#,r_SUM:"a",r_TOTAL:"a",r_MIN:U,r_MAX:U,r_FIRST:"a",r_LAST:"a",r_ARRAY:["a"],r_COUNT:1#,r_AVG:"a",r_GROUP_CONCAT:"a"}]',
			'[{g:0#,r_SUM:U,r_TOTAL:0#,r_MIN:U,r_MAX:U,r_FIRST:"b",r_LAST:"a",r_ARRAY:["b","a"],r_COUNT:2#,r_AVG:U,r_GROUP_CONCAT:"b,a"},{g:1#,r_SUM:"a",r_TOTAL:"a",r_MIN:U,r_MAX:U,r_FIRST:"a",r_LAST:"a",r_ARRAY:["a"],r_COUNT:1#,r_AVG:"a",r_GROUP_CONCAT:"a"}]',
		],
		bigints: [
			'[{g:0#,r_SUM:5n,r_TOTAL:5n,r_MIN:2n,r_MAX:3n,r_FIRST:3n,r_LAST:2n,r_ARRAY:[3n,2n],r_COUNT:2#,r_AVG:2n,r_GROUP_CONCAT:"3,2"},{g:1#,r_SUM:3n,r_TOTAL:3n,r_MIN:1n,r_MAX:2n,r_FIRST:1n,r_LAST:2n,r_ARRAY:[1n,2n],r_COUNT:2#,r_AVG:1n,r_GROUP_CONCAT:"1,2"}]',
			'[{g:0#,r_SUM:5n,r_TOTAL:5n,r_MIN:2n,r_MAX:3n,r_FIRST:3n,r_LAST:2n,r_ARRAY:[3n,2n],r_COUNT:2#,r_AVG:2n,r_GROUP_CONCAT:"3,2"},{g:1#,r_SUM:3n,r_TOTAL:3n,r_MIN:1n,r_MAX:2n,r_FIRST:1n,r_LAST:2n,r_ARRAY:[1n,2n],r_COUNT:2#,r_AVG:1n,r_GROUP_CONCAT:"1,2"}]',
		],
		undefinedInside: [
			'[{g:0#,r_SUM:6#,r_TOTAL:6#,r_MIN:2#,r_MAX:4#,r_FIRST:4#,r_LAST:2#,r_ARRAY:[4#,2#],r_COUNT:2#,r_AVG:3#,r_GROUP_CONCAT:"4,2"},{g:1#,r_SUM:U,r_TOTAL:0#,r_MIN:U,r_MAX:U,r_FIRST:U,r_LAST:U,r_ARRAY:[U],r_COUNT:0#,r_AVG:U,r_GROUP_CONCAT:U}]',
			'[{g:0#,r_SUM:6#,r_TOTAL:6#,r_MIN:2#,r_MAX:4#,r_FIRST:4#,r_LAST:2#,r_ARRAY:[4#,2#],r_COUNT:2#,r_AVG:3#,r_GROUP_CONCAT:"4,2"},{g:1#,r_SUM:U,r_TOTAL:0#,r_MIN:U,r_MAX:U,r_FIRST:U,r_LAST:U,r_ARRAY:[U],r_COUNT:0#,r_AVG:U,r_GROUP_CONCAT:U}]',
		],
	};

	const recordedCall = {
		numbers:
			'SUM 8# | TOTAL 8# | MIN 1# | MAX 3# | FIRST 3# | LAST 2# | ARRAY [3#,1#,2#,2#] | COUNT 4# | AVG 2# | GROUP_CONCAT "3,1,2,2"',
		nullFirst:
			'SUM 13# | TOTAL 13# | MIN 2# | MAX 7# | FIRST 7# | LAST 2# | ARRAY [7#,4#,2#] | COUNT 3# | AVG 4.333333333333333# | GROUP_CONCAT "7,4,2"',
		nullLast:
			'SUM 13# | TOTAL 13# | MIN 2# | MAX 7# | FIRST 4# | LAST 7# | ARRAY [4#,2#,7#] | COUNT 3# | AVG 4.333333333333333# | GROUP_CONCAT "4,2,7"',
		nulls:
			'SUM 14# | TOTAL 14# | MIN 7# | MAX 7# | FIRST 7# | LAST 7# | ARRAY [7#,7#] | COUNT 2# | AVG 7# | GROUP_CONCAT "7,7"',
		text: 'SUM U | TOTAL 0# | MIN U | MAX U | FIRST "b" | LAST "a" | ARRAY ["b","a","a"] | COUNT 3# | AVG U | GROUP_CONCAT "b,a,a"',
	};

	const recordedUser = {
		one: ['3#', ['5# U 1', 'N 1# 2', '6# 2# 2', 'U 3# 3']],
		oneNoRows: ['"none"', ['U U 3']],
		oneDistinct: ['2#', ['5# U 1', '6# 1# 2', 'U 2# 3']],
		oneGrouped: ['[{g:0#,r:2#},{g:1#,r:1#}]', ['5# U 1', '6# U 1', '7# 1# 2', 'U 2# 3', 'U 1# 3']],
		oneRollup: [
			'[{g:N,r:3#},{g:0#,r:2#},{g:1#,r:1#}]',
			[
				'5# U 1',
				'5# U 1',
				'6# 1# 2',
				'6# U 1',
				'7# 2# 2',
				'7# 1# 2',
				'U 3# 3',
				'U 3# 3',
				'U 2# 3',
				'U 2# 3',
				'U 1# 3',
				'U 1# 3',
			],
		],
		two: ['"5+7+7"', ['4 5# 0# U 1', '4 6# 1# [5#] 2', '4 7# 0# [5#,7#] 2', '4 U U [5#,7#,7#] 3']],
		twoNoRows: ['"none"', ['4 U U U 3']],
	};

	const recordedConcat = {
		text: ['"b,a,a"', '"b; a; a"', '"a,a,b"', '"baa"', '"b,a"', '"b-a"', '"b|a|a"'],
		numbers: [
			'"3,1,2,2"',
			'"3; 1; 2; 2"',
			'"1,2,2,3"',
			'"3221"',
			'"3,1,2"',
			'"3-2-1"',
			'"3|1|2|2"',
		],
		nullFirst: ['"4,2"', '"4; 2"', '"2,4"', '"42"', '"4,2"', '"4-2"', '"4|2"'],
		nulls: ['U', 'U', 'U', 'U', 'U', 'U', 'U'],
		noRows: ['U', 'U', 'U', 'U', 'U', 'U', 'U'],
		sameAsText: ['"1,1,1"', '"1; 1; 1"', '"1,1,1"', '"111"', '"1"', '"1"', '"1|1|1"'],
	};

	const recordedNoRows = [
		'[{r_SUM:0#,r_TOTAL:0#,r_MIN:U,r_MAX:U,r_FIRST:U,r_LAST:U,r_ARRAY:U,r_COUNT:0#,r_AVG:U,r_GROUP_CONCAT:U,c_rows:0#,c_user:"none"}]',
		'[{r_SUM:0#,r_TOTAL:0#,r_MIN:U,r_MAX:U,r_FIRST:U,r_LAST:U,r_ARRAY:U,r_COUNT:0#,r_AVG:U,r_GROUP_CONCAT:U}]',
		'[]',
		'[{c_rows:3#,c_distinct:2#}]',
	];

	before(function () {
		define();
	});

	after(function () {
		delete alasql.fn.TEST2660;
		delete alasql.aggr.ONE2660;
		delete alasql.aggr.TWO2660;
	});

	it('A) Every built-in over the value matrix', function () {
		for (const name in sets) {
			assert.deepStrictEqual(all(sets[name], 'v'), recorded[name][0], name);
		}
	});

	it('B) Every built-in with DISTINCT over the value matrix', function () {
		for (const name in sets) {
			assert.deepStrictEqual(all(sets[name], 'DISTINCT v'), recorded[name][1], name);
		}
	});

	it('C) Every built-in with GROUP BY, with and without DISTINCT', function () {
		for (const name of groupedSets) {
			assert.deepStrictEqual(grouped(name), recordedGrouped[name], name);
		}
	});

	// Runs no statement: the values of A and B are what the statements give
	it('D) The reference functions give what the statements give', function () {
		const aggregates = alasql.private.aggregates;
		const fold = (name, values, isDistinct) => {
			let aggregate = aggregates.builtin.get(name);
			if (isDistinct) aggregate = aggregates.distinct(aggregate);
			try {
				let state = aggregate.init({});
				for (const row of rowsOf(values)) state = aggregate.step(state, row.v);
				const result = aggregate.result(state);
				// a SELECT item that is NaN comes out as undefined
				return show(result !== result ? undefined : result);
			} catch (err) {
				return 'throws ' + err.constructor.name;
			}
		};
		const foldAll = (values, isDistinct) =>
			builtins
				.filter(name => !(hasDate(values) && textOfValues[name]))
				.map(name => name + ' ' + fold(name, values, isDistinct))
				.join(' | ');
		for (const name in sets) {
			assert.deepStrictEqual(foldAll(sets[name], false), recorded[name][0], name);
			assert.deepStrictEqual(foldAll(sets[name], true), recorded[name][1], name + ' DISTINCT');
		}
	});

	it('E) A function call as the argument', function () {
		// All four aggregates use the result of TEST2660, including its 7 for NULL (#3271)
		for (const name of callSets) {
			assert.deepStrictEqual(all(sets[name], 'TEST2660(v)'), recordedCall[name], name);
		}
	});

	it('F) The calls a user aggregate with one argument receives', function () {
		for (const name of ['one', 'oneNoRows', 'oneDistinct', 'oneGrouped', 'oneRollup']) {
			assert.deepStrictEqual(userCases[name](), recordedUser[name], name);
		}
	});

	it('G) The calls a user aggregate with two arguments receives', function () {
		for (const name of ['two', 'twoNoRows']) {
			assert.deepStrictEqual(userCases[name](), recordedUser[name], name);
		}
	});

	it('H) GROUP_CONCAT with SEPARATOR, ORDER BY and DISTINCT', function () {
		for (const name of concatSets) {
			assert.deepStrictEqual(concat(name), recordedConcat[name], name);
		}
	});

	it('I) alasql.aggr.GROUP_CONCAT takes its old arguments, and is called when it is replaced', function () {
		assert.deepStrictEqual(oldArguments(), [
			'"b-a"',
			'{values:["a"],separator:",",orderDirection:U}',
		]);
		const calledAsBefore = ['"mine"', ['"a" 1 "-" "DESC"', '"b" 2 "-" "DESC"', 'U 3 U U']];
		assert.deepStrictEqual(replaced(), calledAsBefore);
		// a statement that was compiled before the function was replaced calls it too
		const compiled = alasql.compile(
			"SELECT VALUE GROUP_CONCAT(v ORDER BY v DESC SEPARATOR '-') FROM ?"
		);
		assert.deepStrictEqual(show(compiled([rowsOf(['a', 'b'])])), '"b-a"');
		assert.deepStrictEqual(replaced(compiled), calledAsBefore);
		assert.deepStrictEqual(show(compiled([rowsOf(['a', 'b'])])), '"b-a"');
		assert.deepStrictEqual(concat('text'), recordedConcat.text);
	});

	it('J) No rows', function () {
		assert.deepStrictEqual(noRows(), recordedNoRows);
	});
});
