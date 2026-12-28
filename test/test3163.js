if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

/*
	The v4 rules of ORDER BY, DISTINCT and the set operations on a matrix of values. A result is
	written as indexes into VALUES (or row ids for ORDER BY), so the order and the identity of
	every value show. The expected results at the end were recorded on main before #3163.
*/

describe('Test 3163 - v4 rules of ORDER BY, DISTINCT and set operations', function () {
	const VALUES = [
		1,
		-1,
		2.5,
		10,
		3,
		'a',
		'B',
		'b',
		'A',
		'10',
		'9',
		'1',
		'',
		0,
		false,
		true,
		NaN,
		null,
		undefined,
		new Date(Date.UTC(2020, 0, 1)),
		new Date(Date.UTC(2021, 0, 1)),
		new Date(Date.UTC(2020, 0, 1)),
		{x: 1},
		{x: 1},
		{x: 2},
		[1],
		[1, 2],
		'a`b',
		'b`c',
		'c',
		'2020-01-01',
	];
	const SETS = {
		numbers: [4, 1, 17, 0, 18, 13, 2, 16, 3, 0],
		text: [7, 8, 5, 12, 17, 6, 9, 10, 27, 5],
		falsy: [13, 12, 14, 17, 18, 16, 0, 13, 12],
		mixed: [0, 11, 5, 3, 9, 17, 15, 14, 12, 13, 2],
		dates: [20, 19, 17, 21, 30, 18],
		objects: [22, 24, 23, 25, 26, 17, 25],
		numeric: [0, 11, 3, 17, 15, 14, 12, 13, 2],
		days: [20, 19, 17, 18],
		things: [22, 25, 26, 17, 18],
	};
	// The sets on which the ORDER BY comparator is a consistent order. On text and numbers, a date
	// and text, or two objects that are equal but not the same, it says a < b and b < a, and the
	// order depends on the sort of the engine.
	const ORDERED = ['numbers', 'text', 'falsy', 'numeric', 'days', 'things'];
	// Two columns: v and w
	const PAIRS = {
		two: [
			[5, 0],
			[5, 1],
			[7, 17],
			[17, 0],
			[5, 13],
			[8, 3],
			[17, 4],
			[7, 0],
		],
		backtick: [
			[27, 29],
			[5, 28],
			[5, 29],
			[27, 29],
		],
	};

	function rows(set) {
		return SETS[set].map((v, i) => ({i, v: VALUES[v]}));
	}
	function pairs(set) {
		return PAIRS[set].map(([v, w], i) => ({i, v: VALUES[v], w: VALUES[w]}));
	}
	function at(value) {
		const i = VALUES.findIndex(x => Object.is(x, value));
		return i < 0 ? '?' + String(value) : i;
	}
	function ids(res) {
		return res.map(r => r.i);
	}
	function cells(res) {
		return res.map(r =>
			Object.entries(r)
				.map(([key, value]) => key + '=' + at(value))
				.join(' ')
		);
	}
	function run(sql, params, describe) {
		try {
			return describe(alasql(sql, params));
		} catch (e) {
			return 'error: ' + e.message;
		}
	}
	function check(name, actual) {
		assert.deepStrictEqual(actual, expected[name], name);
	}

	const DIRECTIONS = [
		'',
		' ASC',
		' DESC',
		' ASC NULLS FIRST',
		' ASC NULLS LAST',
		' DESC NULLS FIRST',
		' DESC NULLS LAST',
		' COLLATE NOCASE',
		' COLLATE NOCASE DESC',
	];

	before(function () {
		alasql('create database test3163');
		alasql('use test3163');
		alasql('create table d (i int, v date)');
		alasql('insert into d select i, v from ?', [rows('days')]);
	});

	after(function () {
		alasql.options.valueof = false;
		alasql('drop database test3163');
	});

	it('A) ORDER BY one item', function () {
		ORDERED.forEach(set => {
			DIRECTIONS.forEach(direction => {
				const sql = 'SELECT i FROM ? ORDER BY v' + direction;
				check(set + ':' + sql, run(sql, [rows(set)], ids));
			});
		});
	});

	it('B) ORDER BY with valueOf', function () {
		['SELECT i FROM d ORDER BY v', 'SELECT i FROM d ORDER BY v DESC'].forEach(sql => {
			check('table:' + sql, run(sql, [], ids));
		});
		alasql.options.valueof = true;
		try {
			ORDERED.forEach(set => {
				['', ' DESC', ' ASC NULLS LAST', ' COLLATE NOCASE'].forEach(direction => {
					const sql = 'SELECT i FROM ? ORDER BY v' + direction;
					check('valueof:' + set + ':' + sql, run(sql, [rows(set)], ids));
				});
			});
		} finally {
			alasql.options.valueof = false;
		}
	});

	it('C) ORDER BY two items', function () {
		[
			'SELECT i FROM ? ORDER BY v, w',
			'SELECT i FROM ? ORDER BY v DESC, w',
			'SELECT i FROM ? ORDER BY v ASC NULLS FIRST, w DESC NULLS LAST',
			'SELECT i FROM ? ORDER BY v COLLATE NOCASE, w DESC',
		].forEach(sql => {
			check('two:' + sql, run(sql, [pairs('two')], ids));
		});
	});

	it('D) DISTINCT', function () {
		Object.keys(SETS).forEach(set => {
			const sql = 'SELECT DISTINCT v FROM ?';
			check(set + ':' + sql, run(sql, [rows(set)], cells));
		});
		Object.keys(PAIRS).forEach(set => {
			const sql = 'SELECT DISTINCT v, w FROM ?';
			check(set + ':' + sql, run(sql, [pairs(set)], cells));
		});
		// The keys come from the first row
		const sql = 'SELECT DISTINCT * FROM ?';
		check(
			'keys:' + sql,
			run(
				sql,
				[[{v: VALUES[0]}, {v: VALUES[0], w: VALUES[3]}, {w: VALUES[4], v: VALUES[0]}]],
				cells
			)
		);
	});

	it('E) UNION, EXCEPT and INTERSECT', function () {
		[
			['numbers', 'mixed'],
			['mixed', 'numbers'],
			['text', 'mixed'],
			['falsy', 'falsy'],
			['dates', 'dates'],
			['objects', 'objects'],
		].forEach(([a, b]) => {
			['UNION', 'EXCEPT', 'INTERSECT'].forEach(op => {
				const sql = 'SELECT v FROM ? ' + op + ' SELECT v FROM ?';
				check(a + ',' + b + ':' + sql, run(sql, [rows(a), rows(b)], cells));
			});
		});
		['UNION', 'EXCEPT', 'INTERSECT'].forEach(op => {
			const sql = 'SELECT v, w FROM ? ' + op + ' SELECT v, w FROM ?';
			check('two,backtick:' + sql, run(sql, [pairs('two'), pairs('backtick')], cells));
		});
	});

	// Recorded on main at e1d75e3d, the same on Node and Bun
	// prettier-ignore
	const expected = {
		'numbers:SELECT i FROM ? ORDER BY v': [1,2,4,5,7,3,9,6,0,8],
		'numbers:SELECT i FROM ? ORDER BY v ASC': [1,2,4,5,7,3,9,6,0,8],
		'numbers:SELECT i FROM ? ORDER BY v DESC': [8,0,6,3,9,2,4,5,7,1],
		'numbers:SELECT i FROM ? ORDER BY v ASC NULLS FIRST': [2,4,1,5,7,3,9,6,0,8],
		'numbers:SELECT i FROM ? ORDER BY v ASC NULLS LAST': [1,5,7,3,9,6,0,8,2,4],
		'numbers:SELECT i FROM ? ORDER BY v DESC NULLS FIRST': [2,4,8,0,6,3,9,5,7,1],
		'numbers:SELECT i FROM ? ORDER BY v DESC NULLS LAST': [8,0,6,3,9,5,7,1,2,4],
		'numbers:SELECT i FROM ? ORDER BY v COLLATE NOCASE': [1,2,4,5,7,3,9,6,0,8],
		'numbers:SELECT i FROM ? ORDER BY v COLLATE NOCASE DESC': [8,0,6,3,9,2,4,5,7,1],
		'text:SELECT i FROM ? ORDER BY v': [3,4,6,7,1,5,2,9,8,0],
		'text:SELECT i FROM ? ORDER BY v ASC': [3,4,6,7,1,5,2,9,8,0],
		'text:SELECT i FROM ? ORDER BY v DESC': [0,8,2,9,5,1,7,6,3,4],
		'text:SELECT i FROM ? ORDER BY v ASC NULLS FIRST': [4,3,6,7,1,5,2,9,8,0],
		'text:SELECT i FROM ? ORDER BY v ASC NULLS LAST': [3,6,7,1,5,2,9,8,0,4],
		'text:SELECT i FROM ? ORDER BY v DESC NULLS FIRST': [4,0,8,2,9,5,1,7,6,3],
		'text:SELECT i FROM ? ORDER BY v DESC NULLS LAST': [0,8,2,9,5,1,7,6,3,4],
		'text:SELECT i FROM ? ORDER BY v COLLATE NOCASE': [3,4,6,7,1,2,9,8,0,5],
		'text:SELECT i FROM ? ORDER BY v COLLATE NOCASE DESC': [0,5,8,1,2,9,7,6,3,4],
		'falsy:SELECT i FROM ? ORDER BY v': [0,1,2,3,4,5,7,8,6],
		'falsy:SELECT i FROM ? ORDER BY v ASC': [0,1,2,3,4,5,7,8,6],
		'falsy:SELECT i FROM ? ORDER BY v DESC': [6,0,1,2,3,4,5,7,8],
		'falsy:SELECT i FROM ? ORDER BY v ASC NULLS FIRST': [3,4,0,1,2,5,7,8,6],
		'falsy:SELECT i FROM ? ORDER BY v ASC NULLS LAST': [0,1,2,5,7,8,6,3,4],
		'falsy:SELECT i FROM ? ORDER BY v DESC NULLS FIRST': [3,4,6,0,1,2,5,7,8],
		'falsy:SELECT i FROM ? ORDER BY v DESC NULLS LAST': [6,0,1,2,5,7,8,3,4],
		'falsy:SELECT i FROM ? ORDER BY v COLLATE NOCASE': [0,1,2,3,4,5,7,8,6],
		'falsy:SELECT i FROM ? ORDER BY v COLLATE NOCASE DESC': [6,0,1,2,3,4,5,7,8],
		'numeric:SELECT i FROM ? ORDER BY v': [3,5,6,7,0,1,4,8,2],
		'numeric:SELECT i FROM ? ORDER BY v ASC': [3,5,6,7,0,1,4,8,2],
		'numeric:SELECT i FROM ? ORDER BY v DESC': [2,8,0,1,4,3,5,6,7],
		'numeric:SELECT i FROM ? ORDER BY v ASC NULLS FIRST': [3,5,6,7,0,1,4,8,2],
		'numeric:SELECT i FROM ? ORDER BY v ASC NULLS LAST': [5,6,7,0,1,4,8,2,3],
		'numeric:SELECT i FROM ? ORDER BY v DESC NULLS FIRST': [3,2,8,0,1,4,5,6,7],
		'numeric:SELECT i FROM ? ORDER BY v DESC NULLS LAST': [2,8,0,1,4,5,6,7,3],
		'numeric:SELECT i FROM ? ORDER BY v COLLATE NOCASE': [3,5,6,7,0,1,4,8,2],
		'numeric:SELECT i FROM ? ORDER BY v COLLATE NOCASE DESC': [2,8,0,1,4,3,5,6,7],
		'days:SELECT i FROM ? ORDER BY v': [2,3,1,0],
		'days:SELECT i FROM ? ORDER BY v ASC': [2,3,1,0],
		'days:SELECT i FROM ? ORDER BY v DESC': [0,1,2,3],
		'days:SELECT i FROM ? ORDER BY v ASC NULLS FIRST': [2,3,1,0],
		'days:SELECT i FROM ? ORDER BY v ASC NULLS LAST': [1,0,2,3],
		'days:SELECT i FROM ? ORDER BY v DESC NULLS FIRST': [2,3,0,1],
		'days:SELECT i FROM ? ORDER BY v DESC NULLS LAST': [0,1,2,3],
		'days:SELECT i FROM ? ORDER BY v COLLATE NOCASE': [2,3,1,0],
		'days:SELECT i FROM ? ORDER BY v COLLATE NOCASE DESC': [0,1,2,3],
		'things:SELECT i FROM ? ORDER BY v': [3,4,1,2,0],
		'things:SELECT i FROM ? ORDER BY v ASC': [3,4,1,2,0],
		'things:SELECT i FROM ? ORDER BY v DESC': [0,2,1,3,4],
		'things:SELECT i FROM ? ORDER BY v ASC NULLS FIRST': [3,4,1,2,0],
		'things:SELECT i FROM ? ORDER BY v ASC NULLS LAST': [1,2,0,3,4],
		'things:SELECT i FROM ? ORDER BY v DESC NULLS FIRST': [3,4,0,2,1],
		'things:SELECT i FROM ? ORDER BY v DESC NULLS LAST': [0,2,1,3,4],
		'things:SELECT i FROM ? ORDER BY v COLLATE NOCASE': [3,4,1,2,0],
		'things:SELECT i FROM ? ORDER BY v COLLATE NOCASE DESC': [0,2,1,3,4],
		'table:SELECT i FROM d ORDER BY v': [2,3,1,0],
		'table:SELECT i FROM d ORDER BY v DESC': [0,1,2,3],
		'valueof:numbers:SELECT i FROM ? ORDER BY v': [1,2,4,5,7,3,9,6,0,8],
		'valueof:numbers:SELECT i FROM ? ORDER BY v DESC': [8,0,6,3,9,2,4,5,7,1],
		'valueof:numbers:SELECT i FROM ? ORDER BY v ASC NULLS LAST': [1,5,7,3,9,6,0,8,2,4],
		'valueof:numbers:SELECT i FROM ? ORDER BY v COLLATE NOCASE': [1,2,4,5,7,3,9,6,0,8],
		'valueof:text:SELECT i FROM ? ORDER BY v': [3,4,6,7,1,5,2,9,8,0],
		'valueof:text:SELECT i FROM ? ORDER BY v DESC': [0,8,2,9,5,1,7,6,3,4],
		'valueof:text:SELECT i FROM ? ORDER BY v ASC NULLS LAST': [3,6,7,1,5,2,9,8,0,4],
		'valueof:text:SELECT i FROM ? ORDER BY v COLLATE NOCASE': [3,4,6,7,1,2,9,8,0,5],
		'valueof:falsy:SELECT i FROM ? ORDER BY v': [0,1,2,3,4,5,7,8,6],
		'valueof:falsy:SELECT i FROM ? ORDER BY v DESC': [6,0,1,2,3,4,5,7,8],
		'valueof:falsy:SELECT i FROM ? ORDER BY v ASC NULLS LAST': [0,1,2,5,7,8,6,3,4],
		'valueof:falsy:SELECT i FROM ? ORDER BY v COLLATE NOCASE': [0,1,2,3,4,5,7,8,6],
		'valueof:numeric:SELECT i FROM ? ORDER BY v': [3,5,6,7,0,1,4,8,2],
		'valueof:numeric:SELECT i FROM ? ORDER BY v DESC': [2,8,0,1,4,3,5,6,7],
		'valueof:numeric:SELECT i FROM ? ORDER BY v ASC NULLS LAST': [5,6,7,0,1,4,8,2,3],
		'valueof:numeric:SELECT i FROM ? ORDER BY v COLLATE NOCASE': [3,5,6,7,0,1,4,8,2],
		'valueof:days:SELECT i FROM ? ORDER BY v': [2,3,1,0],
		'valueof:days:SELECT i FROM ? ORDER BY v DESC': [0,1,2,3],
		'valueof:days:SELECT i FROM ? ORDER BY v ASC NULLS LAST': [1,0,2,3],
		'valueof:days:SELECT i FROM ? ORDER BY v COLLATE NOCASE': [2,3,1,0],
		'valueof:things:SELECT i FROM ? ORDER BY v': [3,4,1,2,0],
		'valueof:things:SELECT i FROM ? ORDER BY v DESC': [0,2,1,3,4],
		'valueof:things:SELECT i FROM ? ORDER BY v ASC NULLS LAST': [1,2,0,3,4],
		'valueof:things:SELECT i FROM ? ORDER BY v COLLATE NOCASE': [3,4,1,2,0],
		'two:SELECT i FROM ? ORDER BY v, w': [3,6,5,1,4,0,2,7],
		'two:SELECT i FROM ? ORDER BY v DESC, w': [2,7,1,4,0,5,3,6],
		'two:SELECT i FROM ? ORDER BY v ASC NULLS FIRST, w DESC NULLS LAST': [6,3,5,0,4,1,7,2],
		'two:SELECT i FROM ? ORDER BY v COLLATE NOCASE, w DESC': [6,3,5,0,4,1,7,2],
		'numbers:SELECT DISTINCT v FROM ?': ['v=13','v=0','v=4','v=3','v=1','v=17','v=18','v=2','v=16'],
		'text:SELECT DISTINCT v FROM ?': ['v=10','v=9','v=7','v=8','v=5','v=12','v=17','v=6','v=27'],
		'falsy:SELECT DISTINCT v FROM ?': ['v=13','v=0','v=12','v=14','v=17','v=16'],
		'mixed:SELECT DISTINCT v FROM ?': ['v=13','v=11','v=9','v=5','v=17','v=15','v=14','v=12','v=2'],
		'dates:SELECT DISTINCT v FROM ?': ['v=20','v=21','v=17','v=30','v=18'],
		'objects:SELECT DISTINCT v FROM ?': ['v=23','v=24','v=25','v=26','v=17'],
		'numeric:SELECT DISTINCT v FROM ?': ['v=13','v=11','v=3','v=17','v=15','v=14','v=12','v=2'],
		'days:SELECT DISTINCT v FROM ?': ['v=20','v=19','v=17','v=18'],
		'things:SELECT DISTINCT v FROM ?': ['v=22','v=25','v=26','v=17','v=18'],
		'two:SELECT DISTINCT v, w FROM ?': ['v=5 w=0','v=5 w=1','v=7 w=17','v=17 w=0','v=5 w=13','v=8 w=3','v=17 w=4','v=7 w=0'],
		'backtick:SELECT DISTINCT v, w FROM ?': ['v=27 w=29','v=5 w=29'],
		'keys:SELECT DISTINCT * FROM ?': ['w=4 v=0'],
		'numbers,mixed:SELECT v FROM ? UNION SELECT v FROM ?': ['v=0','v=11','v=5','v=3','v=9','v=17','v=15','v=14','v=12','v=13','v=2','v=4','v=1','v=18','v=16'],
		'numbers,mixed:SELECT v FROM ? EXCEPT SELECT v FROM ?': ['v=4','v=1','v=18','v=16'],
		'numbers,mixed:SELECT v FROM ? INTERSECT SELECT v FROM ?': ['v=17','v=0','v=13','v=2','v=3','v=0'],
		'mixed,numbers:SELECT v FROM ? UNION SELECT v FROM ?': ['v=4','v=1','v=17','v=0','v=18','v=13','v=2','v=16','v=3','v=0','v=11','v=5','v=9','v=15','v=14','v=12'],
		'mixed,numbers:SELECT v FROM ? EXCEPT SELECT v FROM ?': ['v=11','v=5','v=9','v=15','v=14','v=12'],
		'mixed,numbers:SELECT v FROM ? INTERSECT SELECT v FROM ?': ['v=0','v=3','v=17','v=13','v=2'],
		'text,mixed:SELECT v FROM ? UNION SELECT v FROM ?': ['v=0','v=11','v=5','v=3','v=9','v=17','v=15','v=14','v=12','v=13','v=2','v=7','v=8','v=6','v=10','v=27'],
		'text,mixed:SELECT v FROM ? EXCEPT SELECT v FROM ?': ['v=7','v=8','v=6','v=10','v=27'],
		'text,mixed:SELECT v FROM ? INTERSECT SELECT v FROM ?': ['v=5','v=12','v=17','v=9','v=5'],
		'falsy,falsy:SELECT v FROM ? UNION SELECT v FROM ?': ['v=13','v=12','v=14','v=17','v=18','v=16','v=0','v=13','v=12','v=16'],
		'falsy,falsy:SELECT v FROM ? EXCEPT SELECT v FROM ?': ['v=16'],
		'falsy,falsy:SELECT v FROM ? INTERSECT SELECT v FROM ?': ['v=13','v=12','v=14','v=17','v=18','v=0','v=13','v=12'],
		'dates,dates:SELECT v FROM ? UNION SELECT v FROM ?': ['v=20','v=19','v=17','v=21','v=30','v=18'],
		'dates,dates:SELECT v FROM ? EXCEPT SELECT v FROM ?': [],
		'dates,dates:SELECT v FROM ? INTERSECT SELECT v FROM ?': ['v=20','v=19','v=17','v=21','v=30','v=18'],
		'objects,objects:SELECT v FROM ? UNION SELECT v FROM ?': ['v=22','v=24','v=23','v=25','v=26','v=17','v=25'],
		'objects,objects:SELECT v FROM ? EXCEPT SELECT v FROM ?': [],
		'objects,objects:SELECT v FROM ? INTERSECT SELECT v FROM ?': ['v=22','v=24','v=23','v=25','v=26','v=17','v=25'],
		'two,backtick:SELECT v, w FROM ? UNION SELECT v, w FROM ?': ['v=27 w=29','v=5 w=28','v=5 w=29','v=27 w=29','v=5 w=0','v=5 w=1','v=7 w=17','v=17 w=0','v=5 w=13','v=8 w=3','v=17 w=4','v=7 w=0'],
		'two,backtick:SELECT v, w FROM ? EXCEPT SELECT v, w FROM ?': ['v=5 w=0','v=5 w=1','v=7 w=17','v=17 w=0','v=5 w=13','v=8 w=3','v=17 w=4','v=7 w=0'],
		'two,backtick:SELECT v, w FROM ? INTERSECT SELECT v, w FROM ?': [],
	};
});
