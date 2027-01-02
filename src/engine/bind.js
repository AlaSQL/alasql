/*
	bind: what the names in a statement refer to, worked out in one place (#2723).

	This is the first part: table references (#2705). A table in a statement is written as
	table or as db.table, and every statement used to find the database of it with its own
	`this.table.databaseid || databaseid`. A statement that forgot the first half worked on the
	current database (#2185, #2201, #2704). Now a statement asks bind.table().

	The second part is columns. bind.scope() makes one scope per SELECT: its sources in the
	order of FROM and JOIN, each with its columns when they are known, and a link to the scope
	of the SELECT around it. bind.column() says which source and which column a Column refers
	to in a scope, bind.read() applies the 4.x rule of the place, and bind.write() writes the
	code of the read. The read of a name that is decided per row is written only by
	bind.anyJS(), which today's lookup in Column.lookupJS and the select list use too (#2680).
	The scope is also what the rest of the compiler asks about the columns of the sources
	(owner, has, aliases). It replaced a dictionary of default columns that every SELECT built,
	and it is passed to every toJS as the third argument, still named defcols there.

	The third part is ORDER BY (#2693). bind.outputs() lists the output columns of a SELECT, and
	bind.order() says what one ORDER BY item refers to: an output column, a position in a *, or
	an expression. Plain, grouped and set-operation queries ask the same function, and one
	helper (src/select/orderby.js) writes the sort keys from its answer.

	The rules of bind.column() are the rules of 4.x where 4.x made a choice:
	  - a name found in the column definitions of exactly one source is that source's column
	  - found in two, it is ambiguous (4.x throws)
	  - found in none, and the SELECT has sources without column definitions (a subquery, a
	    parameter, a function, a table made without columns): the source is decided per row,
	    the first of those sources whose row has the key (#2680)
	  - else it is looked up in the SELECT around it

	4.x does not read what these rules say in every place. Where it reads something else and
	queries rely on it, a 4.x rule says what (bind.read). Each rule names the issue that removes
	it in 5.0.
*/

