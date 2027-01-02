if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

describe('Test 2654 - INSERT OR IGNORE', function () {
	before(function () {
		alasql('CREATE DATABASE test2654; USE test2654');
		alasql('CREATE TABLE incoming (id INT, payload INT)');
		alasql('INSERT INTO incoming VALUES (1, 99), (2, 20)');
	});

	after(function () {
		alasql('DROP DATABASE test2654');
	});

	for (const [table, constraint] of [
		['pk_target', 'PRIMARY KEY'],
		['unique_target', 'UNIQUE'],
	]) {
		it(`skips ${constraint} conflicts in all six forms and round-trips`, function () {
			alasql(`CREATE TABLE ${table} (id INT ${constraint}, payload INT)`);
			const forms = [
				'VALUES (1, 99), (2, 20)',
				'(1, 99), (2, 20)',
				'(id, payload) VALUES (1, 99), (2, 20)',
				'(id, payload) (1, 99), (2, 20)',
				'SELECT id, payload FROM incoming',
				'(id, payload) SELECT id, payload FROM incoming',
			];

			for (const form of forms) {
				const sql = `insert or ignore into ${table} ${form.toLowerCase()}`;
				const printed = alasql.parse(sql).statements[0].toString();
				assert.ok(/^INSERT IGNORE INTO /.test(printed));
				const counts = [sql, printed].map(statement => {
					alasql(`DELETE FROM ${table}; INSERT INTO ${table} VALUES (1, 10)`);
					const count = alasql(statement);
					assert.deepEqual(alasql(`SELECT * FROM ${table} ORDER BY id`), [
						{id: 1, payload: 10},
						{id: 2, payload: 20},
					]);
					return count;
				});
				assert.strictEqual(counts[0], counts[1], sql);
			}
		});
	}

	it('still throws for plain INSERT and replaces for INSERT OR REPLACE', function () {
		alasql('CREATE TABLE replacements (id INT PRIMARY KEY, payload INT)');
		alasql('INSERT INTO replacements VALUES (1, 10)');
		assert.throws(() => alasql('INSERT INTO replacements VALUES (1, 99)'), /primary key/i);
		assert.strictEqual(alasql('INSERT OR REPLACE INTO replacements VALUES (1, 20)'), 1);
		assert.deepEqual(alasql('SELECT * FROM replacements'), [{id: 1, payload: 20}]);
	});
});
