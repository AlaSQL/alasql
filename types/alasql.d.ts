// Project: https://github.com/alasql/alasql
// Minimum TypeScript Version: 3.0

declare module 'alasql' {
	// xlsx is not installed with AlaSQL: without it, xlsx.WorkBook is any instead of a compile error
	// @ts-ignore
	import * as xlsx from 'xlsx';

	// TypeScript before 7 rejects `export =` next to other exports (TS2309), so the types are
	// exported from a namespace that merges with the alasql value
	namespace alasql {
		// Callback of alasql() and Database.exec(): data first, then the error (data is null when err is set)
		export interface AlaSQLCallback<T = unknown> {
			(data: T | null, err?: Error): void;
		}

		// Callback of a compiled statement, the same order
		export interface AlaSQLStatementCallback<T = unknown> extends AlaSQLCallback<T> {}

		export interface AlaSQLOptions {
			errorlog: boolean;
			valueof: boolean;
			dropifnotexists: boolean; // drop database in any case
			datetimeformat: string; // how to handle DATE and DATETIME types
			casesensitive: boolean; // table and column names are case sensitive and converted to lower-case
			logtarget: string; // target for log. Values: 'console', 'output', 'id' of html tag
			logprompt: boolean; // print SQL at log
			modifier?: 'RECORDSET' | 'VALUE' | 'ROW' | 'COLUMN' | 'MATRIX' | 'TEXTSTRING' | 'INDEX';
			columnlookup: number; // how many rows to lookup to define columns
			autovertex: boolean; // create vertex if not found
			usedbo: boolean; // use dbo as current database (for partial T-SQL comaptibility)
			autocommit: boolean; // the AUTOCOMMIT ON | OFF
			cache: boolean; // use cache
			nocount: boolean; // for SET NOCOUNT OFF
			nan: boolean; // check for NaN and convert it to undefined
			angularjs: boolean;
			tsql: boolean;
			mysql: boolean;
			postgres: boolean;
			oracle: boolean;
			sqlite: boolean;
			orientdb: boolean;
			excel?: xlsx.WorkBook; // now typed
			progress: false | ((a: number, b: number) => void); // called while an async batch runs, or false for none
			yieldIntervalMs: false | number; // milliseconds between yields in an async batch, or false to disable
			yieldFn: null | (() => Promise<unknown>); // custom yield instead of the event loop default
			joinstar: 'overwrite' | 'underscore' | 'json'; // how SELECT * names the columns of joined tables
			loopbreak: number; // maximum steps of a SEARCH before it stops
			maxCteIterations: number; // maximum iterations of a recursive CTE
			dateAsString: boolean; // GETDATE() and NOW() return a string instead of a Date
			csvStringToNumber: boolean; // convert numeric strings to numbers when reading CSV
		}

		// compiled Statement
		export interface AlaSQLStatement {
			<T = unknown>(params?: any, cb?: AlaSQLCallback<T>, scope?: unknown): T;
		}

		// returned by alasql.compile(): a compiled statement with a promise helper
		export interface AlaSQLCompiledStatement {
			<T = unknown>(params?: any, cb?: AlaSQLStatementCallback<T>, scope?: unknown): T;
			promise<T = unknown>(params?: any): Promise<T>;
		}

		export type AlaSQLDefaultColumns = {[columnName: string]: string};

		/**
		 * Base parsed expression node.
		 * Node shapes below are part of the public parser AST surface and follow semver.
		 */
		export interface AlaSQLExpression {
			toJS(context: string, tableid: string | number, defcols: AlaSQLDefaultColumns | null): string;
		}

		// What Op, ArrowOp and ListOp share: `node instanceof alasql.yy.Op` is one of them
		export interface AnyOp extends AlaSQLExpression {
			left: ExpressionNode;
			op: string;
			right?: AnyExpressionNode | AnyExpressionNode[] | string;
			allsome?: 'ALL' | 'ANY' | 'SOME'; // `a > ALL (...)`
		}

