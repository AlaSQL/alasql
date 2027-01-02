import {escapeq, returnTrue} from '../utils/helpers.js';
import {Node} from './node.js';
import {re_invalidFnNameChars} from '../functions/functions.js';

export default function install(alasql, internal) {
	var yy = alasql.yy;
	{
		const assign = Object.assign;

		class ExpressionStatement extends Node {
			/**
			Convert AST to string
			@return {string}
		*/
			toString() {
				return this.expression.toString();
			}

			/**
			Execute statement
			@param {string} databaseid Database identificatro
			@param {object} params Statement parameters
			@param {statement-callback} cb Callback
			@return {object} Result value
		*/
			execute(databaseid, params, cb) {
				if (this.expression) {
					alasql.precompile(this, databaseid, params); // Precompile queries
					var exprfn = new Function(
						'params,alasql,p',
						'var y;return ' + this.expression.toJS('({})', '', null)
					).bind(this);
					var res = exprfn(params, alasql);
					if (cb) {
						res = cb(res);
					}
					return res;
				}
			}
		}

		class Expression extends Node {
			/**
			Convert AST to string
			@return {string}
		*/
			toString() {
				var s = this.expression.toString();
				if (this.order) {
					s += ' ' + this.order.toString();
				}
				if (this.nocase) {
					s += ' COLLATE NOCASE';
				}
				if (this.direction) {
					s += ' ' + this.direction;
				}
				if (this.nullsOrder) {
					s += ' NULLS ' + this.nullsOrder;
				}
				return s;
			}

			/**
			Convert AST to JavaScript expression
			@param {string} context Context string, e.g. 'p','g', or 'x'
			@param {string} tableid Default table name
			@param {object} defcols The scope of the SELECT (bind.scope), when the caller has one
			@return {string} JavaScript expression
		*/
			toJS(context, tableid, defcols) {
				//	console.log('Expression',this);
				if (this.expression.reduced) {
					return 'true';
				}
				return this.expression.toJS(context, tableid, defcols);
			}

			/**
			Compile AST to JavaScript expression
			@param {string} context Context string, e.g. 'p','g', or 'x'
			@param {string} tableid Default table name
			@param {object} defcols The scope of the SELECT (bind.scope), when the caller has one
			@return {string} JavaScript expression
		*/
			compile(context, tableid, defcols) {
				//	console.log('Expression',this);
				if (this.reduced) {
					return returnTrue();
				}
				return new Function('p', 'var y;return ' + this.toJS(context, tableid, defcols));
			}
		}

		class JavaScript extends Node {
			toString() {
				var s = '``' + this.value + '``';
				return s;
			}

			toJS() {
				return '(' + this.value + ')';
			}

			execute(databaseid, params, cb) {
				var res = 1;
				var expr = new Function('params,alasql,p', this.value);
				expr(params, alasql);
				if (cb) {
					res = cb(res);
				}
				return res;
			}
		}

		class Literal extends Node {
			toString() {
				var s = this.value;
				if (this.value1) {
					s = this.value1 + '.' + s;
				}
				//	else s = tableid+'.'+s;
				return s;
			}
		}

		class Join extends Node {
			toString() {
				var s = ' ';
				if (this.joinmode) {
					s += this.joinmode + ' ';
				}
				s += 'JOIN ' + this.table.toString();
				return s;
			}
		}

		class Table extends Node {
			toString() {
				var s = this.tableid;
				//	if(this.joinmode)
				if (this.databaseid) {
					s = this.databaseid + '.' + s;
				}
				return s;
			}
		}

		class View extends Node {
			toString() {
				var s = this.viewid;
				//	if(this.joinmode)
				if (this.databaseid) {
					s = this.databaseid + '.' + s;
				}
				return s;
			}
		}

		const toTypeNumberOps = new Set(['-', '*', '/', '%', '^', '<<', '>>', '&', '|']);
		const toTypeStringOps = new Set(['||']);
		// Regex to detect identifiers that need bracket wrapping (spaces, dots, hyphens, square brackets)
		const re_needsBrackets = /[\s.\-\[\]]/;
		const toTypeBoolOps = new Set([
			'AND',
			'OR',
			'NOT',
			'=',
			'==',
			'===',
			'!=',
			'!==',
			'!===',
			'>',
			'>=',
			'<',
			'<=',
			'IN',
			'NOT IN',
			'LIKE',
			'NOT LIKE',
			'REGEXP',
			'GLOB',
			'BETWEEN',
			'NOT BETWEEN',
			'IS NULL',
			'IS NOT NULL',
		]);
		// The comparisons whose code the comparison module writes (compare.js)
		const comparisons = new Set(['=', '<>', '!=', '<', '>', '<=', '>=']);
		class Op extends Node {
			constructor(params) {
				super(params);
				// The VALUE keyword is a column (#2670), but VALUE->x in a CHECK still reads the checked row.
				// [value] and `value` are plain columns, so they keep -> on the column
				if (this.op === '->' && this.left instanceof yy.Column && this.left.valueKeyword) {
					this.left = new yy.DomainValueValue();
				}
			}

			toString() {
				const leftStr = this.left.toString();
				let s;

				if (this.op === 'IN' || this.op === 'NOT IN') {
					return `${leftStr} ${this.op} (${this.right.toString()})`;
				}

				if (this.allsome) {
					return `${leftStr} ${this.op} ${this.allsome} (${this.right.toString()})`;
				}

				if (this.op === '->' || this.op === '!') {
					s = `${leftStr}${this.op}`;
					if (typeof this.right !== 'string' && typeof this.right !== 'number')
						return s + `(${this.right.toString()})`;
					return s + this.right.toString();
				}

				if (this.op === 'BETWEEN' || this.op === 'NOT BETWEEN') {
					return `${leftStr} ${this.op} ${this.right1.toString()} AND ${this.right2.toString()}`;
				}

				return `${leftStr} ${this.op} ${this.allsome ? this.allsome + ' ' : ''}${this.right.toString()}`;
			}

			// A list on the right (IN, > ALL, = ANY, SOME) is not searched for aggregates, nor is the
			// subquery of ALL, ANY and SOME: only the left side is, as before
			collectAggregate(query) {
				if (!this.allsome && !Array.isArray(this.right)) return;
				if (this.left instanceof Node) this.left.findAggregator(query);
				return false;
			}

			toType(tableid) {
				if (toTypeNumberOps.has(this.op)) return 'number';

				if (toTypeStringOps.has(this.op)) return 'string';

				if (this.op === '+') {
					const leftType = this.left.toType(tableid);
					const rightType = this.right.toType(tableid);

					if (leftType === 'string' || rightType === 'string') {
						return 'string';
					}
					if (leftType === 'number' || rightType === 'number') {
						return 'number';
					}
				}

				if (toTypeBoolOps.has(this.op) || this.allsome) return 'boolean';

				if (!this.op) return this.left.toType(tableid);

				return 'unknown';
			}

			toJS(context, tableid, defcols) {
				var s;
				let refs = [];
				let op = this.op;
				let skipNullCheck = false; // Flag to skip null checking for deterministic empty set operations
				let _this = this;
				const compare = internal.compare[internal.featureFlags.compare];
				const nulls = internal.nullIsNull();
				// With the flag nullValue: the operands that make the result NULL, when not all do
				let tested;
				// In HAVING a correlated subquery reads the outer row by table alias, as in a scalar subquery
				const subContext = context === 'g' ? 'g.row' : context;
				let ref = function (expr) {
					if (expr.toJS) {
						expr = expr.toJS(context, tableid, defcols);
					}
					let i = refs.push(expr) - 1;
					return 'y[' + i + ']';
				};
				var leftJS = function () {
					return ref(_this.left);
				};
				var rightJS = function () {
					return ref(_this.right);
				};

				if (this.op === '=') {
					op = '===';
				} else if (this.op === '<>') {
					op = '!=';
				} else if (this.op === 'OR') {
					op = '||';
				} else if (this.op === '->') {
					// Expression to prevent error if object is empty (#344)
					const ljs = `(${leftJS()} || {})`;

					if (typeof this.right === 'string') {
						s = `${ljs}["${escapeq(this.right)}"]`;
					} else if (typeof this.right === 'number') {
						s = `${ljs}[${this.right}]`;
					} else if (this.right instanceof yy.FuncValue) {
						let ss = [];
						if (this.right.args && this.right.args.length > 0) {
							ss = this.right.args.map(ref);
						}
						s = `${ljs}[${JSON.stringify(this.right.funcid)}](${ss.join(',')})`;
					} else {
						s = `${ljs}[${rightJS()}]`;
					}
				} else if (this.op === '!') {
					if (typeof this.right === 'string') {
						s = `alasql.databases[alasql.useid].objects[${leftJS()}]["${escapeq(this.right)}"]`;
					}
					// TODO - add other cases
				} else if (this.op === 'IS') {
					const leftOperand = leftJS();
					const rightOperand = rightJS();
					// NaN is NULL too
					if (nulls) refs = refs.map(internal.orNullJS);
					if (
						this.right instanceof yy.NullValue ||
						(this.right.op === 'NOT' && this.right.right instanceof yy.NullValue)
					) {
						s = `((${leftOperand} == null) === (${rightOperand} == null))`; // == null can't be ===
					} else {
						s = `((${leftOperand} == ${rightOperand}) || (${leftOperand} < 0 && true == ${rightOperand}))`;
					}
				} else if (this.op === '==') {
					s = `alasql.utils.deepEqual(${leftJS()}, ${rightJS()})`;
				} else if (this.op === '===' || this.op === '!===') {
					s = `(${this.op === '!===' ? '!' : ''}((${leftJS()}).valueOf() === (${rightJS()}).valueOf()))`;
				} else if (this.op === '!==') {
					s = `(!alasql.utils.deepEqual(${leftJS()}, ${rightJS()}))`;
				} else if (this.op === '||') {
					s = `(''+(${leftJS()} || '') + (${rightJS()} || ''))`;
				} else if (this.op === 'LIKE' || this.op === 'NOT LIKE') {
					s = `(${this.op === 'NOT LIKE' ? '!' : ''}alasql.utils.like(${rightJS()}, ${leftJS()}${this.escape ? `, ${ref(this.escape)}` : ''}))`;
				} else if (this.op === 'REGEXP') {
					s = `alasql.stdfn.REGEXP_LIKE(${leftJS()}, ${rightJS()})`;
				} else if (this.op === 'GLOB') {
					s = `alasql.utils.glob(${leftJS()}, ${rightJS()})`;
				} else if (this.op === 'BETWEEN' || this.op === 'NOT BETWEEN') {
					const left = leftJS();
					s = `(${this.op === 'NOT BETWEEN' ? '!' : ''}${compare.betweenJS(left, ref(this.right1), ref(this.right2))})`;
				} else if (this.op === 'IN') {
					if (this.right instanceof yy.Select) {
						s = compare.inJS(
							leftJS(),
							`this.queriesfn[${this.right.queriesidx}].get(this.ctx, ${subContext})`
						);
					} else if (Array.isArray(this.right)) {
						// Empty array: nothing is IN an empty set, always false
						if (this.right.length === 0) {
							// Must call leftJS() to populate the refs array for the declareRefs statement,
							// even though the result is not used in the final expression
							leftJS();
							s = 'false';
							skipNullCheck = true; // Result is deterministic even with null operands
						} else if (
							!alasql.options.cache ||
							this.right.some(value => value instanceof yy.ParamValue)
						) {
							// Leverage JS Set for faster lookups than arrays
							const set = `new Set([${this.right.map(ref).join(',')}])`;
							const left = leftJS();
							s = `(${compare.inJS(left, set)})`;
							// 1 IN (1, NULL) is true. NULL in the list matches nothing
							if (nulls) tested = [left];
						} else {
							// Use a cache to avoid re-creating the Set on every identical query. The key keeps the
							// type of each value, so IN (5) and IN ('5') get their own Set (#2912)
							alasql.sets = alasql.sets || {};
							const allValues = this.right.map(value => value.value);
							const key = JSON.stringify(allValues);
							alasql.sets[key] = alasql.sets[key] || new Set(allValues);
							s = compare.inJS(leftJS(), `alasql.sets[${JSON.stringify(key)}]`);
						}
					} else {
						s = `(${rightJS()}.indexOf(${leftJS()}) > -1)`;
					}
				} else if (this.op === 'NOT IN') {
					if (this.right instanceof yy.Select) {
						s = `(!${compare.inJS(
							leftJS(),
							`this.queriesfn[${this.right.queriesidx}].get(this.ctx, ${subContext})`
						)})`;
					} else if (Array.isArray(this.right)) {
						// Empty array: everything is NOT IN an empty set, always true
						if (this.right.length === 0) {
							// Must call leftJS() to populate the refs array for the declareRefs statement,
							// even though the result is not used in the final expression
							leftJS();
							s = 'true';
							skipNullCheck = true; // Result is deterministic even with null operands
						} else if (
							!alasql.options.cache ||
							this.right.some(value => value instanceof yy.ParamValue)
						) {
							// Leverage JS Set for faster lookups than arrays
							const set = `new Set([${this.right.map(ref).join(',')}])`;
							s = `(!(${compare.inJS(leftJS(), set)}))`;
						} else {
							// Use a cache to avoid re-creating the Set on every identical query, keyed as for IN
							alasql.sets = alasql.sets || {};
							const allValues = this.right.map(value => value.value);
							const key = JSON.stringify(allValues);
							alasql.sets[key] = alasql.sets[key] || new Set(allValues);
							s = '!' + compare.inJS(leftJS(), `alasql.sets[${JSON.stringify(key)}]`);
						}
					} else {
						s = `(${rightJS()}.indexOf(${leftJS()}) === -1)`;
					}
				}

				// The function of ALL and ANY, for a value b of the list. With the flag a NULL in the
				// list matches nothing, so ALL is not true with one and ANY reads the next value
				const listTest = left =>
					`(function(b){return ${nulls ? `!(${internal.hasNoValueJS('b')})&&` : ''}${compare.compareJS(this.op, `(${left})`, 'b')}})`;

				if (this.allsome === 'ALL') {
					var s;
					if (this.right instanceof yy.Select) {
						s = `this.queriesfn[${this.right.queriesidx}].get(this.ctx, ${subContext})`;

						s += '.every' + listTest(leftJS());
					} else if (Array.isArray(this.right)) {
						s =
							'' +
							(this.right.length == 1
								? ref(this.right[0])
								: '[' + this.right.map(ref).join(',') + ']');
						const left = leftJS();
						s += '.every' + listTest(left);
						if (nulls && this.right.length > 1) tested = [left];
					} else {
						throw new Error('NOT IN operator without SELECT');
					}
				}

				if (this.allsome === 'SOME' || this.allsome === 'ANY') {
					var s;
					if (this.right instanceof yy.Select) {
						s = `this.queriesfn[${this.right.queriesidx}].get(this.ctx, ${subContext})`;
						s += '.some' + listTest(leftJS());
					} else if (Array.isArray(this.right)) {
						s =
							'' +
							(this.right.length == 1
								? ref(this.right[0])
								: '[' + this.right.map(ref).join(',') + ']');
						const left = leftJS();
						s += '.some' + listTest(left);
						if (nulls && this.right.length > 1) tested = [left];
					} else {
						throw new Error('SOME/ANY operator without SELECT');
					}
				}

				// Special case for AND optimization (if reduced)
				if (this.op === 'AND') {
					if (this.left.reduced) {
						if (this.right.reduced) {
							return 'true';
						} else {
							s = rightJS();
						}
					} else if (this.right.reduced) {
						s = leftJS();
					}

					// Otherwise process as regular operation (see below)
					op = '&&';
				}

				var expr = s;
				if (!expr) {
					const left = leftJS();
					const right = rightJS();
					expr = comparisons.has(this.op)
						? `(${compare.compareJS(this.op, left, right)})`
						: `(${left}${op}${right})`;
				}

				var declareRefs = 'y=[(' + refs.join('), (') + ')]';
				if (
					skipNullCheck ||
					op === '&&' ||
					op === '||' ||
					op === 'IS' ||
					op === 'IS NULL' ||
					op === 'IS NOT NULL'
				) {
					return '(' + declareRefs + ', ' + expr + ')';
				}

				if (nulls) {
					// The result of a comparison is true or false. Any other can be no value, as the
					// NaN of 'a' * 1 or a key that an object does not have
					const isTruth = toTypeBoolOps.has(this.op) || this.op === '<>' || this.allsome;
					const test = tested
						? tested.map(internal.hasNoValueJS).join('||')
						: `y.some(e => ${internal.hasNoValueJS('e')})`;
					if (!tested) declareRefs = 'y=[(' + refs.map(internal.ungivenJS).join('), (') + ')]';
					return `(${declareRefs}, ${test} ? null : ${isTruth ? expr : internal.orNullJS(expr)})`;
				}

				return `(${declareRefs}, y.some(e => e == null || (typeof e === 'number' && isNaN(e))) ? void 0 : ${expr})`;
			}
		}

		class VarValue extends Node {
			toString() {
				return '@' + this.variable;
			}

			toType() {
				return 'unknown';
			}

			toJS() {
				return internal.givenJS("alasql.vars['" + escapeq(this.variable) + "']");
			}
		}

		class NumValue extends Node {
			toString() {
				return this.value.toString();
			}

			toType() {
				return 'number';
			}

			toJS() {
				return '' + this.value;
			}
		}

		class StringValue extends Node {
			toString() {
				return "'" + this.value.toString() + "'";
			}

			toType() {
				return 'string';
			}

			toJS() {
				return "'" + escapeq(this.value) + "'";
			}
		}

		class DomainValueValue extends Node {
			toString() {
				return 'VALUE';
			}

			toType() {
				return 'object';
			}

			toJS(context, tableid, defcols) {
				return context;
			}
		}

		class ArrayValue extends Node {
			toString() {
				return 'ARRAY[]';
			}

			toType() {
				return 'object';
			}

			toJS(context, tableid, defcols) {
				return (
					'[(' +
					this.value
						.map(function (el) {
							return el.toJS(context, tableid, defcols);
						})
						.join('), (') +
					')]'
				);
			}
		}

		class LogicValue extends Node {
			toString() {
				return this.value ? 'TRUE' : 'FALSE';
			}

			toType() {
				return 'boolean';
			}

			toJS() {
				return this.value ? 'true' : 'false';
			}
		}

		class NullValue extends Node {
			toString() {
				return 'NULL';
			}

			toJS() {
				return String(internal.makeNull());
			}
		}

		// DEFAULT in SET or VALUES. INSERT and UPDATE put the column default in its place, elsewhere it is NULL
		class DefaultValue extends NullValue {
			toString() {
				return 'DEFAULT';
			}
		}

		class ParamValue extends Node {
			// ? and $0 read the same parameter
			sameFields(other) {
				return String(this.param) === String(other.param) && super.sameFields(other);
			}

			toString() {
				return '$' + this.param;
			}

			toJS() {
				if (typeof this.param === 'string') {
					return internal.givenJS("params['" + escapeq(this.param) + "']");
				}

				return internal.givenJS('params[' + this.param + ']');
			}
		}

		const toJsOpMapping = {
			'~': '~',
			'-': '-',
			'+': '+',
			NOT: '!',
		};

		class UniOp extends Node {
			// Without an operator it is the parentheses around an expression
			bare() {
				return this.op == null && this.right instanceof Node ? this.right.bare() : this;
			}

			toString() {
				const {op, right} = this;
				const res = right.toString();

				switch (op) {
					case '~':
					case '-':
					case '+':
					case '#':
						return op + res;
					case 'NOT':
						return op + '(' + res + ')';
					default:
						return '(' + res + ')';
				}
			}

			toType() {
				switch (this.op) {
					case '-':
					case '+':
						return 'number';
					case 'NOT':
						return 'boolean';
					default:
						return 'string';
				}
			}

			toJS(context, tableid, defcols) {
				if (this.right instanceof Column && this.op === '#') {
					return `(alasql.databases[alasql.useid].objects['${this.right.columnid}'])`;
				}

				const rightJS = this.right.toJS(context, tableid, defcols);

				// NOT of NULL is #2597
				if (toJsOpMapping.hasOwnProperty(this.op) && this.op !== 'NOT' && internal.nullIsNull()) {
					return internal.strictJS([rightJS], ([y]) => `(${toJsOpMapping[this.op]}(${y}))`);
				}

				if (toJsOpMapping.hasOwnProperty(this.op)) {
					return `(${toJsOpMapping[this.op]}(${rightJS}))`;
				}

				if (this.op == null) {
					return `(${rightJS})`;
				}

				throw new Error(`Unsupported operator: ${this.op}`);
			}
		}

		// The JavaScript that reads a column written as source.column from the row object
		// context, or the row of the source for `_`: the source the query calls by that name, in
		// the innermost SELECT that has one, from the scope sc on. Tables of one name from
		// different databases have rows keyed database.table, and a name that means more than
		// one of them is an error, as in SQLite. When none of them defines the column, their rows
		// are asked for the key (bind.named) (#2604).
		function sourceJS(col, sc, context) {
			const ref = sc && internal.bind.named(col.tableid, col.columnid, sc);
			if (ref && ref.any) {
				return internal.bind.anyJS(sc, ref.sources, context, col.columnid, true);
			}
			if (ref && ref.sources.length > 1) {
				throw new Error(`ambiguous column name: ${col.tableid}.${col.columnid}`);
			}
			const row = `${context}['${ref ? ref.sources[0] : col.tableid}']`;
			return col.columnid === '_' ? row : `${row}['${col.columnid}']`;
		}

		// The code that reads a column, before NULL is made of a missing one (Column.toJS)
		function readColumnJS(col, context, tableid, defcols) {
			const scope = internal.bind.current();
			if (scope && defcols) return col.boundJS(context, tableid, defcols, scope);
			if (!scope) return col.lookupJS(context, tableid, defcols);
			// The binding is made here too, as in the arguments of a FROM function, so that a
			// read of an outer SELECT marks the subquery correlated (#3164)
			const b = internal.bind.beside(col, scope);
			const onBind = Column.onBind;
			if (!onBind) return col.lookupJS(context, tableid, defcols);
			// test mode: no code is written from the binding here, and it is still compared
			let js;
			try {
				js = col.lookupJS(context, tableid, defcols);
			} catch (err) {
				onBind(col, b.ref, undefined, err, context, tableid, defcols, scope, b.read);
				throw err;
			}
			onBind(col, b.ref, js, undefined, context, tableid, defcols, scope, b.read);
			return js;
		}

		class Column extends Node {
			// Check if identifier needs to be wrapped in brackets
			// (numeric values, or contains spaces, dots, or other special characters)
			static needsBrackets(id) {
				if (id == null) return false;
				// Numeric indices need brackets
				if (id == +id) return true;
				// Check for special characters that require brackets
				return re_needsBrackets.test(id);
			}

			static wrapId(id) {
				if (Column.needsBrackets(id)) {
					return '[' + id + ']';
				}
				return id;
			}

			toString() {
				const colNeedsBrackets = Column.needsBrackets(this.columnid);
				let s = colNeedsBrackets ? '[' + this.columnid + ']' : this.columnid;

				if (this.tableid) {
					// Omit dot separator when columnid is wrapped in brackets (e.g., table[1] not table.[1])
					const separator = colNeedsBrackets ? '' : '.';
					s = Column.wrapId(this.tableid) + separator + s;

					if (this.databaseid) {
						s = Column.wrapId(this.databaseid) + '.' + s;
					}
				}

				return s;
			}

			// The code that reads the column. Inside a SELECT, where the caller passes the scope of
			// the SELECT as defcols, it is written from the binding (#2723): bind.column says what the name
			// refers to, bind.read applies the 4.x rules of the place, and bind.write writes the
			// read. The place is 'function' in the arguments of a built-in function, where a name
			// two tables define is read from the first table of FROM (#2928), and else 'row', where
			// such a name is an error.
			// Today's lookup (lookupJS) stays for a caller without the scope, for what the
			// binding does not write (`_`, a column of an outer SELECT, a name that is
			// unresolved or ambiguous after the rules, which is the lookup's error), and for the
			// case that the binding throws: it must not be able to break a query.
			toJS(context, tableid, defcols) {
				const js = readColumnJS(this, context, tableid, defcols);
				// NULL is null, also where the row does not have the column. `_` is a row
				return this.columnid === '_' ? js : internal.givenJS(js);
			}

			// In HAVING, for a column of a table that is not in FROM: the table can be one of the
			// SELECT around this one. The outer row is on the scope of the run. Without one, the
			// column reads the group, with the code inGroup (#3178)
			outerOrJS(inGroup) {
				const sc = internal.bind.current();
				const ref = sc && internal.bind.named(this.tableid, this.columnid, sc);
				const outer = `this.scope['${ref ? ref.sources[0] : this.tableid}']`;
				return `(${outer} ? ${sourceJS(this, sc, 'this.scope')} : ${inGroup})`;
			}

			boundJS(context, tableid, defcols, scope) {
				const inFunction = scope.place === 'function';
				let ref, read, written;
				try {
					ref = internal.bind.column(this, scope);
					read = internal.bind.read(ref, scope, inFunction ? 'function' : 'row', this);
					if (!(this.valueKeyword && context === 'x')) {
						written = internal.bind.write(read, scope, context, this);
					}
				} catch (err) {
					ref = read = {error: err};
					written = undefined;
				}
				// test mode: the lookup runs beside it, and the check compares the two (test/bind/)
				const onBind = Column.onBind;
				if (!onBind && written !== undefined) return written;
				// In the arguments of a built-in function the lookup reads a name two tables define
				// from the first table too (#2917)
				if (!onBind) return this.lookupJS(context, tableid, defcols, inFunction);
				let js;
				try {
					js = this.lookupJS(context, tableid, defcols, inFunction);
				} catch (err) {
					onBind(this, ref, undefined, err, context, tableid, defcols, scope, read, written);
					throw err;
				}
				onBind(this, ref, js, undefined, context, tableid, defcols, scope, read, written);
				return written !== undefined ? written : js;
			}

			// defcols is the scope of the SELECT (bind.scope) when the caller has one. The name is
			// from the time it was a dictionary of default columns, and every toJS passes it on.
			// A bare name that no table here defines is read per row by bind.anyJS, the code that
			// the binding writes too (#2680).
			lookupJS(context, tableid, defcols, firstTableIfAmbiguous) {
				// SEARCH compiles against x, the current value, so the VALUE keyword stays that value there
				if (this.valueKeyword && context === 'x') {
					return context;
				}
				if (!this.tableid && tableid === '' && !defcols) {
					return this.columnid !== '_' ? `${context}['${this.columnid}']` : context;
				}

				if (this.tableid) {
					return sourceJS(this, defcols, context);
				}

				if (defcols) {
					let tbid = internal.bind.owner(defcols, this.columnid);
					if (tbid === '-') {
						if (!firstTableIfAmbiguous) {
							throw new Error(
								`Cannot resolve column "${this.columnid}" because it exists in two source tables`
							);
						}
						tbid = tableid;
					}
					if (tbid) {
						return this.columnid !== '_'
							? `${context}['${tbid}']['${this.columnid}']`
							: `${context}['${tbid}']`;
					} else if (this.columnid !== '_' && internal.bind.aliases(defcols).length > 1) {
						// Not a column of any table here, so it comes from a subquery, parameter
						// or table without column definitions (#832)
						return internal.bind.anyJS(
							defcols,
							internal.bind.aliases(defcols),
							context,
							this.columnid
						);
					} else {
						return this.columnid !== '_'
							? `${context}['${this.tableid || tableid}']['${this.columnid}']`
							: `${context}['${this.tableid || tableid}']`;
					}
				}

				if (tableid === -1) {
					return `${context}['${this.columnid}']`;
				}

				return this.columnid !== '_'
					? `${context}['${this.tableid || tableid}']['${this.columnid}']`
					: `${context}['${this.tableid || tableid}']`;
			}
		}

		class AggrValue extends Node {
			sameFields(other) {
				return !this.distinct === !other.distinct && super.sameFields(other);
			}

			toString() {
				const funcName =
					this.aggregatorid === 'REDUCE'
						? this.funcid.replace(re_invalidFnNameChars, '')
						: this.aggregatorid;
				const distinctPart = this.distinct ? 'DISTINCT ' : '';
				const expressionPart = this.expression ? this.expression.toString() : '';
				const overPart = this.over ? ` ${this.over.toString()}` : '';

				return `${funcName}(${distinctPart}${expressionPart})${overPart}`;
			}

			// Registers the aggregate with the query. What is inside an aggregate is not searched
			collectAggregate(query) {
				// Skip adding window aggregates (aggregates with OVER clause) to selectGroup
				// They will be handled separately as window functions
				if (this.over) {
					return false;
				}

				// The same aggregate twice shares one accumulator. The same means the same expression,
				// not the same text: the text leaves parts out (ESCAPE, the items of ARRAY[], the ELSE
				// of a CASE, the separator of GROUP_CONCAT)
				let existingAggr = query.selectGroup.find(agg => agg.equals(this));

				if (existingAggr) {
					// Reuse the existing aggregate's nick to share the same accumulator
					this.aggrNick = existingAggr.nick;
				} else {
					// New aggregate - assign nick and add to selectGroup
					if (!this.nick) {
						this.nick = escapeq(this.toString()) + ':' + query.selectGroup.length;
						if (!query.removeKeys.includes(this.nick)) {
							query.removeKeys.push(this.nick);
						}
					}
					this.aggrNick = this.nick;
					query.selectGroup.push(this);
				}
				return false;
			}

			toType() {
				if (
					['SUM', 'COUNT', 'AVG', 'MIN', 'MAX', 'AGGR', 'VAR', 'STDDEV', 'TOTAL'].includes(
						this.aggregatorid
					)
				) {
					return 'number';
				}

				if (this.aggregatorid === 'ARRAY') {
					return 'array';
				}

				return this.expression.toType();
			}

			toJS() {
				// Use aggrNick for duplicate aggregates to share the same accumulator, otherwise use the unique nick
				var colas = this.aggrNick || this.nick;
				if (colas === undefined) {
					colas = escapeq(this.toString());
				}
				return "g['" + colas + "']";
			}
		}

		class OrderExpression extends Node {}

		OrderExpression.prototype.toString = Expression.prototype.toString;

		class GroupExpression extends Node {
			toString() {
				const groups = this.group.map(g => (Array.isArray(g) ? '(' + g + ')' : g));
				return this.type + '(' + groups.join(',') + ')';
			}
		}

		// What each node is made of: the slots that hold nodes, and the values that say which node it is
		ExpressionStatement.children = ['expression'];
		Expression.children = ['expression', 'order'];
		Expression.fields = ['direction', 'nocase', 'nullsOrder'];
		JavaScript.fields = ['value'];
		Literal.fields = ['value', 'value1'];
		Join.children = ['table', 'select', 'param', 'func', 'on', 'using'];
		Join.fields = ['joinmode', 'natural', 'as', 'variable', 'array'];
		Table.fields = ['tableid', 'databaseid'];
		View.fields = ['viewid', 'databaseid'];
		Op.children = ['left', 'right', 'right1', 'right2', 'escape'];
		Op.fields = ['op', 'allsome'];
		VarValue.fields = ['variable'];
		NumValue.fields = ['value'];
		StringValue.fields = ['value'];
		ArrayValue.children = ['value'];
		LogicValue.fields = ['value'];
		ParamValue.fields = ['array'];
		UniOp.children = ['right'];
		UniOp.fields = ['op'];
		Column.fields = ['columnid', 'tableid', 'databaseid', 'valueKeyword'];
		AggrValue.children = ['expression', 'args', 'over', 'order'];
		AggrValue.fields = ['aggregatorid', 'funcid', 'separator'];
		OrderExpression.children = ['expression'];
		OrderExpression.fields = ['direction', 'nocase', 'nullsOrder'];
		GroupExpression.children = ['group'];
		GroupExpression.fields = ['type'];

		assign(yy, {
			Node,
			AggrValue,
			ArrayValue,
			Column,
			DefaultValue,
			DomainValueValue,
			Expression,
			ExpressionStatement,
			GroupExpression,
			JavaScript,
			Join,
			Literal,
			LogicValue,
			NullValue,
			NumValue,
			Op,
			OrderExpression,
			ParamValue,
			StringValue,
			Table,
			UniOp,
			VarValue,
			View,
		});

		// NOT binds looser than IN and BETWEEN, but the grammar reads NOT x IN (...) as
		// (NOT x) IN (...). This takes the NOT out of the left operand again (#2768)
		yy.notOutside = function (op) {
			if (op.left instanceof UniOp && op.left.op === 'NOT') {
				var not = op.left;
				op.left = not.right;
				return new UniOp({op: 'NOT', right: yy.notOutside(op)});
			}
			return op;
		};
	}
}
