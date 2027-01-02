import {deepEqual, setOwn} from '../utils/helpers.js';
import {hasNoValue, NULL_KEY} from './nullvalue.js';

/*
	When two values are equal and which comes first, for ORDER BY, DISTINCT, GROUP BY and the set
	operations. The feature flag compare (featureflags.js) names the entry of internal.compare that
	a statement is compiled with.

	v4 holds today's rules, which differ from each other: DISTINCT merges 1 and '1' and UNION does
	not, UNION merges two different dates and DISTINCT does not.

	The rule of the set operations is deepEqual. A row has a key (rowKey) when deepEqual is a
	plain "same keys, same values" for it, and such rows are looked up by the key (#3167).
	deepEqual is no consistent "same" for the other rows: an undefined value matches a missing
	key, in one direction only. So a pair with such a row is still compared with deepEqual, the
	left row first, as it always was.
*/

// A value as part of a row key, or undefined for a value that deepEqual does not compare with ===
// alone. Text carries its length, so no text can look like the end of one value and the start of
// the next.
function valueKey(value) {
	if (value === null) return 'z';
	if (typeof value === 'string') return 's' + value.length + ':' + value;
	if (typeof value === 'number') return value === value ? 'n' + value + ';' : undefined;
	if (typeof value === 'bigint') return 'i' + value + ';';
	if (typeof value === 'boolean') return value ? 't' : 'f';
	return undefined;
}

// A text that two rows share exactly when deepEqual says they are the same row. Only a plain
// object whose values are all text, numbers other than NaN, bigints, booleans or NULL has one.
// With noNull a column that is NULL is left out, as if it was not there.
function rowKey(row, noNull) {
	if (row === null || typeof row !== 'object') return undefined;
	const proto = Object.getPrototypeOf(row);
	if (proto !== Object.prototype && proto !== null) return undefined;

	let key = '';
	const names = Object.keys(row).sort();
	for (let i = 0; i < names.length; i++) {
		const value = valueKey(row[names[i]]);
		if (value === undefined || value === 'z') {
			if (noNull && hasNoValue(row[names[i]])) continue;
			if (value === undefined) return undefined;
		}
		key += names[i].length + ':' + names[i] + value;
	}
	return key;
}

// The rows that a set operation compares a row with. Rows with a key are found in a Set.
// The rows without one are walked, and a row without a key walks them all.
// With noNull a row is compared without its columns that are NULL.
function rowSet(noNull) {
	const rows = [];
	const keys = new Set();
	const keyless = [];
	const read = noNull ? withoutNull : row => row;
	// What the rows are compared as. Only a row without a key needs it, so it is made late
	const compared = [];
	function everyRow() {
		for (let i = compared.length; i < rows.length; i++) compared.push(read(rows[i]));
		return compared;
	}

	function add(row, key) {
		rows.push(row);
		if (key === undefined) keyless.push(read(row));
		else keys.add(key);
	}
	function has(row, key) {
		if (key !== undefined && keys.has(key)) return true;
		const others = key === undefined ? everyRow() : keyless;
		if (others.length === 0) return false;
		const same = read(row);
		return others.some(other => deepEqual(same, other));
	}
	return {
		rows,
		add: row => add(row, rowKey(row, noNull)),
		has: row => has(row, rowKey(row, noNull)),
		addNew(row) {
			const key = rowKey(row, noNull);
			if (!has(row, key)) add(row, key);
		},
	};
}

/*
	UNION, EXCEPT and INTERSECT. With noNull a column that is NULL and one that is not there are
	the same.
*/
function setOperations(noNull) {
	function rowSetOf(rows) {
		const set = rowSet(noNull);
		rows.forEach(row => set.add(row));
		return set;
	}
	return {
		// All rows of the right side, then the left rows that match no row kept so far
		union(left, right) {
			const kept = rowSetOf(right);
			left.forEach(row => kept.addNew(row));
			return kept.rows;
		},

		// The left rows, duplicates included, that match no row of the right side
		except(left, right) {
			const other = rowSetOf(right);
			return left.filter(row => !other.has(row));
		},

		// The left rows, duplicates included, that match some row of the right side
		intersect(left, right) {
			const other = rowSetOf(right);
			return left.filter(row => other.has(row));
		},
	};
}

// The DISTINCT key of a row: its values under keys, an object as JSON, joined with a backtick
const distinctKeyOf = read => (row, keys) =>
	keys
		.map(function (k) {
			var val = read(row[k]);
			return typeof val === 'object' ? JSON.stringify(val) : val;
		})
		.join('`');

// A row without its columns that are NULL, as a column that is NULL and one that is not there
// are the same. A row that has none is given back as it is
function withoutNull(row) {
	if (row === null || typeof row !== 'object') return row;
	const names = Object.keys(row);
	if (!names.some(name => hasNoValue(row[name]))) return row;
	const copy = Object.create(Object.getPrototypeOf(row));
	names.forEach(name => hasNoValue(row[name]) || setOwn(copy, name, row[name]));
	return copy;
}

// The JavaScript operator of a comparison, where it is not written the same
const operatorJS = {'=': '===', '<>': '!='};

export default function install(alasql, internal) {
	internal.compare = {
		v4: {
			// A comparison of two values as code: =, <>, <, >, <= and >=, and the other operators
			// that JavaScript has too. a and b are the code of the values
			compareJS: (op, a, b) => a + (operatorJS[op] || op) + b,

			// value BETWEEN low AND high
			betweenJS: (value, low, high) => `((${low} <= ${value}) && (${value} <= ${high}))`,

			// value IN a list. set is the code of a Set of the values of the list
			inJS: (value, set) => `${set}.has(alasql.utils.getValueOf(${value}))`,

			// Whether two values can be equal: an = that is tested before WHERE, which tests it again
			maybeEqualJS: (a, b) => a + '==' + b,

			// The key that the rows of a join are looked up by: the values of its columns. Without the
			// test two rows with a NULL in the same one of several columns would share the text
			// 'undefined`1'
			joinKeyJS(values) {
				const key = values.join('+"`"+');
				if (values.length < 2) return key;
				return `(${values.map(value => value + '==null').join('||')})?undefined:${key}`;
			},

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

			distinctKey: distinctKeyOf(value => value),

			/*
				The key of a group: the rows of a grouping set with the same key are one group.
				The values of the GROUP BY items are joined as text with a backtick between them,
				so 1 and '1' share a group, and so do NULL and 'null'. One value alone is the key
				as it is, and the partition reads it as text. With several grouping sets the same
				values can be in two sets, (a=2) and (b=2), so the number of the set is in front.
				set is undefined for a query with one grouping set.
			*/
			groupKey(set, values) {
				let key = values.length > 0 ? values[0] : '';
				for (let i = 1; i < values.length; i++) key = key + '`' + values[i];
				return set === undefined ? key : set + '`' + key;
			},
			// The same key as code. values holds the code of each value
			groupKeyJS(set, values) {
				const key = values.length > 0 ? values.join('+"`"+') : "''";
				return set === undefined ? key : `'${set}\`'+` + key;
			},

			sameRow: deepEqual,
			rowKey,

			...setOperations(false),

			// With the feature flag nullValue, DISTINCT and the set operations read null, undefined,
			// NaN and a key that is not there as one NULL. It is not the text 'null'
			oneNull: {
				distinctKey: distinctKeyOf(value => (hasNoValue(value) ? NULL_KEY : value)),
				...setOperations(true),
			},
		},
	};
}
