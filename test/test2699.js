if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '2699'; // Use the ID of the issue being fixed by this PR

/*
	Every expected value in this file was recorded on main before the modifiers became a table
	of functions and the INTO targets plain functions (the commit before the one that added
	this file). They pin what 4.x gives, also where that is not what one would expect.
*/
describe(`Test ${testId} - modifiers and INTO targets read the finished result`, function () {
	const rows = () => [
		{id: 2, name: 'b;c', d: {s: 1, p: {q: 7}}},
		{id: 1, name: 'a "q"', d: {s: 'x', p: {q: 8}}},
		{id: 3, name: null, d: {s: 1, p: {q: 9}}},
	];

	before(function () {
		alasql('CREATE DATABASE test' + testId + '; USE test' + testId);
		alasql.into.T2699 = function (filename, opts, data, columns, cb) {
			let res = data;
			if (cb) res = cb(res);
			return res;
		};
	});

	beforeEach(function () {
		alasql('DROP TABLE IF EXISTS src; DROP TABLE IF EXISTS plain; DROP TABLE IF EXISTS typed');
		alasql('CREATE TABLE src; CREATE TABLE plain; CREATE TABLE typed (id STRING, name STRING)');
		alasql.tables.src.data = rows();
		alasql.vars = {};
	});

	after(function () {
		delete alasql.into.T2699;
		alasql('DROP DATABASE test' + testId);
	});

	const show = v =>
		v === undefined ? 'U' : JSON.stringify(v, (k, x) => (x === undefined ? 'U' : x));

	// What a statement returns, what its callback gets, and what it leaves in its targets
	const run = (sql, source, withCallback) => {
		const out = ['kept'];
		const params = [];
		const marks = (sql.match(/\?/g) || []).length;
		for (let i = 0; i < marks; i++) params.push(/INTO \?/.test(sql) && i === 0 ? out : source());
		let got = 'no callback';
		const returned = withCallback
			? alasql(sql, params, v => {
					got = show(v);
				})
			: alasql(sql, params);
		return [
			show(returned),
			got,
			show(out),
			show(params.out),
			show(alasql.vars.v),
			show(alasql.tables.plain.data),
			show(alasql.tables.typed.data),
		].join(' | ');
	};

	const check = (cases, source = rows) =>
		cases.forEach(([sql, expected, expectedWithCallback]) => {
			assert.strictEqual(run(sql, source, false), expected, sql);
			beforeEachTarget();
			assert.strictEqual(run(sql, source, true), expectedWithCallback, sql + ' with a callback');
			beforeEachTarget();
		});
	const beforeEachTarget = () => {
		alasql.tables.plain.data = [];
		alasql.tables.typed.data = [];
		alasql.vars = {};
	};

	it('A) INTO OBJECT() gives the rows, with an arrow column without alias as nested objects', function () {
		check([
			[
				'SELECT id, name INTO OBJECT() FROM ?',
				'[{"id":2,"name":"b;c"},{"id":1,"name":"a \\"q\\""},{"id":3,"name":null}] | no callback | ["kept"] | U | U | [] | []',
				'[{"id":2,"name":"b;c"},{"id":1,"name":"a \\"q\\""},{"id":3,"name":null}] | [{"id":2,"name":"b;c"},{"id":1,"name":"a \\"q\\""},{"id":3,"name":null}] | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT id, d->s INTO OBJECT() FROM ?',
				'[{"id":2,"d":{"s":1}},{"id":1,"d":{"s":"x"}},{"id":3,"d":{"s":1}}] | no callback | ["kept"] | U | U | [] | []',
				'[{"id":2,"d":{"s":1}},{"id":1,"d":{"s":"x"}},{"id":3,"d":{"s":1}}] | [{"id":2,"d":{"s":1}},{"id":1,"d":{"s":"x"}},{"id":3,"d":{"s":1}}] | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT d->s, d->p->q, id INTO OBJECT() FROM ?',
				'[{"id":2,"d":{"s":1,"p":{"q":7}}},{"id":1,"d":{"s":"x","p":{"q":8}}},{"id":3,"d":{"s":1,"p":{"q":9}}}] | no callback | ["kept"] | U | U | [] | []',
				'[{"id":2,"d":{"s":1,"p":{"q":7}}},{"id":1,"d":{"s":"x","p":{"q":8}}},{"id":3,"d":{"s":1,"p":{"q":9}}}] | [{"id":2,"d":{"s":1,"p":{"q":7}}},{"id":1,"d":{"s":"x","p":{"q":8}}},{"id":3,"d":{"s":1,"p":{"q":9}}}] | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT d->s AS x, id INTO OBJECT() FROM ?',
				'[{"x":1,"id":2},{"x":"x","id":1},{"x":1,"id":3}] | no callback | ["kept"] | U | U | [] | []',
				'[{"x":1,"id":2},{"x":"x","id":1},{"x":1,"id":3}] | [{"x":1,"id":2},{"x":"x","id":1},{"x":1,"id":3}] | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT id, d->s INTO OBJECT() FROM src ORDER BY id',
				'[{"id":1,"d":{"s":"x"}},{"id":2,"d":{"s":1}},{"id":3,"d":{"s":1}}] | no callback | ["kept"] | U | U | [] | []',
				'[{"id":1,"d":{"s":"x"}},{"id":2,"d":{"s":1}},{"id":3,"d":{"s":1}}] | [{"id":1,"d":{"s":"x"}},{"id":2,"d":{"s":1}},{"id":3,"d":{"s":1}}] | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT DISTINCT d->s INTO OBJECT() FROM ?',
				'[{"d":{"s":1}},{"d":{"s":"x"}}] | no callback | ["kept"] | U | U | [] | []',
				'[{"d":{"s":1}},{"d":{"s":"x"}}] | [{"d":{"s":1}},{"d":{"s":"x"}}] | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT id INTO OBJECT() FROM ? WHERE id > 9',
				'[] | no callback | ["kept"] | U | U | [] | []',
				'[] | [] | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT VALUE d->s INTO OBJECT() FROM ?',
				'{"s":1} | no callback | ["kept"] | U | U | [] | []',
				'{"s":1} | {"s":1} | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT 1 AS a INTO OBJECT()',
				'[{"a":1}] | no callback | ["kept"] | U | U | [] | []',
				'[{"a":1}] | [{"a":1}] | ["kept"] | U | U | [] | []',
			],
		]);
	});

	it('B) INTO JSON(), CSV() and TXT() without a file name give the text', function () {
		check([
			[
				'SELECT id, name INTO JSON() FROM ?',
				'"[{\\"id\\":2,\\"name\\":\\"b;c\\"},{\\"id\\":1,\\"name\\":\\"a \\\\\\"q\\\\\\"\\"},{\\"id\\":3,\\"name\\":null}]" | no callback | ["kept"] | U | U | [] | []',
				'"[{\\"id\\":2,\\"name\\":\\"b;c\\"},{\\"id\\":1,\\"name\\":\\"a \\\\\\"q\\\\\\"\\"},{\\"id\\":3,\\"name\\":null}]" | "[{\\"id\\":2,\\"name\\":\\"b;c\\"},{\\"id\\":1,\\"name\\":\\"a \\\\\\"q\\\\\\"\\"},{\\"id\\":3,\\"name\\":null}]" | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT id, name INTO CSV() FROM ?',
				'"\ufeff\\"id\\";\\"name\\"\\r\\n2;\\"b;c\\"\\r\\n1;\\"a \\"\\"q\\"\\"\\"\\r\\n3;\\"null\\"\\r\\n" | no callback | ["kept"] | U | U | [] | []',
				'"\ufeff\\"id\\";\\"name\\"\\r\\n2;\\"b;c\\"\\r\\n1;\\"a \\"\\"q\\"\\"\\"\\r\\n3;\\"null\\"\\r\\n" | "\ufeff\\"id\\";\\"name\\"\\r\\n2;\\"b;c\\"\\r\\n1;\\"a \\"\\"q\\"\\"\\"\\r\\n3;\\"null\\"\\r\\n" | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT id, name INTO CSV({headers:false}) FROM ?',
				'"2;\\"b;c\\"\\r\\n1;\\"a \\"\\"q\\"\\"\\"\\r\\n3;\\"null\\"\\r\\n" | no callback | ["kept"] | U | U | [] | []',
				'"2;\\"b;c\\"\\r\\n1;\\"a \\"\\"q\\"\\"\\"\\r\\n3;\\"null\\"\\r\\n" | "2;\\"b;c\\"\\r\\n1;\\"a \\"\\"q\\"\\"\\"\\r\\n3;\\"null\\"\\r\\n" | ["kept"] | U | U | [] | []',
			],
			[
				"SELECT id, name INTO CSV({separator:',', quote:''}) FROM src",
				'"\ufeffid,name\\r\\n2,b;c\\r\\n1,a \\"q\\"\\r\\n3,null\\r\\n" | no callback | ["kept"] | U | U | [] | []',
				'"\ufeffid,name\\r\\n2,b;c\\r\\n1,a \\"q\\"\\r\\n3,null\\r\\n" | "\ufeffid,name\\r\\n2,b;c\\r\\n1,a \\"q\\"\\r\\n3,null\\r\\n" | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT name, id INTO TXT() FROM ?',
				'"b;c\\na \\"q\\"\\n" | no callback | ["kept"] | U | U | [] | []',
				'"b;c\\na \\"q\\"\\n" | "b;c\\na \\"q\\"\\n" | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT id, name INTO TAB({headers:false}) FROM ?',
				'"2;\\"b;c\\"\\r\\n1;\\"a \\"\\"q\\"\\"\\"\\r\\n3;\\"null\\"\\r\\n" | no callback | ["kept"] | U | U | [] | []',
				'"2;\\"b;c\\"\\r\\n1;\\"a \\"\\"q\\"\\"\\"\\r\\n3;\\"null\\"\\r\\n" | "2;\\"b;c\\"\\r\\n1;\\"a \\"\\"q\\"\\"\\"\\r\\n3;\\"null\\"\\r\\n" | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT id INTO CSV() FROM ? WHERE id > 9',
				'"\ufeff\\"id\\"\\r\\n" | no callback | ["kept"] | U | U | [] | []',
				'"\ufeff\\"id\\"\\r\\n" | "\ufeff\\"id\\"\\r\\n" | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT id INTO TXT() FROM ? WHERE id > 9',
				'"" | no callback | ["kept"] | U | U | [] | []',
				'"" | "" | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT id INTO JSON() FROM ? WHERE id > 9',
				'"[]" | no callback | ["kept"] | U | U | [] | []',
				'"[]" | "[]" | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT * INTO CSV({headers:false}) FROM ?',
				'"2;\\"b;c\\";\\"[object Object]\\"\\r\\n1;\\"a \\"\\"q\\"\\"\\";\\"[object Object]\\"\\r\\n3;\\"null\\";\\"[object Object]\\"\\r\\n" | no callback | ["kept"] | U | U | [] | []',
				'"2;\\"b;c\\";\\"[object Object]\\"\\r\\n1;\\"a \\"\\"q\\"\\"\\";\\"[object Object]\\"\\r\\n3;\\"null\\";\\"[object Object]\\"\\r\\n" | "2;\\"b;c\\";\\"[object Object]\\"\\r\\n1;\\"a \\"\\"q\\"\\"\\";\\"[object Object]\\"\\r\\n3;\\"null\\";\\"[object Object]\\"\\r\\n" | ["kept"] | U | U | [] | []',
			],
		]);
	});

	it('C) INTO a table gives the number of rows and converts to the types of the table', function () {
		check([
			[
				'SELECT id, name INTO plain FROM ?',
				'3 | no callback | ["kept"] | U | U | [{"id":2,"name":"b;c"},{"id":1,"name":"a \\"q\\""},{"id":3,"name":null}] | []',
				'3 | 3 | ["kept"] | U | U | [{"id":2,"name":"b;c"},{"id":1,"name":"a \\"q\\""},{"id":3,"name":null}] | []',
			],
			[
				'SELECT id, name INTO typed FROM ?',
				'3 | no callback | ["kept"] | U | U | [] | [{"id":"2","name":"b;c"},{"id":"1","name":"a \\"q\\""},{"id":"3","name":null}]',
				'3 | 3 | ["kept"] | U | U | [] | [{"id":"2","name":"b;c"},{"id":"1","name":"a \\"q\\""},{"id":"3","name":null}]',
			],
			[
				'SELECT id, name INTO typed FROM src WHERE id < 3',
				'2 | no callback | ["kept"] | U | U | [] | [{"id":"2","name":"b;c"},{"id":"1","name":"a \\"q\\""}]',
				'2 | 2 | ["kept"] | U | U | [] | [{"id":"2","name":"b;c"},{"id":"1","name":"a \\"q\\""}]',
			],
			[
				'SELECT id INTO plain FROM ? WHERE id > 9',
				'0 | no callback | ["kept"] | U | U | [] | []',
				'0 | 0 | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT id + 1 AS id, id AS extra INTO typed FROM ? ORDER BY id',
				'3 | no callback | ["kept"] | U | U | [] | [{"id":"2","extra":1},{"id":"3","extra":2},{"id":"4","extra":3}]',
				'3 | 3 | ["kept"] | U | U | [] | [{"id":"2","extra":1},{"id":"3","extra":2},{"id":"4","extra":3}]',
			],
		]);
	});

	it('D) INTO ? adds the rows to the list, INTO $name and INTO @variable put the list there', function () {
		check([
			[
				'SELECT id INTO ? FROM ?',
				'3 | no callback | ["kept",{"id":2},{"id":1},{"id":3}] | U | U | [] | []',
				'3 | 3 | ["kept",{"id":2},{"id":1},{"id":3}] | U | U | [] | []',
			],
			[
				'SELECT id, name INTO ? FROM src ORDER BY id',
				'3 | no callback | ["kept",{"id":1,"name":"a \\"q\\""},{"id":2,"name":"b;c"},{"id":3,"name":null}] | U | U | [] | []',
				'3 | 3 | ["kept",{"id":1,"name":"a \\"q\\""},{"id":2,"name":"b;c"},{"id":3,"name":null}] | U | U | [] | []',
			],
			[
				'SELECT id INTO ? FROM ? WHERE id > 9',
				'0 | no callback | ["kept"] | U | U | [] | []',
				'0 | 0 | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT id INTO $out FROM ?',
				'3 | no callback | ["kept"] | [{"id":2},{"id":1},{"id":3}] | U | [] | []',
				'3 | 3 | ["kept"] | [{"id":2},{"id":1},{"id":3}] | U | [] | []',
			],
			[
				'SELECT id INTO $out FROM ? WHERE id > 9',
				'0 | no callback | ["kept"] | [] | U | [] | []',
				'0 | 0 | ["kept"] | [] | U | [] | []',
			],
			[
				'SELECT id INTO @v FROM ?',
				'3 | no callback | ["kept"] | U | [{"id":2},{"id":1},{"id":3}] | [] | []',
				'3 | 3 | ["kept"] | U | [{"id":2},{"id":1},{"id":3}] | [] | []',
			],
			[
				'SELECT id, name INTO @v FROM src ORDER BY id DESC',
				'3 | no callback | ["kept"] | U | [{"id":3,"name":null},{"id":2,"name":"b;c"},{"id":1,"name":"a \\"q\\""}] | [] | []',
				'3 | 3 | ["kept"] | U | [{"id":3,"name":null},{"id":2,"name":"b;c"},{"id":1,"name":"a \\"q\\""}] | [] | []',
			],
			[
				'SELECT id INTO @v FROM ? WHERE id > 9',
				'0 | no callback | ["kept"] | U | [] | [] | []',
				'0 | 0 | ["kept"] | U | [] | [] | []',
			],
			[
				'SELECT COUNT(*) AS c INTO @v FROM ?',
				'1 | no callback | ["kept"] | U | [{"c":3}] | [] | []',
				'1 | 1 | ["kept"] | U | [{"c":3}] | [] | []',
			],
		]);
	});

	it('E) An INTO function of the user: a list is returned as it is, with and without a FROM', function () {
		check([
			[
				'SELECT id INTO T2699() FROM ?',
				'[{"id":2},{"id":1},{"id":3}] | no callback | ["kept"] | U | U | [] | []',
				'[{"id":2},{"id":1},{"id":3}] | [{"id":2},{"id":1},{"id":3}] | ["kept"] | U | U | [] | []',
			],
			[
				"SELECT id INTO T2699('f', {k:1}) FROM src",
				'[{"id":2},{"id":1},{"id":3}] | no callback | ["kept"] | U | U | [] | []',
				'[{"id":2},{"id":1},{"id":3}] | [{"id":2},{"id":1},{"id":3}] | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT 1 AS a INTO T2699()',
				'[{"a":1}] | no callback | ["kept"] | U | U | [] | []',
				'[{"a":1}] | [{"a":1}] | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT VALUE id INTO T2699() FROM ?',
				'2 | no callback | ["kept"] | U | U | [] | []',
				'2 | 2 | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT RECORDSET id INTO T2699() FROM ?',
				'{"columns":[{"columnid":"id"}],"data":[{"id":2},{"id":1},{"id":3}]} | no callback | ["kept"] | U | U | [] | []',
				'{"columns":[{"columnid":"id"}],"data":[{"id":2},{"id":1},{"id":3}]} | {"columns":[{"columnid":"id"}],"data":[{"id":2},{"id":1},{"id":3}]} | ["kept"] | U | U | [] | []',
			],
		]);
	});

	it('F) Every modifier over a table', function () {
		check([
			[
				'SELECT VALUE id, name FROM src',
				'2 | no callback | ["kept"] | U | U | [] | []',
				'2 | 2 | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT ROW id, name FROM src',
				'[2,"b;c"] | no callback | ["kept"] | U | U | [] | []',
				'[2,"b;c"] | [2,"b;c"] | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT COLUMN id, name FROM src',
				'[2,1,3] | no callback | ["kept"] | U | U | [] | []',
				'[2,1,3] | [2,1,3] | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT COLUMN DISTINCT d->s FROM src',
				'[1,"x"] | no callback | ["kept"] | U | U | [] | []',
				'[1,"x"] | [1,"x"] | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT MATRIX id, name FROM src',
				'[[2,"b;c"],[1,"a \\"q\\""],[3,null]] | no callback | ["kept"] | U | U | [] | []',
				'[[2,"b;c"],[1,"a \\"q\\""],[3,null]] | [[2,"b;c"],[1,"a \\"q\\""],[3,null]] | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT INDEX id, name FROM src',
				'{"1":"a \\"q\\"","2":"b;c","3":null} | no callback | ["kept"] | U | U | [] | []',
				'{"1":"a \\"q\\"","2":"b;c","3":null} | {"1":"a \\"q\\"","2":"b;c","3":null} | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT RECORDSET id, name FROM src',
				'{"columns":[{"columnid":"id"},{"columnid":"name"}],"data":[{"id":2,"name":"b;c"},{"id":1,"name":"a \\"q\\""},{"id":3,"name":null}]} | no callback | ["kept"] | U | U | [] | []',
				'{"columns":[{"columnid":"id"},{"columnid":"name"}],"data":[{"id":2,"name":"b;c"},{"id":1,"name":"a \\"q\\""},{"id":3,"name":null}]} | {"columns":[{"columnid":"id"},{"columnid":"name"}],"data":[{"id":2,"name":"b;c"},{"id":1,"name":"a \\"q\\""},{"id":3,"name":null}]} | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT TEXTSTRING name, id FROM src',
				'"b;c\\na \\"q\\"\\n" | no callback | ["kept"] | U | U | [] | []',
				'"b;c\\na \\"q\\"\\n" | "b;c\\na \\"q\\"\\n" | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT RECORDSET * FROM src',
				'{"columns":[{"columnid":"id"},{"columnid":"name"},{"columnid":"d"}],"data":[{"id":2,"name":"b;c","d":{"s":1,"p":{"q":7}}},{"id":1,"name":"a \\"q\\"","d":{"s":"x","p":{"q":8}}},{"id":3,"name":null,"d":{"s":1,"p":{"q":9}}}]} | no callback | ["kept"] | U | U | [] | []',
				'{"columns":[{"columnid":"id"},{"columnid":"name"},{"columnid":"d"}],"data":[{"id":2,"name":"b;c","d":{"s":1,"p":{"q":7}}},{"id":1,"name":"a \\"q\\"","d":{"s":"x","p":{"q":8}}},{"id":3,"name":null,"d":{"s":1,"p":{"q":9}}}]} | {"columns":[{"columnid":"id"},{"columnid":"name"},{"columnid":"d"}],"data":[{"id":2,"name":"b;c","d":{"s":1,"p":{"q":7}}},{"id":1,"name":"a \\"q\\"","d":{"s":"x","p":{"q":8}}},{"id":3,"name":null,"d":{"s":1,"p":{"q":9}}}]} | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT VALUE COUNT(*) FROM src',
				'3 | no callback | ["kept"] | U | U | [] | []',
				'3 | 3 | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT MATRIX * FROM src ORDER BY id',
				'[[1,"a \\"q\\"",{"s":"x","p":{"q":8}}],[2,"b;c",{"s":1,"p":{"q":7}}],[3,null,{"s":1,"p":{"q":9}}]] | no callback | ["kept"] | U | U | [] | []',
				'[[1,"a \\"q\\"",{"s":"x","p":{"q":8}}],[2,"b;c",{"s":1,"p":{"q":7}}],[3,null,{"s":1,"p":{"q":9}}]] | [[1,"a \\"q\\"",{"s":"x","p":{"q":8}}],[2,"b;c",{"s":1,"p":{"q":7}}],[3,null,{"s":1,"p":{"q":9}}]] | ["kept"] | U | U | [] | []',
			],
		]);
	});

	it('G) Every modifier over ?', function () {
		check([
			[
				'SELECT VALUE id, name FROM ?',
				'2 | no callback | ["kept"] | U | U | [] | []',
				'2 | 2 | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT ROW id, name FROM ?',
				'[2,"b;c"] | no callback | ["kept"] | U | U | [] | []',
				'[2,"b;c"] | [2,"b;c"] | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT COLUMN id, name FROM ?',
				'[2,1,3] | no callback | ["kept"] | U | U | [] | []',
				'[2,1,3] | [2,1,3] | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT COLUMN DISTINCT d->s FROM ?',
				'[1,"x"] | no callback | ["kept"] | U | U | [] | []',
				'[1,"x"] | [1,"x"] | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT MATRIX id, name FROM ?',
				'[[2,"b;c"],[1,"a \\"q\\""],[3,null]] | no callback | ["kept"] | U | U | [] | []',
				'[[2,"b;c"],[1,"a \\"q\\""],[3,null]] | [[2,"b;c"],[1,"a \\"q\\""],[3,null]] | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT INDEX id, name FROM ?',
				'{"1":"a \\"q\\"","2":"b;c","3":null} | no callback | ["kept"] | U | U | [] | []',
				'{"1":"a \\"q\\"","2":"b;c","3":null} | {"1":"a \\"q\\"","2":"b;c","3":null} | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT RECORDSET id, name FROM ?',
				'{"columns":[{"columnid":"id"},{"columnid":"name"}],"data":[{"id":2,"name":"b;c"},{"id":1,"name":"a \\"q\\""},{"id":3,"name":null}]} | no callback | ["kept"] | U | U | [] | []',
				'{"columns":[{"columnid":"id"},{"columnid":"name"}],"data":[{"id":2,"name":"b;c"},{"id":1,"name":"a \\"q\\""},{"id":3,"name":null}]} | {"columns":[{"columnid":"id"},{"columnid":"name"}],"data":[{"id":2,"name":"b;c"},{"id":1,"name":"a \\"q\\""},{"id":3,"name":null}]} | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT TEXTSTRING name, id FROM ?',
				'"b;c\\na \\"q\\"\\n" | no callback | ["kept"] | U | U | [] | []',
				'"b;c\\na \\"q\\"\\n" | "b;c\\na \\"q\\"\\n" | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT RECORDSET * FROM ?',
				'{"columns":[{"columnid":"id"},{"columnid":"name"},{"columnid":"d"}],"data":[{"id":2,"name":"b;c","d":{"s":1,"p":{"q":7}}},{"id":1,"name":"a \\"q\\"","d":{"s":"x","p":{"q":8}}},{"id":3,"name":null,"d":{"s":1,"p":{"q":9}}}]} | no callback | ["kept"] | U | U | [] | []',
				'{"columns":[{"columnid":"id"},{"columnid":"name"},{"columnid":"d"}],"data":[{"id":2,"name":"b;c","d":{"s":1,"p":{"q":7}}},{"id":1,"name":"a \\"q\\"","d":{"s":"x","p":{"q":8}}},{"id":3,"name":null,"d":{"s":1,"p":{"q":9}}}]} | {"columns":[{"columnid":"id"},{"columnid":"name"},{"columnid":"d"}],"data":[{"id":2,"name":"b;c","d":{"s":1,"p":{"q":7}}},{"id":1,"name":"a \\"q\\"","d":{"s":"x","p":{"q":8}}},{"id":3,"name":null,"d":{"s":1,"p":{"q":9}}}]} | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT VALUE * FROM ?',
				'2 | no callback | ["kept"] | U | U | [] | []',
				'2 | 2 | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT ROW * FROM ?',
				'[2,"b;c",{"s":1,"p":{"q":7}}] | no callback | ["kept"] | U | U | [] | []',
				'[2,"b;c",{"s":1,"p":{"q":7}}] | [2,"b;c",{"s":1,"p":{"q":7}}] | ["kept"] | U | U | [] | []',
			],
			[
				'SELECT INDEX * FROM ?',
				'{"1":"a \\"q\\"","2":"b;c","3":null} | no callback | ["kept"] | U | U | [] | []',
				'{"1":"a \\"q\\"","2":"b;c","3":null} | {"1":"a \\"q\\"","2":"b;c","3":null} | ["kept"] | U | U | [] | []',
			],
		]);
	});

	it('H) Every modifier over an empty result', function () {
		check(
			[
				[
					'SELECT VALUE id, name FROM ?',
					'U | no callback | ["kept"] | U | U | [] | []',
					'U | U | ["kept"] | U | U | [] | []',
				],
				[
					'SELECT ROW id, name FROM ?',
					'U | no callback | ["kept"] | U | U | [] | []',
					'U | U | ["kept"] | U | U | [] | []',
				],
				[
					'SELECT COLUMN id, name FROM ?',
					'[] | no callback | ["kept"] | U | U | [] | []',
					'[] | [] | ["kept"] | U | U | [] | []',
				],
				[
					'SELECT MATRIX id, name FROM ?',
					'U | no callback | ["kept"] | U | U | [] | []',
					'U | U | ["kept"] | U | U | [] | []',
				],
				[
					'SELECT INDEX id, name FROM ?',
					'U | no callback | ["kept"] | U | U | [] | []',
					'U | U | ["kept"] | U | U | [] | []',
				],
				[
					'SELECT RECORDSET id, name FROM ?',
					'{"columns":[{"columnid":"id"},{"columnid":"name"}],"data":[]} | no callback | ["kept"] | U | U | [] | []',
					'{"columns":[{"columnid":"id"},{"columnid":"name"}],"data":[]} | {"columns":[{"columnid":"id"},{"columnid":"name"}],"data":[]} | ["kept"] | U | U | [] | []',
				],
				[
					'SELECT TEXTSTRING name, id FROM ?',
					'U | no callback | ["kept"] | U | U | [] | []',
					'U | U | ["kept"] | U | U | [] | []',
				],
				[
					'SELECT RECORDSET * FROM ?',
					'{"columns":[],"data":[]} | no callback | ["kept"] | U | U | [] | []',
					'{"columns":[],"data":[]} | {"columns":[],"data":[]} | ["kept"] | U | U | [] | []',
				],
				[
					'SELECT VALUE * FROM ?',
					'U | no callback | ["kept"] | U | U | [] | []',
					'U | U | ["kept"] | U | U | [] | []',
				],
				[
					'SELECT MATRIX * FROM ?',
					'U | no callback | ["kept"] | U | U | [] | []',
					'U | U | ["kept"] | U | U | [] | []',
				],
				[
					'SELECT RECORDSET id, name FROM src WHERE id > 9',
					'{"columns":[{"columnid":"id"},{"columnid":"name"}],"data":[]} | no callback | ["kept"] | U | U | [] | []',
					'{"columns":[{"columnid":"id"},{"columnid":"name"}],"data":[]} | {"columns":[{"columnid":"id"},{"columnid":"name"}],"data":[]} | ["kept"] | U | U | [] | []',
				],
				[
					'SELECT VALUE COUNT(*) FROM ?',
					'0 | no callback | ["kept"] | U | U | [] | []',
					'0 | 0 | ["kept"] | U | U | [] | []',
				],
			],
			() => []
		);
	});

	it('I) The modifier of alasql.options.modifier, and one that does not exist', function () {
		const withOption = (modifier, sql) => {
			alasql.options.modifier = modifier;
			try {
				return show(alasql(sql, [rows()]));
			} finally {
				alasql.options.modifier = undefined;
			}
		};
		const sql = 'SELECT id, name FROM ? ORDER BY id';
		assert.strictEqual(withOption('VALUE', sql), '1');
		assert.strictEqual(withOption('ROW', sql), '[1,"a \\"q\\""]');
		assert.strictEqual(withOption('COLUMN', sql), '[1,2,3]');
		assert.strictEqual(withOption('MATRIX', sql), '[[1,"a \\"q\\""],[2,"b;c"],[3,null]]');
		assert.strictEqual(withOption('INDEX', sql), '{"1":"a \\"q\\"","2":"b;c","3":null}');
		assert.strictEqual(
			withOption('RECORDSET', sql),
			'{"columns":[{"columnid":"id"},{"columnid":"name"}],"data":[{"id":1,"name":"a \\"q\\""},{"id":2,"name":"b;c"},{"id":3,"name":null}]}'
		);
		assert.strictEqual(withOption('TEXTSTRING', sql), '"1\\n2\\n3"');
		assert.strictEqual(
			withOption('NOSUCH', sql),
			'[{"id":1,"name":"a \\"q\\""},{"id":2,"name":"b;c"},{"id":3,"name":null}]'
		);
		assert.strictEqual(
			withOption('toString', sql),
			'[{"id":1,"name":"a \\"q\\""},{"id":2,"name":"b;c"},{"id":3,"name":null}]'
		);
		// the modifier of the statement comes first
		assert.strictEqual(withOption('VALUE', 'SELECT COLUMN id, name FROM ? ORDER BY id'), '[1,2,3]');
	});
});
