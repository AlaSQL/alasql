if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
	var fs = require('fs');
	var path = require('path');
}

describe('Test 3318 - the parser nodes are what alasql.d.ts says', function () {
	const yy = alasql.yy;

	function where(condition) {
		return alasql.parse('SELECT * FROM t WHERE ' + condition).statements[0].where.expression;
	}

	it('A) every class and function declared on alasql.yy and alasql.utils exists', function () {
		const types = fs.readFileSync(path.join(__dirname, '..', 'types', 'alasql.d.ts'), 'utf8');
		const members = name => {
			const body = types.split(`export interface ${name} {`)[1].split('\n\t\t}')[0];
			return body.match(/^\t{3}\w+/gm).map(line => line.trim());
		};

		const classes = members('AlaSQLNodeClasses');
		assert.ok(classes.includes('Op'));
		classes.forEach(name => assert.strictEqual(typeof yy[name], 'function', name));

		const utils = members('AlaSQLUtils');
		assert.deepStrictEqual(utils, ['like']);
		utils.forEach(name => assert.strictEqual(typeof alasql.utils[name], 'function', name));
	});

	it('B) ALL, ANY, SOME and ESCAPE are kept on Op', function () {
		assert.strictEqual(where('a > all (1, 2)').allsome, 'ALL');
		assert.strictEqual(where('a = any (1, 2)').allsome, 'ANY');
		assert.strictEqual(where('a = some (1, 2)').allsome, 'SOME');
		assert.ok(where("a LIKE 'b!%' ESCAPE '!'").escape instanceof yy.StringValue);
	});

	it('C) the right side of IN and ANY is an array or a Select', function () {
		['a IN (1, NULL)', 'a NOT IN (1, NULL)', 'a = ANY (1, NULL)'].forEach(function (condition) {
			const right = where(condition).right;
			assert.ok(Array.isArray(right), condition);
			assert.ok(right[0] instanceof yy.NumValue, condition);
			assert.ok(right[1] instanceof yy.NullValue, condition);
		});
		['a IN (SELECT b FROM u)', 'a = ANY (SELECT b FROM u)'].forEach(function (condition) {
			assert.ok(where(condition).right instanceof yy.Select, condition);
		});
	});

	it('D) NULL is a NullValue with an undefined value', function () {
		const right = where('a IS NULL').right;
		assert.ok(right instanceof yy.NullValue);
		assert.strictEqual(right.value, undefined);
	});

	it('E) a tree changed with the node classes compiles', function () {
		const ast = alasql.parse('SELECT * FROM ? WHERE a = 1');
		const where = ast.statements[0].where;
		const b = new yy.Column({columnid: 'b'});
		where.expression = new yy.Op({
			left: where.expression,
			op: 'AND',
			right: new yy.Op({
				left: new yy.Op({left: b, op: 'IN', right: [new yy.NumValue({value: 3})]}),
				op: 'OR',
				right: new yy.Op({left: b, op: 'IS', right: new yy.NullValue()}),
			}),
		});
		const data = [{a: 1, b: 2}, {a: 1, b: 3}, {a: 1}, {a: 2, b: 3}];
		assert.deepStrictEqual(ast.compile('alasql')([data]), [{a: 1, b: 3}, {a: 1}]);
	});

	it('F) alasql.utils.like(pattern, value, escape)', function () {
		assert.strictEqual(alasql.utils.like('a!%', 'a%', '!'), true);
		assert.strictEqual(alasql.utils.like('a!%', 'ab', '!'), false);
		assert.strictEqual(alasql.utils.like('a', null), false);
	});
});