		export interface Op extends AnyOp {
			right?: ExpressionNode;
			right1?: ExpressionNode;
			right2?: ExpressionNode;
			escape?: ExpressionNode; // `a LIKE b ESCAPE c`
		}

		// Not in the ExpressionNode union, so code that walks the tree compiles as it did before 4.21.0
		export interface ArrowOp extends AnyOp {
			op: '->';
			// a bare property name (`a->b`, `tx.a.b`) puts the name as a string
			right: ExpressionNode | string;
		}

		// `a IN (...)` and `a > ALL (...)` with a list or a subquery. Not in the union, as ArrowOp
		export interface ListOp extends AnyOp {
			right: AnyExpressionNode[] | Select;
		}

		// NULL. Not in the union, as ArrowOp
		export interface NullValue extends AlaSQLExpression {
			value: undefined;
		}

		export interface Column extends AlaSQLExpression {
			columnid: string;
			tableid?: string;
			databaseid?: string;
		}

		export interface ParamValue extends AlaSQLExpression {
			param: string | number;
		}

		export interface NumValue extends AlaSQLExpression {
			value: number;
		}

		export interface StringValue extends AlaSQLExpression {
			value: string;
		}

		export interface LogicValue extends AlaSQLExpression {
			value: boolean;
		}

		export interface UniOp extends AlaSQLExpression {
			op: string | null;
			right: ExpressionNode;
		}

		export interface FuncValue extends AlaSQLExpression {
			funcid: string;
			args?: ExpressionNode[];
		}

		export type ExpressionNode =
			Op | Column | ParamValue | NumValue | StringValue | LogicValue | UniOp | FuncValue;

		// ExpressionNode and the nodes kept out of it: take this in a tree walker to get their types.
		// Test for Select first when you narrow with `'x' in node`: a statement has an index signature
		export type AnyExpressionNode = ExpressionNode | ArrowOp | ListOp | NullValue | Select;

		export interface ExpressionWrapper extends AlaSQLExpression {
			expression: ExpressionNode;
			reduced?: boolean;
		}

		export interface Statement {
			compile(databaseid: string): AlaSQLStatement;
			where?: ExpressionWrapper;
			[key: string]: unknown;
		}

		// a subquery, or a SELECT statement
		export interface Select extends Statement, AlaSQLExpression {}

		// abstract Syntax Tree
		export interface AlaSQLAST {
			statements: Statement[];
			compile(databaseid: string): AlaSQLStatement;
		}

		// The node classes of the parser, to build nodes and to test them with instanceof
		export interface AlaSQLNodeClasses {
			Op: {
				// returns Op for every operand, so the new node can be put in the tree
				new (params: {
					left: AnyExpressionNode;
					op: string;
					right?: AnyExpressionNode | AnyExpressionNode[] | string;
					right1?: AnyExpressionNode;
					right2?: AnyExpressionNode;
					allsome?: 'ALL' | 'ANY' | 'SOME';
					escape?: AnyExpressionNode;
				}): Op;
				prototype: AnyOp; // what instanceof narrows to
			};
			UniOp: new (params: {op?: string | null; right: AnyExpressionNode}) => UniOp;
			Column: new (params: {columnid: string; tableid?: string; databaseid?: string}) => Column;
			ParamValue: new (params: {param: string | number}) => ParamValue;
			NumValue: new (params: {value: number}) => NumValue;
			StringValue: new (params: {value: string}) => StringValue;
			LogicValue: new (params: {value: boolean}) => LogicValue;
			NullValue: new (params?: {value: undefined}) => NullValue;
			FuncValue: new (params: {funcid: string; args?: AnyExpressionNode[]}) => FuncValue;
			Select: new (params?: {[key: string]: unknown}) => Select;
			[name: string]: unknown; // the other classes and helpers on yy
		}

		export interface AlaSQLUtils {
			like(pattern: string, value: unknown, escape?: string): boolean;
		}

		// see https://github.com/alasql/alasql/wiki/User%20Defined%20Functions
		export interface userDefinedFunction {
			(...x: unknown[]): unknown;
		}

		export interface userDefinedFunctionLookUp {
			[x: string]: userDefinedFunction;
		}

