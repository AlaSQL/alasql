import {escapeq} from '../utils/helpers.js';
import {Node} from '../expression/node.js';

export default function install(alasql, internal) {
	var yy = alasql.yy;
	/*
//
// ROLLUP(), CUBE(), GROUPING SETS() for Alasql.js
// Date: 03.11.2014
// (c) 2014, Andrey Gershun
//
*/

	// One GROUP BY item in one grouping set: {node, name, expression}. name is the name the item
	// has in 4.x, as the text it is in generated code: the nick of a column, the text of
	// any other expression. made lists every item in the order GROUP BY is read.
	function columnItem(col, made) {
		const item = {node: col, name: col.nick, expression: false};
		made.push(item);
		return item;
	}

	function expressionItem(node, made) {
		const item = {node, name: escapeq(node.toString()), expression: true};
		made.push(item);
		return item;
	}

	// A grouped expression in parentheses is the same expression: (a) groups by the column a
	const bare = g => (g instanceof Node ? g.bare() : g);

	/**
 Calculate ROLLUP() combination
 */

	const rollup = (a, made) => {
		a = a.map(bare);
		const rr = [];
		let mask = 0;
		const glen = a.length;

		for (let g = 0; g < glen + 1; g++) {
			const ss = [];
			for (let i = 0; i < glen; i++) {
				let aaa;
				if (a[i] instanceof yy.Column) {
					a[i].nick = escapeq(a[i].columnid);
					aaa = columnItem(a[i], made);
				} else {
					aaa = expressionItem(a[i], made);
				}

				if (mask & (1 << i)) ss.push(aaa);
			}
			rr.push(ss);
			mask = (mask << 1) + 1;
		}
		return rr;
	};

	/**
 Calculate CUBE()
 */
	const cube = (a, made) => {
		const rr = [];
		const glen = a.length;
		const glenCube = 1 << glen;

		for (let g = 0; g < glenCube; g++) {
			let ss = [];
			for (let i = 0; i < glen; i++) {
				if (g & (1 << i)) {
					ss = ss.concat(decartes(a[i], made));
				}
			}
			rr.push(ss);
		}
		return rr;
	};

	/**
	 * GROUPING SETS()
	 */
	const groupingsets = (a, made) =>
		a.reduce((acc, d) => {
			if (Array.isArray(d)) d = d.map(bare);
			// A nested CUBE, ROLLUP or GROUPING SETS adds all of its sets
			acc = acc.concat(decartes(d instanceof yy.GroupExpression ? [d] : d, made));
			return acc;
		}, []);

	/**
	 * Cartesian production
	 */
	const cartes = (a1, a2) => {
		const rrr = [];
		for (let i1 = 0; i1 < a1.length; i1++) {
			for (let i2 = 0; i2 < a2.length; i2++) {
				rrr.push(a1[i1].concat(a2[i2]));
			}
		}
		return rrr;
	};

	/**
 The grouping sets of a GROUP BY list: one list of items per set
 */ function decartes(gv, made) {
		if (Array.isArray(gv)) {
			let res = [[]];
			for (let t = 0; t < gv.length; t++) {
				if (gv[t] instanceof yy.Column) {
					gv[t].nick = gv[t].nick ? escapeq(gv[t].nick) : escapeq(gv[t].columnid);
					const item = columnItem(gv[t], made);
					res = res.map(r => r.concat(item));
				} else if (gv[t] instanceof yy.GroupExpression) {
					if (gv[t].type == 'ROLLUP') res = cartes(res, rollup(gv[t].group, made));
					else if (gv[t].type == 'CUBE') res = cartes(res, cube(gv[t].group, made));
					else if (gv[t].type == 'GROUPING SETS')
						res = cartes(res, groupingsets(gv[t].group, made));
					else throw new Error('Unknown grouping function');
				} else {
					const item = expressionItem(gv[t], made);
					res = res.map(r => r.concat(item));
				}
			}
			return res;
		}

		gv = bare(gv);
		if (gv instanceof yy.Column) {
			gv.nick = escapeq(gv.columnid);
			return [columnItem(gv, made)];
		}

		return [expressionItem(gv, made)];
	}

	internal.groupingSets = decartes;
}
