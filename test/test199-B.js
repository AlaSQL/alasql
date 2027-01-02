if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '199'; // Use the ID of the issue being fixed by this PR

describe(`Test ${testId}-B - INTO gets every column of SELECT *, expression`, function () {
	const rows = () => [
		{a: 1, b: 2},
		{a: 3, b: 4},
	];
	const sales = () => [
		{grp: 'x', qtr: 'Q1', amt: 1},
		{grp: 'x', qtr: 'Q2', amt: 2},
		{grp: 'y', qtr: 'Q1', amt: 3},
		{grp: 'y', qtr: 'Q2', amt: 4},
	];
	const csv = 'INTO CSV({headers:true, utf8Bom:false})';
	const sql = 'INTO SQL({tableid:"one"})';

	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
		alasql('create table declared (a int, b int)');
		alasql('insert into declared values (1,2),(3,4)');
		alasql('create table sales (grp string, qtr string, amt int)');
		alasql.tables.sales.data = sales();
		alasql('create table dst');
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	it('A) SELECT *, expression FROM ?', function () {
		var res = alasql(`SELECT *, a+b AS t ${csv} FROM ?`, [rows()]);
		assert.strictEqual(res, '"t";"a";"b"\r\n3;1;2\r\n7;3;4\r\n');

		res = alasql(`SELECT *, a+b AS t ${sql} FROM ?`, [rows()]);
		assert.strictEqual(
			res,
			'INSERT INTO one(t,a,b) VALUES (3,1,2);\nINSERT INTO one(t,a,b) VALUES (7,3,4);\n'
		);
	});

	it('B) The columns are those of RECORDSET', function () {
		var res = alasql('SELECT RECORDSET *, a+b AS t FROM ?', [rows()]);
		assert.deepStrictEqual(
			res.columns.map(col => col.columnid),
			['t', 'a', 'b']
		);
	});

	it('C) A declared table keeps the order of the select list', function () {
		var res = alasql(`SELECT *, a+b AS t ${csv} FROM declared`);
		assert.strictEqual(res, '"a";"b";"t"\r\n1;2;3\r\n3;4;7\r\n');

		res = alasql(`SELECT *, a+b AS t ${sql} FROM declared`);
		assert.strictEqual(
			res,
			'INSERT INTO one(a,b,t) VALUES (1,2,3);\nINSERT INTO one(a,b,t) VALUES (3,4,7);\n'
		);
	});

	it('D) SELECT * alone still takes the columns of the first row', function () {
		var res = alasql(`SELECT * ${csv} FROM ?`, [
			[
				{b: 1, a: 2},
				{c: 3, a: 5, b: 4},
			],
		]);
		assert.strictEqual(res, '"b";"a"\r\n1;2\r\n4;5\r\n');
	});

	it('E) PIVOT', function () {
		var res = alasql(`SELECT * ${csv} FROM ? PIVOT (SUM(amt) FOR qtr)`, [sales()]);
		assert.strictEqual(res, '"Q1";"Q2";"grp"\r\n1;2;"x"\r\n3;4;"y"\r\n');

		res = alasql(`SELECT * ${sql} FROM ? PIVOT (SUM(amt) FOR qtr)`, [sales()]);
		assert.strictEqual(
			res,
			"INSERT INTO one(Q1,Q2,grp) VALUES (1,2,'x');\nINSERT INTO one(Q1,Q2,grp) VALUES (3,4,'y');\n"
		);

		res = alasql(`SELECT * ${csv} FROM sales PIVOT (SUM(amt) FOR qtr)`);
		assert.strictEqual(res, '"grp";"Q1";"Q2"\r\n"x";1;2\r\n"y";3;4\r\n');
	});

	it('F) An empty result has the columns known without rows', function () {
		var res = alasql(`SELECT *, a+b AS t ${csv} FROM ?`, [[]]);
		assert.strictEqual(res, '"t"\r\n');

		res = alasql(`SELECT *, a+b AS t ${sql} FROM ?`, [[]]);
		assert.strictEqual(res, '');

		res = alasql(`SELECT *, a+b AS t ${csv} FROM declared WHERE a > 9`);
		assert.strictEqual(res, '"a";"b";"t"\r\n');

		res = alasql(`SELECT * ${csv} FROM ? PIVOT (SUM(amt) FOR qtr)`, [[]]);
		assert.strictEqual(res, '""\r\n');
	});

	it('G) INTO a table', function () {
		var res = alasql('SELECT *, a+b AS t INTO dst FROM ?', [rows()]);
		assert.strictEqual(res, 2);
		assert.deepStrictEqual(alasql('SELECT * FROM dst'), [
			{t: 3, a: 1, b: 2},
			{t: 7, a: 3, b: 4},
		]);
	});
});
