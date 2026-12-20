import {arrayUnionDeep, arrayExceptDeep, arrayIntersectDeep, deepEqual} from '../utils/helpers.js';

/*
	When two values are equal and which comes first, for ORDER BY, DISTINCT and the set
	operations. v4 holds today's rules, which differ from each other: DISTINCT merges 1 and '1'
	and UNION does not, UNION merges two different dates and DISTINCT does not. The ORDER BY
	inside GROUP_CONCAT has a rule of its own.
*/

// One key of two rows of GROUP_CONCAT. Two values that are neither === nor in order by < do not
// tie: the first goes after the second, as it did when this rule lived in the aggregate.
function groupConcatKey(a, b, item) {
	if (a === b) return 0;

	const aNull = a === null || a === undefined;
	const bNull = b === null || b === undefined;
	if (aNull && bNull) return 0;
	if (aNull) return item.nullsOrder === 'FIRST' ? -1 : 1;
	if (bNull) return item.nullsOrder === 'FIRST' ? 1 : -1;

	const ascending = item.direction === 'ASC';
	if (typeof a === 'string' && typeof b === 'string') {
		if (item.nocase) {
			a = a.toUpperCase();
			b = b.toUpperCase();
		}
		return ascending ? a.localeCompare(b) : b.localeCompare(a);
	}
	return ascending ? (a < b ? -1 : 1) : b < a ? -1 : 1;
}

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

			// The ORDER BY comparator of GROUP_CONCAT, over the keys of two rows.
			// items: [{direction, nullsOrder, nocase}], one per key. Text compares by locale and
			// NULL is last in both directions, where ORDER BY of a SELECT uses > and has NULL first.
			groupConcat(a, b, items) {
				for (let i = 0; i < items.length; i++) {
					const c = groupConcatKey(a[i], b[i], items[i]);
					if (c) return c;
				}
				return 0;
			},

			sameRow: deepEqual,
			union: arrayUnionDeep,
			except: arrayExceptDeep,
			intersect: arrayIntersectDeep,
		},
	};
}
