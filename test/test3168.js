if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '3168'; // Use the ID of the issue being fixed by this PR

/*
	Every expected value in this file was recorded on main before the groups of GROUP BY, of
	the grouping sets and of DISTINCT came from one partition (the commit before the one that
	added this file). They pin what 4.x gives, also where that is not what SQL says.
*/
describe(`Test ${testId} - one partition for GROUP BY, grouping sets and DISTINCT`, function () {
	const data = {
		// first seen in the order 3, 1, 2
		plain: [
			{a: 3, b: 'x', n: 1},
			{a: 1, b: 'y', n: 2},
			{a: 3, b: 'y', n: 3},
			{a: 2, b: 'x', n: 4},
			{a: 1, b: 'y', n: 5},
		],
		// 1 and '1' have the same text key, and so have NULL, 'null', undefined and 'undefined'
		sameText: [
			{a: 1, n: 1},
			{a: '1', n: 2},
			{a: null, n: 3},
			{a: 'null', n: 4},
			{a: undefined, n: 5},
			{a: 'undefined', n: 6},
			{n: 7},
			{a: true, n: 8},
			{a: 'true', n: 9},
			{a: 1.5, n: 10},
			{a: '1.5', n: 11},
		],
		// the values of two keys are joined with a backtick
		backtick: [
			{a: 'p`q', b: 'r', n: 1},
			{a: 'p', b: 'q`r', n: 2},
			{a: 1, b: 2, n: 3},
			{a: '1', b: '2', n: 4},
			{a: null, b: 1, n: 5},
			{a: 'null', b: '1', n: 6},
		],
		// the same value in two columns, for the grouping sets (a) and (b)
		sets: [
			{a: 2, b: 2, n: 1},
			{a: 2, b: 1, n: 2},
			{a: 1, b: 2, n: 3},
			{a: null, b: 2, n: 4},
			{a: 2, b: null, n: 5},
		],
		// text first, then whole numbers out of order, then text again
		mixed: [
			{a: 'z', n: 1},
			{a: 10, n: 2},
			{a: 2, n: 3},
			{a: '2', n: 4},
			{a: 'y', n: 5},
			{a: 1, n: 6},
			{a: 'z', n: 7},
			{a: -1, n: 8},
			{a: 1.5, n: 9},
			{a: '01', n: 10},
		],
		// NULL, undefined, a missing column and '' are the same text for DISTINCT
		nothing: [{a: null}, {a: 'x'}, {a: undefined}, {}, {a: ''}, {a: 'null'}, {a: 0}, {a: '0'}],
		objects: [{a: {x: 1}}, {a: {x: 1}}, {a: {x: '1'}}, {a: [1, 2]}, {a: '[1,2]'}, {a: '1,2'}],
		two: [
			{a: 1, b: 'x'},
			{a: '1', b: 'x'},
			{a: 1, b: 'y'},
			{a: 1, b: 'x'},
			{a: 'p`q', b: 'r'},
			{a: 'p', b: 'q`r'},
		],
		none: [],
	};

	// A value as text that keeps its type: 1# is a number, "1" a text, N is null and U is
	// undefined. A row lists its columns in their order
	const show = v =>
		v === undefined
			? 'U'
			: v === null
				? 'N'
				: typeof v == 'number'
					? v + '#'
					: Array.isArray(v)
						? '[' + v.map(show).join(' ') + ']'
						: typeof v == 'object'
							? '{' +
								Object.keys(v)
									.map(k => k + ':' + show(v[k]))
									.join(' ') +
								'}'
							: JSON.stringify(v);

	const check = cases =>
		cases.forEach(([sql, rows, expected]) => {
			assert.strictEqual(show(alasql(sql, [data[rows]])), expected, sql + ' over ' + rows);
		});

	it('A) GROUP BY with one key gives the groups in the order they are first seen', function () {
		check([
			[
				'SELECT a, COUNT(*) AS c, SUM(n) AS s FROM ? GROUP BY a',
				'plain',
				'[{a:3# c:2# s:4#} {a:1# c:2# s:7#} {a:2# c:1# s:4#}]',
			],
			[
				'SELECT b, COUNT(*) AS c, ARRAY(n) AS ns FROM ? GROUP BY b',
				'plain',
				'[{b:"x" c:2# ns:[1# 4#]} {b:"y" c:3# ns:[2# 3# 5#]}]',
			],
			[
				'SELECT a, COUNT(*) AS c, ARRAY(n) AS ns FROM ? GROUP BY a',
				'mixed',
				'[{a:"z" c:2# ns:[1# 7#]} {a:10# c:1# ns:[2#]} {a:2# c:2# ns:[3# 4#]} {a:"y" c:1# ns:[5#]} {a:1# c:1# ns:[6#]} {a:-1# c:1# ns:[8#]} {a:1.5# c:1# ns:[9#]} {a:"01" c:1# ns:[10#]}]',
			],
			[
				'SELECT a + 1 AS x, COUNT(*) AS c FROM ? GROUP BY a + 1',
				'plain',
				'[{x:4# c:2#} {x:2# c:2#} {x:3# c:1#}]',
			],
		]);
	});

	it('B) GROUP BY with two keys', function () {
		check([
			[
				'SELECT a, b, COUNT(*) AS c, SUM(n) AS s FROM ? GROUP BY a, b',
				'plain',
				'[{a:3# b:"x" c:1# s:1#} {a:1# b:"y" c:2# s:7#} {a:3# b:"y" c:1# s:3#} {a:2# b:"x" c:1# s:4#}]',
			],
			[
				'SELECT a, b, COUNT(*) AS c, SUM(n) AS s FROM ? GROUP BY b, a',
				'plain',
				'[{a:3# b:"x" c:1# s:1#} {a:1# b:"y" c:2# s:7#} {a:3# b:"y" c:1# s:3#} {a:2# b:"x" c:1# s:4#}]',
			],
			[
				'SELECT a, b, COUNT(*) AS c FROM ? GROUP BY a, b',
				'two',
				'[{a:1# b:"x" c:3#} {a:1# b:"y" c:1#} {a:"p`q" b:"r" c:2#}]',
			],
		]);
	});

	it('C) Values with the same text key share a group', function () {
		check([
			[
				'SELECT a, COUNT(*) AS c, ARRAY(n) AS ns FROM ? GROUP BY a',
				'sameText',
				'[{a:1# c:2# ns:[1# 2#]} {a:N c:2# ns:[3# 4#]} {a:U c:3# ns:[5# 6# 7#]} {a:true c:2# ns:[8# 9#]} {a:1.5# c:2# ns:[10# 11#]}]',
			],
			[
				'SELECT a, b, COUNT(*) AS c, ARRAY(n) AS ns FROM ? GROUP BY a, b',
				'backtick',
				'[{a:"p`q" b:"r" c:2# ns:[1# 2#]} {a:1# b:2# c:2# ns:[3# 4#]} {a:N b:1# c:2# ns:[5# 6#]}]',
			],
			[
				'SELECT a, b, ARRAY(n) AS ns FROM ? GROUP BY ROLLUP(a, b)',
				'backtick',
				'[{a:N b:N ns:[1# 2# 3# 4# 5# 6#]} {a:"p`q" b:N ns:[1#]} {a:"p`q" b:"r" ns:[1# 2#]} {a:"p" b:N ns:[2#]} {a:1# b:N ns:[3# 4#]} {a:1# b:2# ns:[3# 4#]} {a:N b:N ns:[5# 6#]} {a:N b:1# ns:[5# 6#]}]',
			],
			[
				'SELECT a, COUNT(*) AS c FROM ? GROUP BY a',
				'objects',
				'[{a:{x:1#} c:3#} {a:[1# 2#] c:2#} {a:"[1,2]" c:1#}]',
			],
		]);
	});

	it('D) ROLLUP, CUBE and GROUPING SETS keep the groups of each set apart', function () {
		check([
			[
				'SELECT a, b, COUNT(*) AS c, SUM(n) AS s FROM ? GROUP BY ROLLUP(a, b)',
				'sets',
				'[{a:N b:N c:5# s:15#} {a:2# b:N c:3# s:8#} {a:2# b:2# c:1# s:1#} {a:2# b:1# c:1# s:2#} {a:1# b:N c:1# s:3#} {a:1# b:2# c:1# s:3#} {a:N b:N c:1# s:4#} {a:N b:2# c:1# s:4#} {a:2# b:N c:1# s:5#}]',
			],
			[
				'SELECT a, b, COUNT(*) AS c, SUM(n) AS s FROM ? GROUP BY CUBE(a, b)',
				'sets',
				'[{a:N b:N c:5# s:15#} {a:2# b:N c:3# s:8#} {a:N b:2# c:3# s:8#} {a:2# b:2# c:1# s:1#} {a:N b:1# c:1# s:2#} {a:2# b:1# c:1# s:2#} {a:1# b:N c:1# s:3#} {a:1# b:2# c:1# s:3#} {a:N b:N c:1# s:4#} {a:N b:2# c:1# s:4#} {a:N b:N c:1# s:5#} {a:2# b:N c:1# s:5#}]',
			],
			[
				'SELECT a, b, COUNT(*) AS c, SUM(n) AS s FROM ? GROUP BY GROUPING SETS((a), (b))',
				'sets',
				'[{a:2# b:N c:3# s:8#} {a:N b:2# c:3# s:8#} {a:N b:1# c:1# s:2#} {a:1# b:N c:1# s:3#} {a:N b:N c:1# s:4#} {a:N b:N c:1# s:5#}]',
			],
			[
				'SELECT a, b, COUNT(*) AS c FROM ? GROUP BY a, ROLLUP(b)',
				'plain',
				'[{a:3# b:N c:2#} {a:3# b:"x" c:1#} {a:1# b:N c:2#} {a:1# b:"y" c:2#} {a:3# b:"y" c:1#} {a:2# b:N c:1#} {a:2# b:"x" c:1#}]',
			],
			[
				'SELECT a, COUNT(*) AS c, ARRAY(n) AS ns FROM ? GROUP BY ROLLUP(a)',
				'sameText',
				'[{a:N c:11# ns:[1# 2# 3# 4# 5# 6# 7# 8# 9# 10# 11#]} {a:1# c:2# ns:[1# 2#]} {a:N c:2# ns:[3# 4#]} {a:U c:3# ns:[5# 6# 7#]} {a:true c:2# ns:[8# 9#]} {a:1.5# c:2# ns:[10# 11#]}]',
			],
		]);
	});

	it('E) Aggregates over no rows give one group without GROUP BY and none with it', function () {
		check([
			[
				'SELECT COUNT(*) AS c, SUM(n) AS s, TOTAL(n) AS t, MIN(n) AS lo, MAX(n) AS hi, AVG(n) AS av FROM ?',
				'none',
				'[{c:0# s:0# t:0# lo:U hi:U av:U}]',
			],
			[
				'SELECT FIRST(n) AS f, LAST(n) AS l, ARRAY(n) AS ns, COUNT(DISTINCT n) AS d, GROUP_CONCAT(n) AS g FROM ?',
				'none',
				'[{f:U l:U ns:U d:0# g:U}]',
			],
			['SELECT COUNT(*) AS c, SUM(n) AS s FROM ? WHERE n > 100', 'plain', '[{c:0# s:0#}]'],
			['SELECT COUNT(*) AS c, SUM(n) AS s FROM ?', 'plain', '[{c:5# s:15#}]'],
			['SELECT COUNT(*) + 1 AS c FROM ? WHERE 1 = 0', 'plain', '[{c:1#}]'],
			['SELECT a, COUNT(*) AS c, SUM(n) AS s FROM ? GROUP BY a', 'none', '[]'],
			['SELECT a, COUNT(*) AS c FROM ? WHERE n > 100 GROUP BY a', 'plain', '[]'],
			['SELECT a, b, COUNT(*) AS c FROM ? GROUP BY ROLLUP(a, b)', 'none', '[]'],
			['SELECT a, b, COUNT(*) AS c FROM ? GROUP BY CUBE(a, b)', 'none', '[]'],
			['SELECT a, COUNT(*) AS c FROM ? GROUP BY GROUPING SETS((a), (b))', 'none', '[]'],
		]);
	});

	it('F) HAVING can remove every group', function () {
		check([
			['SELECT a, COUNT(*) AS c FROM ? GROUP BY a HAVING COUNT(*) > 100', 'plain', '[]'],
			[
				'SELECT a, b, COUNT(*) AS c FROM ? GROUP BY ROLLUP(a, b) HAVING COUNT(*) > 100',
				'plain',
				'[]',
			],
			[
				'SELECT a, COUNT(*) AS c FROM ? GROUP BY a HAVING COUNT(*) > 1',
				'plain',
				'[{a:3# c:2#} {a:1# c:2#}]',
			],
			['SELECT a, COUNT(*) AS c FROM ? GROUP BY a HAVING 1 = 0', 'none', '[]'],
		]);
	});

	it('G) DISTINCT gives the last row of each key, whole numbers first', function () {
		check([
			['SELECT DISTINCT a FROM ?', 'plain', '[{a:1#} {a:2#} {a:3#}]'],
			[
				'SELECT DISTINCT a FROM ?',
				'mixed',
				'[{a:1#} {a:"2"} {a:10#} {a:"z"} {a:"y"} {a:-1#} {a:1.5#} {a:"01"}]',
			],
			[
				'SELECT DISTINCT a FROM ?',
				'sameText',
				'[{a:"1"} {a:"null"} {a:U} {a:"undefined"} {a:"true"} {a:"1.5"}]',
			],
			['SELECT DISTINCT a FROM ?', 'nothing', '[{a:"0"} {a:"null"} {a:"x"} {a:""}]'],
			['SELECT DISTINCT a FROM ?', 'objects', '[{a:{x:1#}} {a:{x:"1"}} {a:"[1,2]"} {a:"1,2"}]'],
			[
				'SELECT DISTINCT a, b FROM ?',
				'plain',
				'[{a:3# b:"x"} {a:1# b:"y"} {a:3# b:"y"} {a:2# b:"x"}]',
			],
			['SELECT DISTINCT a, b FROM ?', 'two', '[{a:1# b:"x"} {a:1# b:"y"} {a:"p" b:"q`r"}]'],
			[
				'SELECT DISTINCT b, a FROM ?',
				'two',
				'[{b:"x" a:1#} {b:"y" a:1#} {b:"r" a:"p`q"} {b:"q`r" a:"p"}]',
			],
			['SELECT DISTINCT * FROM ?', 'two', '[{a:1# b:"x"} {a:1# b:"y"} {a:"p" b:"q`r"}]'],
			['SELECT DISTINCT a FROM ?', 'none', '[]'],
			['SELECT DISTINCT a FROM ? WHERE n > 100', 'plain', '[]'],
			['SELECT DISTINCT a FROM ? LIMIT 3', 'mixed', '[{a:1#} {a:"2"} {a:10#}]'],
			['SELECT COUNT(*) AS c FROM (SELECT DISTINCT a FROM ?)', 'sameText', '[{c:6#}]'],
		]);
	});

	it('H) DISTINCT with ORDER BY keeps the first row of each key', function () {
		check([
			['SELECT DISTINCT a FROM ? ORDER BY a', 'plain', '[{a:1#} {a:2#} {a:3#}]'],
			['SELECT DISTINCT a FROM ? ORDER BY a DESC', 'plain', '[{a:3#} {a:2#} {a:1#}]'],
			[
				'SELECT DISTINCT a, b FROM ? ORDER BY b, a',
				'plain',
				'[{a:2# b:"x"} {a:3# b:"x"} {a:1# b:"y"} {a:3# b:"y"}]',
			],
			['SELECT DISTINCT a FROM ? ORDER BY n DESC', 'plain', '[{a:2#} {a:1#} {a:3#}]'],
			[
				'SELECT DISTINCT a FROM ? ORDER BY n',
				'sameText',
				'[{a:1#} {a:N} {a:U} {a:"undefined"} {a:true} {a:1.5#}]',
			],
			[
				'SELECT DISTINCT a FROM ? ORDER BY n DESC',
				'sameText',
				'[{a:1.5#} {a:true} {a:"undefined"} {a:U} {a:N} {a:1#}]',
			],
			[
				'SELECT DISTINCT a, b FROM ? ORDER BY b',
				'two',
				'[{a:"p`q" b:"r"} {a:1# b:"x"} {a:1# b:"y"}]',
			],
			['SELECT DISTINCT a FROM ? ORDER BY a', 'none', '[]'],
			['SELECT DISTINCT a FROM ? ORDER BY n LIMIT 4', 'mixed', '[{a:"z"} {a:10#} {a:2#} {a:"y"}]'],
		]);
	});

	it('I) A compiled statement starts a new partition on every run', function () {
		const grouped = alasql.compile('SELECT a, COUNT(*) AS c FROM ? GROUP BY a');
		const whole = alasql.compile('SELECT COUNT(*) AS c, SUM(n) AS s FROM ?');
		const distinct = alasql.compile('SELECT DISTINCT a FROM ?');
		for (let run = 0; run < 3; run++) {
			assert.strictEqual(show(grouped([data.plain])), '[{a:3# c:2#} {a:1# c:2#} {a:2# c:1#}]');
			assert.strictEqual(show(grouped([data.none])), '[]');
			assert.strictEqual(show(whole([data.plain])), '[{c:5# s:15#}]');
			assert.strictEqual(show(whole([data.none])), '[{c:0# s:0#}]');
			assert.strictEqual(show(distinct([data.plain])), '[{a:1#} {a:2#} {a:3#}]');
			assert.strictEqual(show(distinct([data.none])), '[]');
		}
	});
});
