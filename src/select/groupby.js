import {escapeq, setOwnJS} from '../utils/helpers.js';
import {Node} from '../expression/node.js';

/*
	A grouped query (#2647)

	Each group of a run is {keys, aggs, help, row}:

	  keys[i]  the value of GROUP BY item i, null in a grouping set that leaves the item out
	  aggs[j]  the value of aggregate j, over the rows of the group read so far
	  help[h]  what an aggregate keeps beside its value: the sum and the count of AVG, and
	           the values a DISTINCT has seen
	  row      the first row of the group, with one key per source

	The plan (query.group) gives every GROUP BY item and every aggregate its number when the
	query is compiled. rewriteForGroup() then writes each SELECT, HAVING and ORDER BY item so
	that it reads its parts from these numbers.

	4.x kept all of this in one object per group, under names: a grouped column under its bare
	name, a grouped expression under its text, an aggregate under its text. Every read was by
	name, and some results depend on that. The plan keeps those names (plan.names), and the
	rules in rules4x read through them where the result of 4.x is another one than the plan
	gives. #3267 removes the rules and the names.
*/
export default function install(alasql, internal) {
	var yy = alasql.yy;

	const keyJS = i => `g.keys[${i}]`;
	const aggJS = j => `g.aggs[${j}]`;
	const helpJS = h => `g.help[${h}]`;

	// The name that a text made by escapeq() is in generated code
	const unescapeq = text =>
		String(text).replace(/\\(u2028|u2029|[^])/g, (all, c) =>
			c === 'n'
				? '\n'
				: c === 'r'
					? '\r'
					: c.length > 1
						? String.fromCharCode('0x' + c.slice(1))
						: c
		);

	/*
		The plan
	*/

	// Are two GROUP BY items the same item? Two columns when they are the same column of the
	// same source, however they are written. Anything else when it is the same expression.
	function sameItem(a, b, scope) {
		if (!(a instanceof Node && b instanceof Node)) return a === b;
		a = a.bare();
		b = b.bare();
		if (a instanceof yy.Column && b instanceof yy.Column) {
			try {
				const x = internal.bind.read(internal.bind.column(a, scope), scope, 'row', a);
				const y = internal.bind.read(internal.bind.column(b, scope), scope, 'row', b);
				if (x.source !== undefined && y.source !== undefined) {
					return x.scope === y.scope && x.source === y.source && x.column === y.column;
				}
			} catch (err) {
				// a name the binding does not resolve is compared as it is written
			}
		}
		return a.equals(b);
	}

	function slotOf(plan, node) {
		return plan.slots.findIndex(slot => sameItem(slot, node, plan.scope));
	}

	const startsAtZero = {COUNT: true, SUM: true, TOTAL: true};

	/**
	 * The plan of a grouped query. It is made after the select list is read (compileSelectGroup0),
	 * which knows every aggregate of SELECT and HAVING, and before any item is compiled.
	 * @param {object} select The yy.Select
	 * @param {object} query Its query
	 * @returns {object} The plan:
	 *   sets    the grouping sets: for each, its items in the order they are written
	 *   items   the distinct items of all sets: {name, key, node, slot}. Two items of one slot
	 *     differ in the name 4.x gave them
	 *   slots   the node of each distinct GROUP BY item. keys[i] of a group is the value of slots[i]
	 *   aggs    the aggregates (query.selectGroup), and cells, where each keeps its values
	 *   names   what the group of 4.x had under each name: name -> {js, key}, in the order it was written
	 *   star    the source whose columns SELECT * copies, or undefined without a * in the select list
	 */
	function planGroup(select, query) {
		const made = [];
		const expanded = select.group ? internal.groupingSets(select.group, made) : [[]];
		const plan = {
			scope: query.columnScope,
			slots: [],
			items: [],
			aggs: query.selectGroup,
			star: query.groupStar,
		};

		// Every distinct GROUP BY item is a slot, numbered in order of first appearance
		const itemOf = found => {
			let slot = slotOf(plan, found.node);
			if (slot === -1) slot = plan.slots.push(found.node) - 1;
			let item = plan.items.find(it => it.name === found.name && it.slot === slot);
			if (!item) {
				item = {name: found.name, key: unescapeq(found.name), node: found.node, slot};
				item.expression = found.expression;
				plan.items.push(item);
			}
			return item;
		};
		plan.sets = expanded.map(set => set.map(itemOf));
		// The order GROUP BY is read in. The items are compiled in this order (compileGroup)
		plan.made = made.map(itemOf);
		// The order of 4.x: the items of the last grouping set first, then those of the set
		// before it that are not there yet, and so on. A set lists the items it leaves out so
		plan.items = plan.sets.reduce((items, set) => Array.from(new Set(set.concat(items))), []);

		// Where each aggregate keeps its value and what it needs beside it. Two aggregates of
		// one name share the place, as they did in 4.x
		const numbers = {agg: new Map(), help: new Map()};
		const numberOf = (kind, name) => {
			if (!numbers[kind].has(name)) numbers[kind].set(name, numbers[kind].size);
			return numbers[kind].get(name);
		};
		plan.cells = plan.aggs.map(col => {
			const name = unescapeq(col.nick);
			const cell = {name, agg: numberOf('agg', name)};
			if (col.aggregatorid === 'AVG') {
				cell.sum = numberOf('help', '_SUM_' + name);
				cell.count = numberOf('help', '_COUNT_' + name);
			}
			if (col.distinct) cell.values = numberOf('help', '$$_VALUES_' + name);
			return cell;
		});

		// The last step of a user-defined aggregate works on its value, and the one group of
		// a query without rows starts every aggregate. 4.x does both under another name for an
		// aggregate whose text escapeq() changes: there the two work on a value of their own
		// (cell.last), and the value of the aggregate stays as the rows left it
		plan.finish = [];
		plan.late = [];
		plan.aggs.forEach((col, j) => {
			const cell = plan.cells[j];
			cell.last =
				col.nick === cell.name
					? {name: cell.name, list: 'aggs', at: cell.agg}
					: {name: col.nick, list: 'help', at: numberOf('help', col.nick)};
			cell.last.js = `g.${cell.last.list}[${cell.last.at}]`;
			if (col.aggregatorid !== 'REDUCE') return;
			plan.finish.push({col, js: cell.last.js});
			if (col.nick !== cell.name) plan.late.push(cell.last);
		});

		rules4x.names(plan);

		plan.aggCount = numbers.agg.size;
		plan.helpCount = numbers.help.size;
		// Code in front of every function of the query that reads the group
		plan.prelude = plan.star === undefined ? '' : inRowJS;
		return plan;
	}

	/*
		The 4.x rules

		Each rule keeps a result that 4.x gives because it read the group by name. The issue in
		the comment of a rule says what the result should be. #3267 removes them all.
	*/

	// Does a row have a key, as for (key in row) sees it? Used where SELECT * copies a row
	const inRowJS =
		'function inRow(w,n){if(w==null)return false;' +
		'for(w=Object(w);w!==null;w=Object.getPrototypeOf(w)){' +
		'var d=Object.getOwnPropertyDescriptor(w,n);if(d)return !!d.enumerable}return false}';

	// The read of what the group of 4.x had under a name. Nothing had the name: undefined.
	// With SELECT * the group also had the columns of its first row, over a key of the same name
	// (#3151). beforeStar is for code that runs before the row was copied.
	function nameJS(plan, name, beforeStar) {
		if (plan.byName) return `g['${escapeq(name)}']`;
		const cell = plan.names.get(name);
		const js = cell ? cell.js : 'undefined';
		if (plan.star === undefined || beforeStar || (cell && !cell.key)) return js;
		const row = `g.row['${plan.star}']`;
		const quoted = `'${escapeq(name)}'`;
		return `(inRow(${row},${quoted})?${row}[${quoted}]:${js})`;
	}

	const rules4x = {
		/*
			The names of a group in 4.x, in the order they were written into the group object.
			A name that is written twice keeps its first position and its last value.

			A grouped column is named by its bare name, so a.id and b.id share the name id, and
			the name reads the one that was written last, or null when one of the two is left
			out of the grouping set (#2637). Such a name has no slot that always has its value,
			and gets a key of its own behind the slots (plan.extra).
		*/
		names(plan) {
			const {sets, items} = plan;
			// for each grouping set: name -> the item whose value the name has, or null
			const written = sets.map(set => {
				const names = new Map();
				set.forEach(item => names.set(item.key, item));
				items.forEach(item => set.includes(item) || names.set(item.key, null));
				return names;
			});
			const inSet = (s, slot) => sets[s].some(item => item.slot === slot);

			plan.extra = [];
			const keys = [];
			for (const name of written[0].keys()) {
				const values = written.map(names => names.get(name));
				const live = values.find(item => item);
				let js = 'null';
				if (live) {
					const itsSlot = values.every((item, s) =>
						item ? item.slot === live.slot : !inSet(s, live.slot)
					);
					js = keyJS(itsSlot ? live.slot : plan.slots.length + plan.extra.push(values) - 1);
				}
				keys.push([name, {js, key: true}]);
			}

			// The aggregates came after the keys: first each value with the sum and the count of
			// AVG, then the values of each DISTINCT and each AGGR
			const aggs = [];
			plan.aggs.forEach((col, j) => {
				const cell = plan.cells[j];
				if (col.aggregatorid === 'AGGR' || !listed[col.aggregatorid]) return;
				aggs.push([cell.name, {js: aggJS(cell.agg)}]);
				if (cell.sum === undefined) return;
				aggs.push(['_SUM_' + cell.name, {js: helpJS(cell.sum)}]);
				aggs.push(['_COUNT_' + cell.name, {js: helpJS(cell.count)}]);
			});
			plan.aggs.forEach((col, j) => {
				const cell = plan.cells[j];
				if (col.distinct) aggs.push(['$$_VALUES_' + cell.name, {js: helpJS(cell.values)}]);
				if (col.aggregatorid === 'AGGR') aggs.push([cell.name, {js: aggJS(cell.agg)}]);
			});

			plan.names = new Map(keys.concat(aggs));
			// the names of one grouping set, in its order
			plan.namesOf = s =>
				Array.from(new Map([...written[s].keys()].map(name => [name, 0]).concat(aggs)).keys());
		},

		/*
			A column inside an expression, in HAVING and in ORDER BY reads what the group has
			under its bare name:
			- a.id reads the key named id, also when that is the key of b.id (#2637)
			- a column that is not a GROUP BY item reads no row, so it is undefined (#3150)
			An alias of the select list in HAVING (having.js) reads the name of its item this way.
			@returns {string|undefined} The read, or undefined when the name is the key of the slot
		*/
		columnByName(col, slot, plan, at) {
			const name = !col.tableid && at.tableid === '' ? col.columnid : col.nick || col.columnid;
			const js = nameJS(plan, unescapeq(name), at.beforeStar);
			// A table that is not in FROM here can be one of the SELECT around this one (#3178)
			if (col.maybeOuter && col.tableid && col.columnid !== '_') return col.outerOrJS(js);
			return slot !== -1 && js === keyJS(slot) ? undefined : js;
		},

		/*
			Only a column is matched to its GROUP BY item. An expression that is a GROUP BY item
			is not read from its key, so its columns are read by name, each on its own:
			- HAVING a + 1 > 2 with GROUP BY a + 1 finds no rows (#3148)
			- ORDER BY LOWER(c) with GROUP BY LOWER(c) does not sort (#2817)
			The one place that matches an expression is a whole item of the select list (selectKey).
		*/
		expressionIsNoKey(part) {
			return !(part instanceof yy.Column);
		},

		/*
			An aggregate that is only in ORDER BY is not one of the aggregates of the query, so
			nothing works it out. It reads the name of its text, which is an aggregate of the
			select list with the same text, or nothing: ORDER BY COUNT(*) does not sort when the
			select list has no COUNT(*) (#3149). An aggregate with OVER is read the same way.
			@returns {string|undefined} The read, or undefined for an aggregate of the query
		*/
		aggregateByText(aggr, plan, at) {
			const ofQuery =
				aggr.aggrNick !== undefined &&
				plan.cells.some(cell => cell.name === unescapeq(aggr.aggrNick));
			if (ofQuery && !plan.byName) return;
			const name = aggr.aggrNick || aggr.nick || escapeq(aggr.toString());
			return nameJS(plan, unescapeq(name), at.beforeStar);
		},

		/*
			The GROUP BY item that a whole item of the select list is, as the name it reads.
			A column is matched by how it is written (t.a is not a), and else by its bare name
			alone, so u.a reads the key of t.a (#2637). An expression is matched by what it is.
			@returns {string|undefined} The name as it is in generated code, or undefined when
			  the item is no GROUP BY item
		*/
		selectKey(col, select, plan) {
			if (col instanceof yy.Column) {
				const written = (col.tableid || '') + '\t' + col.columnid;
				const same = (select.group || []).filter(
					gp => (gp.tableid || '') + '\t' + gp.columnid === written
				);
				if (same.length > 0) return same[same.length - 1].nick || col.nick;
				return plan.made.some(item => item.name === col.nick) ? col.nick : undefined;
			}
			if (!(col instanceof Node)) return;
			// the first expression of each name
			const first = plan.made.filter(
				(item, i, all) => item.expression && all.findIndex(it => it.name === item.name) === i
			);
			const item = first.find(it => it.node.equals(col));
			return item && item.name;
		},

		/*
			SELECT * in a grouped query copies the whole group object of 4.x into the row, with
			the names it has inside: the text of a grouped expression, the helpers of AVG and
			DISTINCT (#3151). With a source (t.*, or * over a source without a name) the group
			object also has the columns of the first row of that source.
			The names are in the order of the grouping set of the group, so with SELECT * a
			group knows its set (g.set, -1 for the one group of a query without rows).
		*/
		starJS(plan) {
			const put = (name, js) => setOwnJS('r', `'${escapeq(name)}'`, js);
			const row = `g.row['${plan.star}']`;
			const aggregates = name => !plan.names.get(name).key;

			const ofSet = s => {
				const names = plan.namesOf(s);
				return (
					names.map(name => put(name, nameJS(plan, name))).join('') +
					`for(var f in ${row}){${setOwnJS('r', 'f', row + '[f]')}}` +
					// an aggregate goes on from the value of a column of its name, see firstRowJS
					names
						.filter(aggregates)
						.map(name => put(name, nameJS(plan, name)))
						.join('') +
					plan.late.map(late => put(late.name, late.js)).join('')
				);
			};
			// A query without rows has one group with every aggregate and nothing else
			const empty = plan.cells.map(cell => put(cell.last.name, cell.last.js)).join('');

			return (
				'switch(g.set){' +
				plan.sets.map((set, s) => `case ${s}:${ofSet(s)}break;`).join('') +
				`case -1:${empty}break;}`
			);
		},

		// With SELECT * an aggregate starts from the column of its own name in the first row,
		// when the row has one, as the row was copied over the group object (#3151)
		firstRowJS(plan) {
			if (plan.star === undefined) return '';
			let s = `var $w=p['${plan.star}'];`;
			plan.names.forEach((cell, name) => {
				if (cell.key) return;
				const quoted = `'${escapeq(name)}'`;
				s += `if(inRow($w,${quoted}))${cell.js}=$w[${quoted}];`;
			});
			return s;
		},

		/*
			With SELECT * a row has an aggregate twice when the aggregate has an alias: under
			the alias and under its text. The text is taken out again, but only when its value
			is truthy (#3151). aliases is query.groupColumns: output name -> name in the group.
		*/
		hidesAliased(plan, aliases, outputs) {
			if (plan.star !== undefined) return true;
			// Without * a row has only the names of the select list
			return Object.keys(aliases).some(
				key => aliases[key] !== key && !aliases[aliases[key]] && outputs[aliases[key]]
			);
		},
		hideAliased(row, aliases) {
			for (const key in aliases) {
				// only remove columns where the alias is also not a column in the result
				// and no other alias in the result also points to the same nick
				if (aliases[key] !== key && row[aliases[key]] && !aliases[aliases[key]]) {
					// Check if any other key in the result also maps to this nick
					var nick = aliases[key];
					var otherAliasExists = false;
					for (const otherKey in aliases) {
						if (otherKey !== key && aliases[otherKey] === nick && row[otherKey]) {
							otherAliasExists = true;
							break;
						}
					}
					if (!otherAliasExists) {
						delete row[aliases[key]];
					}
				}
			}
		},
	};

	/*
		compileToJS (src/precompile/) does not group. For a grouped query it gives the source
		rows, sorted with the ORDER BY keys of the grouped query, and hands the source row to
		the key function as the group. So its keys are the ones 4.x read by name from the row
		object, which has the name of the source and nothing else. The code written in fn
		reads the group that way.
	*/
	function byName(plan, fn) {
		plan.byName = true;
		try {
			return fn();
		} finally {
			plan.byName = false;
		}
	}

	// The aggregates whose value 4.x wrote into the group object with the first row. AGGR came
	// after them, and any other kind had no value
	const listed = {
		SUM: true,
		TOTAL: true,
		FIRST: true,
		LAST: true,
		MIN: true,
		MAX: true,
		ARRAY: true,
		COUNT: true,
		AVG: true,
		REDUCE: true,
	};

	/*
		The items of a grouped query
	*/

	// A node that is read from the group: the same node, with other code
	function reading(node, js) {
		const read = Object.create(node);
		read.toJS = () => js;
		return read;
	}

	// As Column.toJS does for a column: the binding is made, so that a read of a SELECT around
	// this one marks the subquery correlated (#3164), and the binding check sees the reference
	function bound(col, js, at) {
		const scope = internal.bind.current();
		if (!scope) return;
		const b = internal.bind.beside(col, scope);
		const onBind = yy.Column.onBind;
		if (onBind) onBind(col, b.ref, js, undefined, 'g', at.tableid, undefined, scope, b.read);
	}

	// Where an item stands. tableid is what its toJS gets, as 4.x names a column by it
	const places = {
		select: {tableid: ''},
		order: {tableid: ''},
		having: {tableid: -1},
		// the expression of AGGR, for every row of a group, and for its first row
		aggregate: {tableid: -1},
		first: {tableid: -1, beforeStar: true},
	};

	/**
	 * An item of SELECT, HAVING or ORDER BY of a grouped query, with every part that reads the
	 * group written as that read:
	 *   a GROUP BY item      its key              g.keys[i]
	 *   an aggregate         its value            g.aggs[j]
	 *   any other column     the first row        g.row[source][column]
	 * @param {object} node The item
	 * @param {object} query The query, with its plan
	 * @param {string} place 'select', 'having', 'order', or 'aggregate' and 'first' for AGGR
	 * @returns {object} The item to call toJS('g', places[place].tableid) on
	 */
	function rewriteForGroup(node, query, place) {
		const plan = query.group;
		const at = places[place];
		if (!(node instanceof Node)) return node;

		return node.rewrite(function (part) {
			// A subquery reads its own rows. The first row of the group is its outer row
			if (part instanceof yy.Select) return part;

			if (part instanceof yy.AggrValue) {
				const js = rules4x.aggregateByText(part, plan, at) || aggregateJS(part, plan);
				return reading(part, js);
			}

			const slot = rules4x.expressionIsNoKey(part) ? -1 : slotOf(plan, part);
			if (part instanceof yy.Column) {
				const js =
					rules4x.columnByName(part, slot, plan, at) ||
					(slot !== -1 ? keyJS(slot) : internal.groupRowJS(part, query));
				bound(part, js, at);
				return reading(part, js);
			}
			if (slot !== -1) return reading(part, keyJS(slot));
		});
	}

	function aggregateJS(aggr, plan) {
		const name = unescapeq(aggr.aggrNick);
		return aggJS(plan.cells.find(cell => cell.name === name).agg);
	}

	/*
		The function that puts a row into its groups
	*/

	/**
	 * Helper to get GROUP_CONCAT parameters for compilation
	 * @param {Object} col - Column with aggregatorid and funcid
	 * @returns {string} - Comma-separated parameter string for aggregator call
	 */
	function getGroupConcatParams(col) {
		if (!col.funcid || col.funcid.toUpperCase() !== 'GROUP_CONCAT') {
			return '';
		}
		const separator = col.separator !== undefined ? JSON.stringify(col.separator) : 'undefined';
		// Extract direction from order expressions (MySQL GROUP_CONCAT orders by the value itself)
		const orderDir =
			col.order && col.order.length > 0 && col.order[0].direction
				? JSON.stringify(col.order[0].direction)
				: 'undefined';
		return `,${separator},${orderDir}`;
	}
	// The key of a value for a DISTINCT aggregate. For COUNT(DISTINCT *) it is the row of all
	// tables, and for COUNT(DISTINCT t.*) the row of t (#2758)
	function distinctKeyJS(col, colexp) {
		var e = col.expression;
		if (e.columnid !== '*') return colexp;
		return (
			'alasql.utils.distinctRowKey(p' + (e.tableid ? "['" + escapeq(e.tableid) + "']" : '') + ')'
		);
	}

	// The code that starts an aggregate with the first row of a group. c names the variables
	// for its values, which the group is then made of. What has to run after the group is made
	// is added to after. There the values are in the group, where made names them
	function firstJS(col, c, made, after, query, tableid, defcols) {
		var colexp = col.expression.toJS('p', tableid, defcols);
		let colExpIfFunIdExists = expression => {
			let colexpression = expression.args[0];
			return colexpression.toJS('p', tableid, defcols);
		};
		if (col instanceof yy.AggrValue) {
			if (col.distinct) {
				after.push(`${made.values}={};${made.values}[${distinctKeyJS(col, colexp)}]=true;`);
			}
			if (col.aggregatorid === 'SUM') {
				if ('funcid' in col.expression) {
					let colexp1 = colExpIfFunIdExists(col.expression);
					return `${c.agg}=(y = ${colexp}, (y instanceof Date) ? undefined : ((y || typeof y == 'number') ? y : undefined));`;
				}
				return `${c.agg}=(y = ${colexp}, (y instanceof Date) ? undefined : ((y || typeof y == 'number') ? y : undefined));`;
			} else if (col.aggregatorid === 'TOTAL') {
				if ('funcid' in col.expression) {
					let colexp1 = colExpIfFunIdExists(col.expression);
					return `${c.agg}=(${colexp1}) || typeof ${colexp1} == 'number' ?
				${colexp1} : ${colexp1} == 'string' && typeof Number(${colexp1}) == 'number' ? Number(${colexp1}) :
				typeof ${colexp1} == 'boolean' ?  Number(${colexp1}) : 0;`;
				}
				return `${c.agg}=(${colexp})|| typeof ${colexp} == 'number' ?
				${colexp} : ${colexp} == 'string' && typeof Number(${colexp}) == 'number' ? Number(${colexp}) :
				typeof ${colexp} === 'boolean' ?  Number(${colexp}) : 0;`;
			} else if (col.aggregatorid === 'FIRST' || col.aggregatorid === 'LAST') {
				return c.agg + '=' + colexp + ';'; //f.field.arguments[0].toJS();
			} else if (col.aggregatorid === 'MIN') {
				if ('funcid' in col.expression) {
					let colexp1 = colExpIfFunIdExists(col.expression);

					return `${c.agg}=(y = ${colexp}, y !== null && (typeof y == 'number' || typeof y == 'bigint' || (typeof y == 'object' && (typeof Number(y) == 'number' || y instanceof Date))) ? y : undefined);`;
				}
				return `${c.agg}=(y = ${colexp}, y !== null && (typeof y == 'number' || typeof y == 'bigint' || (typeof y == 'object' && (typeof Number(y) == 'number' || y instanceof Date))) ? y : undefined);`;
			} else if (col.aggregatorid === 'MAX') {
				if ('funcid' in col.expression) {
					let colexp1 = colExpIfFunIdExists(col.expression);
					return `${c.agg}=(y = ${colexp}, y !== null && (typeof y == 'number' || typeof y == 'bigint' || (typeof y == 'object' && (typeof Number(y) == 'number' || y instanceof Date))) ? y : undefined);`;
				}
				return `${c.agg}=(${colexp} !== null && (typeof ${colexp} == 'number' || typeof ${colexp} == 'bigint') ? ${colexp} : ${colexp} !== null && typeof ${colexp} == 'object' ?
				typeof Number(${colexp}) == 'number' ? ${colexp} : undefined : undefined);`;
			} else if (col.aggregatorid === 'ARRAY') {
				return `${c.agg}=[${colexp}];`;
			} else if (col.aggregatorid === 'COUNT') {
				if (col.expression.columnid === '*') {
					return `${c.agg}=1;`;
				} else {
					return `${c.agg}=(typeof ${colexp} == "undefined" || ${colexp} === null) ? 0 : 1;`;
				}
			} else if (col.aggregatorid === 'AVG') {
				query.removeKeys.push(`_SUM_${col.nick}`);
				query.removeKeys.push(`_COUNT_${col.nick}`);

				return `${c.agg}=(function() { var t = ${colexp}; return (t instanceof Date) ? undefined : t; })();${c.sum}=(function() { var t = ${colexp}; return (t instanceof Date) ? undefined : (t || 0); })();${c.count}=(typeof ${colexp} == "undefined" || ${colexp} === null) ? 0 : 1;`;
			} else if (col.aggregatorid === 'AGGR') {
				after.push(`${made.agg}=${rewriteForGroup(col.expression, query, 'first').toJS('g', -1)};`);
				return '';
			} else if (col.aggregatorid === 'REDUCE') {
				const extraParams = getGroupConcatParams(col);
				// Support multiple arguments for user-defined aggregates
				if (col.args && col.args.length > 1) {
					// Multiple arguments - pass all of them
					let argExpressions = col.args.map(arg => arg.toJS('p', tableid, defcols)).join(',');
					return `${c.agg}=alasql.aggr['${col.funcid}'](${argExpressions},undefined,1${extraParams});`;
				} else {
					// Single argument - backward compatibility
					return `${c.agg}=alasql.aggr['${col.funcid}'](${colexp},undefined,1${extraParams});`;
				}
			}
			return '';
		}

		return '';
	}

	// The code that takes one more row of a group into an aggregate
	function nextJS(col, c, query, tableid, defcols) {
		var colexp = col.expression.toJS('p', tableid, defcols);
		let colExpIfFunIdExists = expression => {
			let colexpression = expression.args[0];
			return colexpression.toJS('p', tableid, defcols);
		};
		if (col instanceof yy.AggrValue) {
			var pre = '',
				post = '';
			if (col.distinct) {
				var key = distinctKeyJS(col, colexp);
				if (key !== colexp) {
					// Build the row key once per row, as it walks every column of the row
					pre = `var dk=${key};if(typeof dk!="undefined" && (!${c.values}[dk])) {`;
					post = `${c.values}[dk]=true;}`;
				} else {
					pre = `if(typeof ${key}!="undefined" && (!${c.values}[${key}])) {`;
					post = `${c.values}[${key}]=true;}`;
				}
			}

			if (col.aggregatorid === 'SUM') {
				if ('funcid' in col.expression) {
					let colexp1 = colExpIfFunIdExists(col.expression);
					return (
						pre +
						`
					{
						const __g_colas = ${c.agg};
						const __typeof_colexp1 = typeof ${colexp1};
						const __colexp1 = ${colexp1};

						if (__g_colas == null && ${colexp1} == null) {
							${c.agg} = undefined;
						} else if (typeof __g_colas === 'bigint' || typeof __colexp1 === 'bigint') {
            					    	${c.agg} = BigInt(__g_colas) + BigInt(__colexp);
            						} else if ((typeof __g_colas !== 'object' && typeof __g_colas !== 'number' && __typeof_colexp1 !== 'object' && __typeof_colexp1 !== 'number') ||
							   (__g_colas == null || (typeof __g_colas !== 'number' && typeof __g_colas !== 'object')) && (${colexp1} == null || (__typeof_colexp1 !== 'number' && __typeof_colexp1 !== 'object'))) {
							${c.agg} = undefined;
						} else if ((typeof __g_colas !== 'object' && typeof __g_colas !== 'number' && __typeof_colexp1 == 'number') ||
								   (__g_colas == null && __typeof_colexp1 == 'number')) {
							${c.agg} = ${colexp};
						} else if (typeof __g_colas == 'number' && ${colexp1} == null) {
							${c.agg} = __g_colas;
						} else if (__g_colas instanceof Date || __colexp1 instanceof Date) {
							// Date objects cause string concatenation with +=, return undefined instead
							${c.agg} = undefined;
						} else {
							${c.agg} += ${colexp} || 0;
						}
					}
					` +
						post
					);
				}
				return (
					pre +
					`
				{
					const __g_colas = ${c.agg};
					const __typeof_colexp = typeof ${colexp};
					const __colexp = ${colexp};

					if (__g_colas == null && ${colexp} == null) {
						${c.agg} = undefined;
					} else if (typeof __g_colas === 'bigint' || typeof __colexp === 'bigint') {
            					    ${c.agg} = BigInt(__g_colas) + BigInt(__colexp);
            					} else if ((typeof __g_colas !== 'object' && typeof __g_colas !== 'number' && __typeof_colexp !== 'object' && __typeof_colexp !== 'number') ||
							   (__g_colas == null || (typeof __g_colas !== 'number' && typeof __g_colas !== 'object')) && (${colexp} == null || (__typeof_colexp !== 'number' && __typeof_colexp !== 'object'))) {
					${c.agg} = undefined;
				} else if (typeof __g_colas !== 'object' && typeof __g_colas !== 'number' && __typeof_colexp == 'number') {
					${c.agg} = ${colexp};
				} else if (typeof __g_colas == 'number' && ${colexp} == null) {
					${c.agg} = __g_colas;
				} else if (__g_colas == null && __typeof_colexp == 'number') {
					${c.agg} = ${colexp};
				} else if (__g_colas instanceof Date || __colexp instanceof Date) {
					// Date objects cause string concatenation with +=, return undefined instead
					${c.agg} = undefined;
				} else {
					${c.agg} += ${colexp} || 0;
				}
			}
			` +
					post
				);
			} else if (col.aggregatorid === 'TOTAL') {
				if ('funcid' in col.expression) {
					let colexp1 = colExpIfFunIdExists(col.expression);
					return (
						pre +
						`{
						const __g_colas = ${c.agg};
						const __colexp1 = ${colexp1};
						const __typeof_g_colas = typeof __g_colas;
						const __typeof_colexp1 = typeof __colexp1;

						if (__typeof_g_colas == 'string' && !isNaN(__g_colas) && typeof Number(__g_colas) == 'number' &&
							__typeof_colexp1 == 'string' && !isNaN(__colexp1) && typeof Number(__colexp1) == 'number') {
							${c.agg} = Number(__g_colas) + Number(__colexp1);
						} else if (__typeof_g_colas === 'bigint' || __typeof_colexp1 === 'bigint') {
       							    	${c.agg} = BigInt(__g_colas || 0) + BigInt(__colexp1 || 0);
       								} else if (__typeof_g_colas == 'string' && __typeof_colexp1 == 'string') {
							${c.agg} = 0;
						} else if (__typeof_g_colas == 'string' && __typeof_colexp1 == 'number') {
							${c.agg} = __colexp1;
						} else if (__typeof_colexp1 == 'string' && __typeof_g_colas == 'number') {
							${c.agg} = __g_colas;
						} else {
							${c.agg} += __colexp1 || 0;
						}
					}` +
						post
					);
				}
				return (
					pre +
					`{
					const __g_colas = ${c.agg};
					const __colexp = ${colexp};
					const __typeof_g_colas = typeof __g_colas;
					const __typeof_colexp = typeof __colexp;

					if (__typeof_g_colas === 'string' && !isNaN(__g_colas) && typeof Number(__g_colas) === 'number' &&
						__typeof_colexp === 'string' && !isNaN(__colexp) && typeof Number(__colexp) === 'number') {
						${c.agg} = Number(__g_colas) + Number(__colexp);
					} else if (__typeof_g_colas === 'bigint' || __typeof_colexp === 'bigint') {
       							    ${c.agg} = BigInt(__g_colas || 0) + BigInt(__colexp || 0);
       							} else if (__typeof_g_colas === 'string' && __typeof_colexp === 'string') {
						${c.agg} = 0;
					} else if (__typeof_g_colas === 'string' && __typeof_colexp === 'number') {
						${c.agg} = __colexp;
					} else if (__typeof_colexp === 'string' && __typeof_g_colas === 'number') {
						${c.agg} = __g_colas;
					} else {
						${c.agg} += __colexp || 0;
					}
				}

				` +
					post
				);
			} else if (col.aggregatorid === 'COUNT') {
				if (col.expression.columnid === '*') {
					return `${pre}
					${c.agg}++;
					${post}`;
				} else {
					return `${pre}
				if(typeof ${colexp}!="undefined" && ${colexp} !== null) ${c.agg}++;
				${post}`;
				}
			} else if (col.aggregatorid === 'ARRAY') {
				return pre + c.agg + '.push(' + colexp + ');' + post;
			} else if (col.aggregatorid === 'MIN') {
				// The first value of a group must be taken even when it is 0 or 0n, which are falsy (#2967)
				if ('funcid' in col.expression) {
					let colexp1 = colExpIfFunIdExists(col.expression);
					return (
						pre +
						`if ((${c.agg} == null && ${colexp1} !== null) ? (y = ${colexp}) || y === 0 || typeof y == 'bigint' : 
						(${c.agg} !== null && ${colexp1} == null) ? y = ${c.agg} : 
						((y = ${colexp}) < ${c.agg})) {
						if (typeof y == 'number' || typeof y == 'bigint') {
						  ${c.agg} = y;
						} else if (typeof y == 'object' && y instanceof Date) {
						  ${c.agg} = y;
						} else if (typeof y == 'object' && typeof Number(y) == 'number') {
						  ${c.agg} = Number(y);
						}
					} else if (${c.agg} !== null && typeof ${c.agg} == 'object' && y instanceof Date) {
						${c.agg} = ${c.agg};
					} else if (${c.agg} !== null && typeof ${c.agg} == 'object') {
						${c.agg} = Number(${c.agg});
					}` +
						post
					);
				}
				return (
					pre +
					`if((${c.agg} == null && ${colexp}!== null) ? (y = ${colexp}) || y === 0 || typeof y == 'bigint' : 
					(${c.agg}!== null && ${colexp} == null) ? y = ${c.agg} : 
					((y=${colexp}) < ${c.agg})) { 
					if(typeof y == 'number' || typeof y == 'bigint') {
						${c.agg} = y;
					} else if(typeof y == 'object' && y instanceof Date) {
						${c.agg} = y;
					} else if(typeof y == 'object' && typeof Number(y) == 'number') {
						${c.agg} = Number(y);
					}
				} else if(${c.agg}!== null && typeof ${c.agg} == 'object' && y instanceof Date) {
					${c.agg} = ${c.agg};
				} else if(${c.agg}!== null && typeof ${c.agg} == 'object') {
					${c.agg} = Number(${c.agg});
				}` +
					post
				);
			} else if (col.aggregatorid === 'MAX') {
				if ('funcid' in col.expression) {
					let colexp1 = colExpIfFunIdExists(col.expression);
					return (
						pre +
						`if ((${c.agg} == null && ${colexp1} !== null) ? (y = ${colexp}) || y === 0 || typeof y == 'bigint' : 
						(${c.agg} !== null && ${colexp1} == null) ? y = ${c.agg} : 
						((y = ${colexp}) > ${c.agg})) {
						if (typeof y == 'number' || typeof y == 'bigint') {
						  ${c.agg} = y;
						} else if (typeof y == 'object' && y instanceof Date) {
						  ${c.agg} = y;
						} else if (typeof y == 'object' && typeof Number(y) == 'number') {
						  ${c.agg} = Number(y);
						}
					} else if (${c.agg} !== null && typeof ${c.agg} == 'object' && y instanceof Date) {
						${c.agg} = ${c.agg};
					} else if (${c.agg} !== null && typeof ${c.agg} == 'object') {
						${c.agg} = Number(${c.agg});
					}` +
						post
					);
				}
				return (
					pre +
					`if ((${c.agg} == null && ${colexp} !== null) ? (y = ${colexp}) || y === 0 || typeof y == 'bigint' : 
					(${c.agg} !== null && ${colexp} == null) ? y = ${c.agg} : 
					((y = ${colexp}) > ${c.agg})) {
					if (typeof y == 'number' || typeof y == 'bigint') {
					  ${c.agg} = y;
					} else if (typeof y == 'object' && y instanceof Date) {
					  ${c.agg} = y;
					} else if (typeof y == 'object' && typeof Number(y) == 'number') {
					  ${c.agg} = Number(y);
					}
				} else if (${c.agg} !== null && typeof ${c.agg} == 'object' && y instanceof Date) {
					${c.agg} = ${c.agg};
				} else if (${c.agg} !== null && typeof ${c.agg} == 'object') {
					${c.agg} = Number(${c.agg});
				}` +
					post
				);
			} else if (col.aggregatorid === 'FIRST') {
				return '';
			} else if (col.aggregatorid === 'LAST') {
				return `${pre}${c.agg}=${colexp};${post}`;
			} else if (col.aggregatorid === 'AVG') {
				return `${pre}
				y= (${colexp});
				${c.count} += (typeof y == "undefined" || y === null) ? 0 : 1;
				if (y instanceof Date || (${c.sum} && ${c.sum} instanceof Date)) {
				// AVG on Date objects doesn't make semantic sense - return undefined
				${c.sum} = undefined;
				${c.agg} = undefined;
				} else if (typeof ${c.sum} === 'bigint' || typeof y === 'bigint') {
					${c.sum} = BigInt(${c.sum});
					${c.sum} += BigInt(y || 0);
    							${c.agg} = BigInt(${c.sum}) / BigInt(${c.count}); 
    						} else {
					${c.sum} += (y || 0);
    							${c.agg} = ${c.sum} / ${c.count}; 
    						}
				${post}`;
			} else if (col.aggregatorid === 'AGGR') {
				return `${pre}
				${c.agg}=${rewriteForGroup(col.expression, query, 'aggregate').toJS('g', -1)};
				${post}`;
			} else if (col.aggregatorid === 'REDUCE') {
				const extraParams = getGroupConcatParams(col);
				// Support multiple arguments for user-defined aggregates
				if (col.args && col.args.length > 1) {
					// Multiple arguments - pass all of them
					let argExpressions = col.args.map(arg => arg.toJS('p', tableid, defcols)).join(',');
					return `${pre}
					${c.agg} = alasql.aggr.${col.funcid}(${argExpressions},${c.agg},2${extraParams});
					${post}`;
				} else {
					// Single argument - backward compatibility
					return `${pre}
					${c.agg} = alasql.aggr.${col.funcid}(${colexp},${c.agg},2${extraParams});
					${post}`;
				}
			}
			return '';
		}

		return '';
	}

	/**
 Compile group of statements
 */
	yy.Select.prototype.compileGroup = function (query) {
		var plan = query.group;
		if (query.sources.length > 0) {
			var tableid = query.sources[0].alias;
		} else {
			// If SELECT contains group aggregators without source tables
			var tableid = '';
		}
		var defcols = query.columnScope;

		// The GROUP BY items, in the order they are written. 4.x reads an alias in HAVING and
		// hides a name of SELECT * by these names (having.js, rules4x.hideAliased)
		plan.made.forEach(function (item) {
			query.groupColumns[item.name] = item.name;
			item.js = item.node.toJS('p', query.sources[0].alias, query.columnScope);
		});

		/*
			The values of an aggregate have three names in the generated code:
			- in the group they are places of the lists $A (g.aggs) and $H (g.help)
			- while a group is made they are the variables $a0, $a1 and $h0, $h1. The lists are
			  written from them in one go, so a list of numbers starts as a list of numbers
			- while a row is added to a group they are the variables $v0, $v1 and $w0, $w1. An
			  aggregate takes its values from the lists once and puts them back once
			V8 and JavaScriptCore keep a list of numbers apart from a list of anything, and both
			were measured: a list that starts with undefined is about 40 percent slower per row
			on Node, and a step that reads and writes the list in several places makes the first
			runs of a query slower on Bun.
		*/
		var named = function (agg, help) {
			return plan.cells.map(function (cell) {
				var names = {agg: agg + cell.agg};
				if (cell.sum !== undefined) names.sum = help + cell.sum;
				if (cell.count !== undefined) names.count = help + cell.count;
				if (cell.values !== undefined) names.values = help + cell.values;
				return names;
			});
		};
		var inGroup = named('$A.', '$H.').map(function (names) {
			for (var kind in names) names[kind] = names[kind].replace(/\.(\d+)$/, '[$1]');
			return names;
		});
		var whenMade = named('$a', '$h');
		var whenAdded = named('$v', '$w');
		var numbered = function (name, n) {
			return Array.from({length: n}, (none, i) => name + i);
		};

		var later = [];
		var first = plan.aggs
			.map(function (col, j) {
				return firstJS(col, whenMade[j], inGroup[j], later, query, tableid, defcols);
			})
			.join('');
		var next = plan.aggs
			.map(function (col, j) {
				var kinds = Object.keys(inGroup[j]);
				var take = kinds.map(kind => whenAdded[j][kind] + '=' + inGroup[j][kind]);
				var putBack = kinds.map(kind => inGroup[j][kind] + '=' + whenAdded[j][kind] + ';');
				var step = nextJS(col, whenAdded[j], query, tableid, defcols);
				return '{var ' + take.join(',') + ';' + step + putBack.join('') + '}';
			})
			.join('');
		// AGGR reads the row of the group while the group is made, so the row is set after it
		var rowLater = plan.aggs.some(function (col) {
			return col.aggregatorid === 'AGGR';
		});
		var after =
			later.join('') + (rowLater ? 'g.row=Object.assign({},p);' : '') + rules4x.firstRowJS(plan);
		var lists = 'var $A=g.aggs' + (plan.helpCount ? ',$H=g.help;' : ';');

		// A group is made by a function of its own, one for each grouping set. That keeps the
		// function that runs for every row small: V8 puts a function into the loop that calls
		// it only when it is small, and the one of 4.x was a few bytes under that limit for
		// one SUM
		plan.newGroup = [];
		var s = '';
		plan.sets.forEach(function (set, setIdx) {
			var rg = set.map(function (item) {
				return item.js;
			});
			if (rg.length === 0) {
				rg = ["''"];
			}

			// With several grouping sets (CUBE, ROLLUP, GROUPING SETS) the same values can
			// appear in different sets, e.g. (a=2) and (b=2), so the key must include the set
			var groupKey = rg.join('+"`"+');
			if (plan.sets.length > 1) {
				groupKey = `'${setIdx}\`'+` + groupKey;
			}

			// The keys of the group: a slot outside this set is null, and so is a 4.x name
			// that has no value in this set (rules4x.names)
			var keys = plan.slots.map(function (slot, i) {
				return set.some(item => item.slot === i) ? '$k' + i : 'null';
			});
			plan.extra.forEach(function (values) {
				keys.push(values[setIdx] ? '$k' + values[setIdx].slot : 'null');
			});

			var aggs = numbered('$a', plan.aggCount);
			var help = numbered('$h', plan.helpCount);
			var make = 'var y;' + plan.prelude;
			make += 'var $x=' + groupKey + ';';
			make += set.map(item => 'var $k' + item.slot + '=' + item.js + ';').join('');
			make += aggs.concat(help).length ? 'var ' + aggs.concat(help).join(',') + ';' : '';
			make += first;
			make += 'var g=this.xgroups[$x]={';
			make += 'keys:[' + keys.join(',') + '],';
			make += 'aggs:[' + aggs.join(',') + '],';
			make += 'help:[' + help.join(',') + '],';
			make += 'row:' + (rowLater ? '{}' : 'Object.assign({},p)');
			make += plan.star === undefined ? '' : ',set:' + setIdx;
			make += '};';
			make += 'this.groups.push(g);';
			make += after ? lists + after : '';
			plan.newGroup.push(new Function('p,params,alasql', make));

			s += 'var g=this.xgroups[' + groupKey + '];';
			s += 'if(!g){';
			s += 'this.group.newGroup[' + setIdx + '].call(this,p,params,alasql);';
			s += '}else{';
			s += next ? lists + next : '';
			s += '}';
		});

		// The last step of each user-defined aggregate, when all rows are read
		var finish = '';
		plan.finish.forEach(function (last) {
			var col = last.col;
			// For multi-column aggregates, pass undefined for each column parameter
			var undefinedArgs =
				col.args && col.args.length > 1
					? Array(col.args.length).fill('undefined').join(',') + ','
					: 'undefined,';
			finish += `${last.js}=alasql.aggr[${JSON.stringify(col.funcid)}](${undefinedArgs}${last.js},3);`;
		});
		// 4.x runs the steps once for every grouping set (#3268)
		finish = finish.repeat(plan.sets.length);
		plan.finishfn = finish ? new Function('g,params,alasql', 'var y;' + finish) : undefined;

		return new Function('p,params,alasql', 'var y;' + plan.prelude + s);
	};

	// The one group of a query that has aggregates and no GROUP BY, when it has no rows
	function emptyGroup(plan) {
		var g = {keys: [], aggs: [], help: [], row: {}};
		if (plan.star !== undefined) g.set = -1;
		plan.aggs.forEach(function (col, j) {
			var last = plan.cells[j].last;
			g[last.list][last.at] = startsAtZero[col.aggregatorid] ? 0 : undefined;
		});
		return g;
	}

	internal.group = {
		plan: planGroup,
		rewrite: rewriteForGroup,
		empty: emptyGroup,
		// for the places that still read by a 4.x name: columns.js and orderby.js
		rules4x,
		byName,
		unescapeq,
		nameJS(plan, text) {
			return nameJS(plan, unescapeq(text));
		},
	};
}
