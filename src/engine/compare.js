import {arrayUnionDeep, arrayExceptDeep, arrayIntersectDeep, deepEqual} from '../utils/helpers.js';

/*
	When two values are equal and which comes first, for ORDER BY, DISTINCT and the set
	operations. v4 holds today's rules, which differ from each other: DISTINCT merges 1 and '1'
	and UNION does not, UNION merges two different dates and DISTINCT does not.
*/

export default function install(alasql, internal) {
	internal.compare = {
		v4: {
			// The body of the ORDER BY comparator (a, b). items: [{direction, nullsOrder, nocase, valueOf}].
			// key(side, i) is the JS text that reads key i of row a or b.
			orderJS(items, key) {
				var s = '';
				var sk = '';
				items.forEach(function (item, i) {
					var a = key('a', i);
					var b = key('b', i);
					if (item.nullsOrder) {
						if (item.nullsOrder == 'FIRST') {
							s += 'if((' + a + ' != null) && (' + b + ' == null)) return 1;';
						} else if (item.nullsOrder == 'LAST') {
							s += 'if((' + a + ' == null) && (' + b + ' != null)) return 1;';
						}
						s += 'if((' + a + ' == null) == (' + b + ' == null)) {';
						sk += '}';
					}

					var dg = item.valueOf ? '.valueOf()' : '';
					var va = '(' + a + "||'')" + dg;
					var vb = '(' + b + "||'')" + dg;
					// COLLATE NOCASE ignores case in text; numbers and other values compare as they are
					if (item.nocase) {
						va = '(typeof (y=' + va + ")=='string'?y.toUpperCase():y)";
						vb = '(typeof (y=' + vb + ")=='string'?y.toUpperCase():y)";
					}
					s += 'if(' + va + (item.direction == 'ASC' ? '>' : '<') + vb + ')return 1;';
					s += 'if(' + va + '==' + vb + '){';
					sk += '}';
				});
				return s + 'return 0;' + sk + 'return -1';
			},

			// The DISTINCT key of a row: its values under keys, an object as JSON, joined with a backtick
			distinctKey(row, keys) {
				return keys
					.map(function (k) {
						var val = row[k];
						return typeof val === 'object' ? JSON.stringify(val) : val;
					})
					.join('`');
			},

			sameRow: deepEqual,
			union: arrayUnionDeep,
			except: arrayExceptDeep,
			intersect: arrayIntersectDeep,
		},
	};
}
