if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 3366 - compiling writes to an array parameter', function () {
	it('4.x sees columns added directly to a table by JavaScript', function () {
		alasql('CREATE TABLE t3366 (a INT); INSERT INTO t3366 VALUES (1)');
		try {
			const insert = alasql.compile('INSERT INTO ? SELECT * FROM t3366');
			insert([[]]);
			alasql.tables.t3366.columns.push({columnid: 'b'});
			alasql.tables.t3366.data[0].b = 2;
			const rows = [];
			insert([rows]);
			assert.deepStrictEqual(rows, [{a: 1, b: 2}]);
		} finally {
			alasql('DROP TABLE t3366');
		}
	});

	if (typeof exports !== 'object') return;
	const {internal, withRules} = require('./lib/rules');

	const cases = [
		['UPDATE ? SET a = (SELECT MAX(a) FROM src3366)', 2, [{a: 3}, {a: 3}]],
		['DELETE FROM ? WHERE a IN (SELECT a FROM src3366)', 1, [{a: 0}]],
		['INSERT INTO ? SELECT * FROM src3366', 1, [{a: 3}, {a: 0}, {a: 3}]],
	];

	for (const [sql, count, expected] of cases) {
		for (const compiled of [false, true]) {
			it(sql + (compiled ? ' compiled' : ' from text'), function () {
				withRules({arrayWrite: 'cached'}, function (db) {
					db('CREATE TABLE src3366 (a INT); INSERT INTO src3366 VALUES (3)');
					const valueof = db.options.valueof;
					const table = internal.bind.table;
					let bindings = 0;
					// Each compile binds the target parameter once, independently of the source table.
					internal.bind.table = function (target, databaseid) {
						if (target instanceof db.yy.ParamValue) bindings++;
						return table(target, databaseid);
					};
					try {
						const run = compiled ? db.compile(sql) : (params, cb) => db(sql, params, cb);
						function check(n, after = expected) {
							const rows = [{a: 3}, {a: 0}];
							assert.deepStrictEqual([run([rows]), rows, bindings], [count, after, n]);
						}
						check(1);
						check(1);
						db.options.valueof = !valueof;
						check(2);
						check(2);
						db('ALTER TABLE src3366 ADD COLUMN b INT; UPDATE src3366 SET b = 4');
						check(3, sql.startsWith('INSERT') ? [{a: 3}, {a: 0}, {a: 3, b: 4}] : expected);
						db('DROP TABLE src3366');
						const errors = [];
						run([[]], (result, err) => errors.push([result, err.message]));
						assert.deepStrictEqual(errors, [[null, 'Table does not exist: src3366']]);
						assert.throws(() => run([[]]), /Table does not exist: src3366/);
					} finally {
						internal.bind.table = table;
						db.options.valueof = valueof;
						db('DROP TABLE IF EXISTS src3366');
					}
				});
			});
		}
	}
});