		// see https://github.com/alasql/alasql/wiki/User%20Defined%20Functions
		export interface userAggregator {
			(value: unknown, accumulator: unknown, stage: number): unknown;
		}

		export interface userAggregatorLookUp {
			[x: string]: userAggregator;
		}

		export interface userFromFunction {
			(
				dataReference: unknown,
				options: unknown,
				callback: (res: unknown) => void,
				index: unknown,
				query: unknown
			): void;
		}

		export interface userFromFunctionLookUp {
			[x: string]: userFromFunction;
		}

		/**
		 * AlaSQL database object. This is a lightweight implimentation
		 *
		 * @interface database
		 */
		export interface database {
			/**
			 * The database ID.
			 *
			 * @type {string}
			 * @memberof database
			 */
			databaseid: string;

			/**
			 * The collection of tables in the database.
			 *
			 * @type {tableLookUp}
			 * @memberof database
			 */
			tables: tableLookUp;
		}

		/**
		 * AlaSQL table object. This is a lightweight implimentation
		 *
		 * @interface table
		 */
		export interface table {
			/**
			 * The array of data stored in the table which can be queried
			 *
			 * @type {any[]}
			 * @memberof table
			 */
			data: unknown[];
		}

		/**
		 * AlaSQL database dictionary
		 *
		 * @interface databaseLookUp
		 */
		export interface databaseLookUp {
			[databaseName: string]: database;
		}

		/**
		 * AlaSQL table dictionary
		 *
		 * @interface tableLookUp
		 */
		export interface tableLookUp {
			[tableName: string]: table;
		}

		export interface Database {
			new (databaseid?: string): Database;
			databaseid: string;
			dbversion: number;
			tables: {[key: string]: unknown};
			views: {[key: string]: unknown};
			triggers: {[key: string]: unknown};
			indices: {[key: string]: unknown};
			objects: {[key: string]: unknown};
			counter: number;
			sqlCache: {[key: string]: unknown};
			sqlCacheSize: number;
			astCache: {[key: string]: unknown};
			resetSqlCache(): void;
			exec<T = unknown>(sql: string, params?: any, cb?: AlaSQLCallback<T>): T;
			autoval(tablename: string, colname: string, getNext: boolean): unknown;
		}

		export interface AlaSQL {
			options: AlaSQLOptions;
			error: Error;
			<T = unknown>(sql: string, params?: any, cb?: AlaSQLCallback<T>, scope?: unknown): T;
			parse(sql: string): AlaSQLAST;
			compile(sql: string, databaseid?: string): AlaSQLCompiledStatement;
			promise<T = unknown>(sql: string, params?: any): Promise<T>;
			fn: userDefinedFunctionLookUp;
			from: userFromFunctionLookUp;
			aggr: userAggregatorLookUp;
			autoval(tablename: string, colname: string, getNext?: boolean): number;
			yy: AlaSQLNodeClasses;
			utils: AlaSQLUtils;
			setXLSX(xlsxlib: typeof xlsx): void;
			Database: {
				new (databaseid?: string): Database;
			};

			/**
			 * Array of databases in the AlaSQL object.
			 *
			 * @type {databaseLookUp}
			 * @memberof AlaSQL
			 */
			databases: databaseLookUp;

			/**
			 * Equivalent to alasql('USE '+databaseid). This will change the current
			 * database to the one specified. This will update the useid property and
			 * the tables property.
			 *
			 * @param {string} databaseid
			 * @memberof AlaSQL
			 */
			use(databaseid: string): void;

			/**
			 * The current database ID. If no database is selected, this is the
			 * default database ID (called alasql).
			 *
			 * @type {string}
			 * @memberof AlaSQL
			 */
			useid: string;

			/**
			 * Array of the tables in the default database (called alasql). If
			 * the database is changed via a USE statement or the use method, this
			 * becomes the tables in the new database.
			 *
			 * @type {tableLookUp}
			 * @memberof AlaSQL
			 */
			tables: tableLookUp;
		}
	}

	const alasql: alasql.AlaSQL;

	export = alasql;
}