export default function install(alasql, internal) {
	/**
	 * The database a table reference points at
	 * @param {object} ref The reference as parsed: a yy.Table, or anything with tableid and an optional databaseid (db.table)
	 * @param {string} databaseid The database the statement runs in, used for a reference without one
	 * @returns {{databaseid: string, tableid: string, db: object}} db is undefined when there is no such database.
	 *   Whether the table has to exist is the statement's rule (IF EXISTS, its own error text), so it is not looked up here.
	 *   The names are returned, not kept on the node: a parsed statement is cached and can run in another database.
	 */
	function table(ref, databaseid) {
		const id = ref.databaseid || databaseid;
		return {databaseid: id, tableid: ref.tableid, db: alasql.databases[id]};
	}

	// The scopes of the SELECTs that are being compiled now, the innermost last. A subquery is
	// compiled inside the compile of the SELECT around it, so the scope before it is its outer one.
	const compiling = [];

	/**
	 * The scope of a SELECT: what its FROM and JOIN make visible
	 * @param {object} select The yy.Select
	 * @param {string} databaseid The database the statement runs in
	 * @param {object} [outer] The scope of the SELECT around it
	 * @returns {{sources: {alias: string, name: string, columns: {columnid: string}[]|null}[], outer: object|undefined}}
	 *   name is what the query calls the source, and alias is the key of its row. They are the
	 *   same, but for tables of one name from more than one database, each without an alias: their
	 *   rows are keyed database.table (#2604). columns is null when the source does not say which
	 *   columns it has. Never throws: a missing table or database is the error of the compile step
	 *   that reads it.
	 */
	function scope(select, databaseid, outer) {
		const sources = [];
		// the database of each source that is a table without an alias, in the order of sources
		const dbs = [];
		const add = (alias, ref, aliased) => {
			let columns = null;
			let db;
			if (ref && ref.tableid) {
				const t = table(ref, databaseid);
				const def = t.db && t.db.tables && t.db.tables[ref.tableid];
				// the table's own list, not a copy: a scope is made for every compile
				if (def && def.columns && def.columns.length) columns = def.columns;
				if (!aliased) db = t.databaseid;
			}
			sources.push({alias, name: alias, columns});
			dbs.push(db);
		};
		if (select.from) {
			for (const fr of select.from) {
				add(fr.as || fr.tableid, fr instanceof alasql.yy.Table && fr, !!fr.as);
			}
		}
		if (select.joins) {
			for (const jn of select.joins) {
				// A JSON literal carries its alias on the literal itself.
				const alias = jn.as || (jn.json && jn.json.as);
				add(alias || (jn.table && jn.table.tableid), jn.table, !!alias);
			}
		}
		sources.forEach((s, i) => {
			const other = (o, j) => dbs[j] !== undefined && dbs[j] !== dbs[i] && o.name === s.name;
			if (dbs[i] !== undefined && sources.some(other)) s.alias = dbs[i] + '.' + s.name;
		});
		// place is set while the arguments of a built-in function are compiled (bind.place)
		// names and unknown are made at the first bare name (index)
		return {
			sources,
			outer,
			place: undefined,
			aliases: undefined,
			names: undefined,
			unknown: undefined,
			// set while the subqueries in the expressions of this SELECT are compiled
			inExpression: false,
		};
	}

	/**
	 * The source of this SELECT whose column definitions have a name
	 * @param {object} sc The scope of the SELECT
	 * @param {string} columnid The name
	 * @returns {string|undefined} The alias of the source, '-' when more than one source defines
	 *   the name, undefined when none does. Sources without column definitions are not asked.
	 */
	function owner(sc, columnid) {
		const who = (sc.names || index(sc)).get(columnid);
		return who === undefined ? undefined : typeof who === 'string' ? who : '-';
	}

	// The names that the column definitions of this SELECT's sources have, each with the source
	// that defines it, or with the list of sources when more than one does. It is made once per
	// SELECT, at the first bare name, so that a name costs one lookup and not a walk over every
	// column of every source. sc.unknown is the list of the sources without column definitions.
	function index(sc) {
		const names = new Map();
		const unknown = [];
		const sources = sc.sources;
		for (let i = 0; i < sources.length; i++) {
			const columns = sources[i].columns;
			const alias = sources[i].alias;
			if (columns === null) {
				unknown.push(alias);
				continue;
			}
			for (let j = 0; j < columns.length; j++) {
				const columnid = columns[j].columnid;
				const who = names.get(columnid);
				if (who === undefined) names.set(columnid, alias);
				else if (typeof who === 'string') names.set(columnid, [who, alias]);
				else who.push(alias);
			}
		}
		sc.unknown = unknown;
		sc.names = names;
		return names;
	}

	/**
	 * Whether a source of this SELECT defines a name
	 * @returns {boolean|undefined} undefined when the source has no column definitions, or is no source here
	 */
	function has(sc, alias, columnid) {
		const sources = sc.sources;
		for (let i = 0; i < sources.length; i++) {
			if (String(sources[i].alias) === String(alias)) {
				return sources[i].columns === null ? undefined : defines(sources[i].columns, columnid);
			}
		}
	}

	// The names of the sources of this SELECT, each once, in the order of FROM and JOIN
	function aliases(sc) {
		if (!sc.aliases) {
			const list = [];
			for (let i = 0; i < sc.sources.length; i++) {
				const alias = String(sc.sources[i].alias);
				if (list.indexOf(alias) === -1) list.push(alias);
			}
			sc.aliases = list;
		}
		return sc.aliases;
	}

	function defines(columns, columnid) {
		for (let i = 0; i < columns.length; i++) if (columns[i].columnid === columnid) return true;
		return false;
	}

	/**
	 * The sources that a name written as name.column means
	 * @param {string} name The name before the dot
	 * @param {string} columnid The name after it
	 * @param {object} inner The scope of the SELECT the reference is in
	 * @returns {{scope: number, sources: string[], any?: true}|undefined} The aliases of the
	 *   sources the innermost SELECT with a source of that name calls name, with the depth of that
	 *   SELECT, or undefined when no SELECT has one. Tables of one name from different databases
	 *   (#2604) are narrowed to those that can have the column, as in SQLite, and more than one of
	 *   them is an ambiguous name. When none of them can, the SELECTs around are asked, and else
	 *   any is set: the rows of all of them are asked for the key, the first that has it is read
	 *   (anyJS), and the value is undefined when none has, as for one table without the column.
	 */
	function named(name, columnid, inner) {
		let first;
		let depth = 0;
		for (let sc = inner; sc; sc = sc.outer, depth++) {
			const list = sc.sources.filter(s => s.name === name);
			if (!list.length) continue;
			// Sources of one name with one key, like a table twice without an alias, share one row
			// as in 4.x: only tables of one name from different databases have keys of their own
			if (list.every(s => s.alias === list[0].alias))
				return {scope: depth, sources: [list[0].alias]};
			// `_` is the row of the source, which every source has
			const can =
				columnid === '_'
					? list
					: list.filter(s => s.columns === null || defines(s.columns, columnid));
			if (can.length) return {scope: depth, sources: can.map(s => s.alias)};
			if (!first) first = {scope: depth, sources: list.map(s => s.alias), any: true};
		}
		return first;
	}

	/**
	 * What a column reference refers to in a scope
	 * @param {object} col The yy.Column (columnid, and tableid when it is written as source.column)
	 * @param {object} inner The scope of the SELECT the reference is in
	 * @returns {object} One of
	 *   {scope, source, column}        the column of one source; scope is 0 for the SELECT itself, 1 for the one around it, ...
	 *   {scope, any: [source], column} decided per row: the first of these sources whose row has the key
	 *   {scope, ambiguous: [source], column} found in the column definitions of more than one source
	 *   {scope, ambiguous: [source], column, qualified: source}  written as source.column, and more than one source of that name can have it (#2604)
	 *   {scope, any: [source], column, qualified: source}  written as source.column, and no source of that name can have it: the row of each is asked (#2604)
	 *   {unresolved: true, column}     no source that can have the column
	 *   {unresolved: true, column, qualified: source}  written as source.column, and no source of that name
	 */
	function column(col, inner) {
		const columnid = col.columnid;
		if (col.tableid) {
			const ref = named(col.tableid, columnid, inner);
			// qualified is the source of a name written as source.column: no rule gives it another one
			if (!ref) return {unresolved: true, column: columnid, qualified: col.tableid};
			if (ref.any)
				return {scope: ref.scope, any: ref.sources, column: columnid, qualified: col.tableid};
			return ref.sources.length === 1
				? {scope: ref.scope, source: ref.sources[0], column: columnid}
				: {scope: ref.scope, ambiguous: ref.sources, column: columnid, qualified: col.tableid};
		}
		let depth = 0;
		for (let sc = inner; sc; sc = sc.outer, depth++) {
			const who = (sc.names || index(sc)).get(columnid);
			if (who !== undefined) {
				return typeof who === 'string'
					? {scope: depth, source: who, column: columnid}
					: {scope: depth, ambiguous: who, column: columnid};
			}
			// A source can be without a name (a FROM that is no table and has no alias), so the
			// length of the list says whether there is one
			const unknown = sc.unknown;
			if (unknown.length > 1) return {scope: depth, any: unknown, column: columnid};
			if (unknown.length) return {scope: depth, source: unknown[0], column: columnid};
		}
		return {unresolved: true, column: columnid};
	}

	// The SQL datetime values that are no reserved words: a column of the name wins (#2819)
	const datetimeValues = ['CURRENT_TIME', 'LOCALTIME', 'LOCALTIMESTAMP'];

	function namesDatetime(node) {
		return (
			node instanceof alasql.yy.Column &&
			!node.tableid &&
			datetimeValues.includes(String(node.columnid).toUpperCase())
		);
	}

	/**
	 * Whether a bare name is CURRENT_TIME, LOCALTIME or LOCALTIMESTAMP and not a column (#2819).
	 * A source without column definitions can have the column, so there the name stays a column.
	 * Of a SELECT around, such a source only counts for a subquery in an expression: a subquery
	 * in FROM and the parts of a UNION do not read its rows.
	 * @param {object} col The yy.Column
	 * @param {object} [inner] The scope of the SELECT it is in, or undefined where there are no rows
	 */
	function isDatetime(col, inner) {
		if (!namesDatetime(col)) return false;
		for (let sc = inner; sc; sc = sc.outer) {
			if ((sc.names || index(sc)).has(col.columnid)) return false;
			if (sc.unknown.length && (sc === inner || sc.inExpression)) return false;
		}
		return true;
	}

	/** The JavaScript of a name that isDatetime() says is a value */
	function datetimeJS(col) {
		return new alasql.yy.FuncValue({funcid: col.columnid.toUpperCase()}).toJS();
	}

	/**
	 * An expression over the row of one table, with the datetime values in it as calls (#2819)
	 * @param {object} node The expression of a SET, WHERE, DEFAULT or ON UPDATE
	 * @param {{columnid: string}[]} [columns] The columns of the table
	 */
	function withDatetimes(node, columns) {
		if (!(columns && columns.length)) return node;
		return node.rewrite(part => {
			if (part instanceof alasql.yy.Select) return part;
			if (namesDatetime(part) && !defines(columns, part.columnid)) {
				return new alasql.yy.FuncValue({funcid: part.columnid.toUpperCase()});
			}
		});
	}

	// The 4.x rules. Each takes the binding and the scope of the SELECT the reference is in, and
	// returns the binding that 4.x reads there, or undefined when the rule does not apply.
	const rules4x = {
		// A bare name that only a SELECT around this one has, in a correlated subquery: 4.x does
		// not look outward for a bare name. It reads the only source of the inner SELECT, where
		// the value is undefined, or nothing when the inner SELECT has several sources. Written
		// as source.column the outer column is read. Removed by #2644.
		notOuter(ref, sc, col) {
			if (ref.scope > 0 && !col.tableid) {
				return sc.sources.length === 1
					? {scope: 0, source: sc.sources[0].alias, column: ref.column}
					: {unresolved: true, column: ref.column};
			}
		},
		// A bare name that no source can have, in a SELECT with one source: 4.x reads that
		// source anyway, and the value is undefined in every row. It keeps `WHERE nosuch IS NULL`
		// and the like running. Removed by #3109, which makes the name an error. An alias of the
		// select list inside an aggregate in HAVING is read the same way today (`HAVING SUM(n) > 0`
		// with `COUNT(*) AS n`), and that reading is removed by #2878.
		// A name written as source.column with a source the SELECT does not have is not such a
		// name: 4.x fails on it when the query runs, and the rule leaves it alone (#3119).
		onlyTable(ref, sc) {
			if (ref.unresolved && !ref.qualified && sc.sources.length === 1) {
				return {scope: 0, source: sc.sources[0].alias, column: ref.column};
			}
		},
		// A bare name that two tables define, as the argument of a built-in function or in the
		// select list of a grouped query: 4.x reads the first source of FROM, whether that source
		// defines the name or not (#2917, #2930, #3111). Removed by #2928, which makes the name
		// an error as it is in a plain expression. A name written as source.column is no bare name:
		// when more than one source of that name can have it, it is an error in every place (#2604).
		firstTable(ref, sc) {
			if (ref.ambiguous && ref.scope === 0 && !ref.qualified) {
				return {scope: 0, source: sc.sources[0].alias, column: ref.column};
			}
		},
		// A bare name that two tables define, alone in the select list of a query without
		// grouping: 4.x reads the first source that has it. A source without column definitions
		// before that one is asked per row (#2873). Removed by #2928.
		firstWithColumn(ref, sc) {
			if (!(ref.ambiguous && ref.scope === 0 && !ref.qualified)) return;
			const any = [];
			for (let i = 0; i < sc.sources.length; i++) {
				const columns = sc.sources[i].columns;
				if (columns === null) any.push(sc.sources[i].alias);
				else if (defines(columns, ref.column)) {
					any.push(sc.sources[i].alias);
					break;
				}
			}
			return any.length === 1
				? {scope: 0, source: any[0], column: ref.column}
				: {scope: 0, any, column: ref.column};
		},
	};

	// The rules of each place a column reference can stand in. In 'row', a plain expression, an
	// ambiguous name is an error in 4.x too, so there is no rule for it.
	const places = {
		row: ['notOuter', 'onlyTable'],
		function: ['notOuter', 'onlyTable', 'firstTable'],
		group: ['notOuter', 'onlyTable', 'firstTable'],
		select: ['notOuter', 'onlyTable', 'firstWithColumn'],
	};

	/**
	 * What 4.x reads for a binding: the binding itself, or what a 4.x rule makes of it
	 * @param {object} ref The binding from column()
	 * @param {object} sc The scope of the SELECT the reference is in
	 * @param {string} [place] 'row' (the default), 'function', 'group' or 'select'
	 * @param {object} col The yy.Column, for a rule that looks at how the name is written
	 * @returns {object} A binding as from column(), with rule and place when a rule was applied
	 */
	function read(ref, sc, place, col) {
		// A name that this SELECT resolves to one source, or to sources asked per row, is read
		// as the binding says. Every rule is about a name that is unresolved, ambiguous or outer.
		if (ref.scope === 0 && ref.ambiguous === undefined) return ref;
		place = place || 'row';
		const names = places[place];
		let res = ref;
		for (let i = 0; i < names.length; i++) {
			const ruled = rules4x[names[i]](ref, sc, col);
			if (ruled) {
				ruled.rule = names[i];
				ruled.place = place;
				res = ruled;
				break;
			}
		}
		// A read of a SELECT around this one makes this SELECT and the ones between correlated:
		// their rows depend on the outer row (#3164)
		for (let s = sc, i = 0; i < res.scope; s = s.outer, i++) s.correlated = true;
		return res;
	}

	/**
	 * The JavaScript that reads a column, written from what read() says
	 * @param {object} ref What 4.x reads: a binding, from read()
	 * @param {object} sc The scope of the SELECT the reference is in
	 * @param {string} context The JavaScript of the row object, which has one key per source
	 * @param {object} col The yy.Column, to see whether it is written as source.column
	 * @returns {string|undefined} undefined for what is not written from the binding yet: a
	 *   column of an outer SELECT, a name that is unresolved or ambiguous after the rules, and
	 *   `_`, which is the row of a source and no column. The caller keeps today's lookup for these.
	 */
	function write(ref, sc, context, col) {
		const columnid = ref.column;
		if (ref.scope !== 0 || ref.ambiguous || columnid === '_') return;
		// The select list of a query without grouping: the sources without column definitions
		// before the first table that has the name are asked per row, and then that table is
		// read (#2873)
		if (ref.rule === 'firstWithColumn')
			return anyJS(sc, ref.any || [ref.source], context, columnid);
		if (ref.any) return anyJS(sc, ref.any, context, columnid, !!ref.qualified);
		const source = ref.source;
		// A bare name that only a source without column definitions can have. Beside other
		// sources its row is asked for the key, as 4.x does (#832).
		if (
			!(ref.rule || col.tableid || sc.sources.length === 1) &&
			has(sc, source, columnid) === undefined
		) {
			return anyJS(sc, [source], context, columnid);
		}
		return `${context}['${source}']['${columnid}']`;
	}

	/**
	 * The JavaScript that reads a bare name from the first of some sources that has it, even
	 * when the value there is null (#2680, #2873)
	 * @param {object} sc The scope of the SELECT
	 * @param {string[]} aliases The sources to ask, in order
	 * @param {string} context The JavaScript of the row object, which has one key per source
	 * @param {string} columnid The name
	 * @param {boolean} [ask] Ask the row of every source, also of one whose definitions lack the
	 *   name: for source.column where no source of that name defines it, as a row can have keys
	 *   beyond the definitions of its table (#2604)
	 * @returns {string} For each source in order: one whose column definitions have the name is
	 *   read, with `?.` as its row can be missing in an outer join, and ends the list; one whose
	 *   definitions lack it is skipped; one without definitions is asked per row whether its row
	 *   has the key. The code is 'undefined' when no source can have it.
	 */
	function anyJS(sc, aliases, context, columnid, ask) {
		let js = 'undefined';
		for (let i = aliases.length - 1; i >= 0; i--) {
			const row = `${context}['${aliases[i]}']`;
			const defined = ask ? undefined : has(sc, aliases[i], columnid);
			if (defined === undefined) {
				js = `('${columnid}' in Object(${row}) ? ${row}['${columnid}'] : ${js})`;
			} else if (defined) {
				js = `${row}?.['${columnid}']`;
			}
		}
		return js;
	}

	function isStar(node) {
		return node instanceof alasql.yy.Column && node.columnid === '*';
	}

	/**
	 * The sources whose columns a * of the select list copies, in the order it copies them
	 * @param {object} col The yy.Column of the *, with tableid when it is written as source.*
	 * @param {object} query The compiled query, after FROM and JOIN are compiled
	 * @returns {string[]} The aliases
	 */
	function starSources(col, query) {
		if (col.tableid) {
			// Every source the query calls by that name: tables of one name from different
			// databases are more than one (#2604)
			const named = query.columnScope.sources
				.filter(s => s.name === col.tableid)
				.map(s => s.alias)
				.filter((alias, i, list) => list.indexOf(alias) === i);
			return named.length ? named : [col.tableid];
		}
		const aliases = Object.keys(query.aliases);
		// APPLY sources are not registered in query.aliases, but their columns belong to *.
		// Each goes right after the source before it, so a later JOIN still wins a shared name.
		query.sources.forEach(function (source, i) {
			if (source.applyselect && source.alias && aliases.indexOf(source.alias) === -1) {
				let at = 0;
				for (let j = i - 1; j >= 0; j--) {
					const k = aliases.indexOf(query.sources[j].alias);
					if (k !== -1) {
						at = k + 1;
						break;
					}
				}
				aliases.splice(at, 0, source.alias);
			}
		});
		return aliases;
	}

	/**
	 * The output columns of a SELECT, in the order of its select list
	 * @param {object} select The yy.Select. For a set operation it is the head of the chain, and
	 *   the list is that of the first SELECT, also when the head reads a part in parentheses
	 * @param {object} query The compiled query of select, after its select list is compiled
	 * @returns {object[]} One entry per item of the select list:
	 *   {name, node}  a column under its output name. name is undefined when the item is in a
	 *     part in parentheses that does not say which columns its rows have
	 *   {star: true, tableid, names, complete}  a *. names are the columns that its sources
	 *     declare, and complete says that every one of its sources declares its columns
	 *   The list has three fields beside the entries: names, a dictionary of every name above;
	 *   keys, the keys of an output row in their order when they are known now, else null; and
	 *   group, the GROUP BY list of a grouped SELECT, else an empty list.
	 */
	function outputs(select, query) {
		const yy = alasql.yy;
		let first = select;
		while (first.parenthesised) first = first.from[0];
		const inner = first !== select;
		const grouped = !inner && !!(select.group || query.selectGroup.length > 0);
		// The rows of a part in parentheses have the columns that its own SELECT lists
		const part = inner && query.sources[0] && query.sources[0].columns;
		const aligned =
			part && part.length === first.columns.length && !first.columns.some(isStar) ? part : null;
		// the columns of each source, as the * of the select list reads them
		const columnsOf = {};
		query.sources.forEach(source => (columnsOf[source.alias] = source.columns));
		const joinstar = alasql.options.joinstar;
		const names = {};
		const keys = [];
		const add = name => {
			names[name] = true;
			if (keys.indexOf(name) === -1) keys.push(name);
		};
		let known = !inner && !grouped && !query.intoObject;
		const list = first.columns.map((node, i) => {
			if (isStar(node)) {
				const entry = {star: true, tableid: node.tableid, names: [], complete: false};
				if (inner || grouped || node.func) {
					known = false;
					return entry;
				}
				entry.complete = true;
				starSources(node, query).forEach(alias => {
					const columns = columnsOf[alias];
					if (!(columns && columns.length > 0)) entry.complete = false;
					else columns.forEach(c => entry.names.push(c.columnid));
				});
				entry.names.forEach(add);
				// * without a source name puts the columns under other keys with these options
				if (!entry.complete || (!node.tableid && (joinstar == 'json' || joinstar == 'underscore')))
					known = false;
				return entry;
			}
			let name;
			if (inner) name = aligned ? aligned[i].columnid : undefined;
			else if (grouped) name = node.as || (node instanceof yy.Column ? node.columnid : node.nick);
			else name = node.as || node.columnid || node.toString();
			if (name !== undefined) add(name);
			return {name, node};
		});
		list.names = names;
		// A key that is a whole number comes before the other keys of a row, whatever the list says
		list.keys = known && !keys.some(name => String(name >>> 0) === String(name)) ? keys : null;
		list.group = grouped && select.group ? select.group : [];
		return list;
	}

	// How GROUP BY and the select list of a grouped query tell two columns apart
	function groupKey(col) {
		return (col.tableid || '') + '\t' + col.columnid;
	}

	// A plain query. A name of an output column is that column, also when it is written as
	// source.column. So is a parameter, by the value the statement is compiled with (#3260).
	function orderPlain(node, outs, params) {
		const yy = alasql.yy;
		if (node instanceof yy.Column && outs.names[node.columnid]) {
			return {output: node.columnid};
		}
		if (node instanceof yy.ParamValue && params && outs.names[params[node.param]]) {
			return {output: params[node.param]};
		}
		return {expression: node};
	}

	// A set operation. Its rows have no source, so every name is a key of the output row.
	function orderSet(node) {
		if (node instanceof alasql.yy.Column) {
			return {output: node.columnid};
		}
		return {expression: node};
	}

	// A grouped query. A grouped column of the select list is read under the name it has there,
	// the one without an alias first. Any other name of the select list is that output column.
	// A grouped column that the select list does not have is read from the group.
	function orderGrouped(node, outs) {
		const yy = alasql.yy;
		if (!(node instanceof yy.Column)) return {expression: node};

		const key = groupKey(node);
		const grouped = outs.group
			.filter(gp => gp && gp.columnid !== undefined && groupKey(gp) === key)
			.pop();
		const listed = outs.filter(
			entry => !entry.star && entry.node instanceof yy.Column && groupKey(entry.node) === key
		);
		const projected = grouped && (listed.find(entry => !entry.node.as) || listed[0]);

		if (projected) return {output: projected.node.as || projected.node.columnid};
		if (outs.names[node.columnid]) return {output: node.columnid};
		if (grouped) return {expression: grouped, group: grouped.nick};
		return {expression: node};
	}

	/**
	 * What an ORDER BY item refers to. These are the rules of 4.x, in the order 4.x applies them.
	 * @param {object} item The yy.OrderExpression
	 * @param {object[]} outs The output columns, from outputs()
	 * @param {string} place 'plain', 'grouped' or 'set' (UNION, EXCEPT, INTERSECT)
	 * @param {object} [params] The parameters the statement is compiled with. Only a plain query
	 *   resolves a parameter. In the other two places it has no effect (#3260)
	 * @returns {object} One of
	 *   {output: name}      the output column of that name
	 *   {star: position}    the key at that position of an output row, counted from 0, for a
	 *     number that points into a *
	 *   {expression: node}  an expression: over the source row in a plain query, over the group
	 *     in a grouped query, over the output row in a set operation. With group: nick, it is a
	 *     grouped column that the select list does not have, read from the group under that nick
	 */
	function order(item, outs, place, params) {
		const yy = alasql.yy;
		let node = item.expression;

		if (node instanceof yy.NumValue) {
			const n = node.value;
			if (n < 1) {
				throw new Error(`Invalid column number ${n}. Column numbers must be at least 1.`);
			}
			// The number of columns of a lone * is not known before the query runs
			if (outs.length === 1 && outs[0].star) return {star: n - 1};
			if (n > outs.length) {
				throw new Error(
					`You are trying to order by column number ${n} but you have only selected ${outs.length} columns.`
				);
			}
			const entry = outs[n - 1];
			if (entry.star) return {star: n - 1};
			if (place === 'set') return entry.name !== undefined ? {output: entry.name} : {star: n - 1};
			// In a plain and in a grouped query a number is the expression at that position of
			// the select list, resolved like an item that is written out (#3261)
			node = entry.node;
		} else if (node instanceof yy.StringValue) {
			// A quoted string is a name
			node = new yy.Column({columnid: node.value});
		}

		if (place === 'set') return orderSet(node);
		if (place === 'grouped') return orderGrouped(node, outs);
		return orderPlain(node, outs, params);
	}

	internal.bind = {
		table,
		scope,
		column,
		isDatetime,
		datetimeJS,
		withDatetimes,
		read,
		write,
		anyJS,
		starSources,
		outputs,
		order,
		named,
		owner,
		has,
		aliases,
		// For the test mode (Column.onBind): the binding of a column and what 4.x reads for it,
		// in the place the reference stands in. An error goes into the result, never into the query.
		beside(col, sc, place) {
			try {
				const ref = column(col, sc);
				return {ref, read: read(ref, sc, place || sc.place, col)};
			} catch (err) {
				return {ref: {error: err}, read: {error: err}};
			}
		},
		// Says that the references compiled from now on stand in a place with rules of its own
		// (the arguments of a built-in function), and returns the place before, to set it back.
		place(name) {
			const sc = compiling[compiling.length - 1];
			if (!sc) return;
			const before = sc.place;
			sc.place = name;
			return before;
		},
		// Called by Select.compile around its work
		enter(select, databaseid) {
			const sc = scope(select, databaseid, compiling[compiling.length - 1]);
			compiling.push(sc);
			return sc;
		},
		leave() {
			compiling.pop();
		},
		// The scope of the SELECT that is being compiled, or undefined outside one
		current() {
			return compiling[compiling.length - 1];
		},
	};
}
