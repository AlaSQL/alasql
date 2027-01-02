if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
}

let testId = '2662'; // Foreign keys use the referenced key

describe(`Test ${testId} - foreign keys use the referenced key`, function () {
	before(function () {
		alasql('create database test' + testId);
		alasql('use test' + testId);
	});

	after(function () {
		alasql('drop database test' + testId);
	});

	function tables(tableid) {
		return alasql.databases['test' + testId].tables[tableid];
	}

	it('A) A table FOREIGN KEY to a UNIQUE column, as in #2661', function () {
		alasql('CREATE TABLE p (a INT, b INT, u INT, PRIMARY KEY (a, b), UNIQUE (u))');
		alasql('INSERT INTO p VALUES (1, 1, 7)');
		alasql('CREATE TABLE d (v INT, FOREIGN KEY (v) REFERENCES p (u))');
		assert.strictEqual(alasql('INSERT INTO d VALUES (7)'), 1);
		assert.throws(
			() => alasql('INSERT INTO d VALUES (1)'),
			/Foreign key "1" not found in table "p"/
		);
		assert.deepStrictEqual(alasql('SELECT * FROM d'), [{v: 7}]);
	});

	it('B) A column REFERENCES a UNIQUE column, as in #3153', function () {
		alasql('CREATE TABLE p3153 (id INT PRIMARY KEY, code INT UNIQUE)');
		alasql('INSERT INTO p3153 VALUES (1, 70)');
		alasql('CREATE TABLE d3153 (v INT REFERENCES p3153(code))');
		assert.strictEqual(alasql('INSERT INTO d3153 VALUES (70)'), 1);
		assert.throws(
			() => alasql('INSERT INTO d3153 VALUES (1)'),
			/Foreign key "1" not found in table "p3153"/
		);
		assert.deepStrictEqual(alasql('SELECT * FROM d3153'), [{v: 70}]);
	});

	it('C) A composite foreign key uses a composite UNIQUE key', function () {
		alasql('CREATE TABLE pc (x INT, a INT, b INT, UNIQUE (b, a))');
		alasql('INSERT INTO pc VALUES (0, 1, 2)');
		alasql('CREATE TABLE dc (x INT, y INT, FOREIGN KEY (x, y) REFERENCES pc (a, b))');
		let searches = 0;
		let data = tables('pc').data;
		data.some = function (fn) {
			searches++;
			return Array.prototype.some.call(this, fn);
		};
		assert.strictEqual(alasql('INSERT INTO dc VALUES (1, 2)'), 1);
		assert.strictEqual(searches, 0);
		assert.throws(
			() => alasql('INSERT INTO dc VALUES (2, 1)'),
			/Foreign key "2, 1" not found in table "pc"/
		);
		assert.deepStrictEqual(alasql('SELECT * FROM dc'), [{x: 1, y: 2}]);
	});

	it('D) A foreign key to the primary key works in both forms', function () {
		alasql('CREATE TABLE pp (id INT PRIMARY KEY, other INT)');
		alasql('INSERT INTO pp VALUES (1, 10)');
		alasql('CREATE TABLE dp1 (v INT REFERENCES pp(id))');
		alasql('CREATE TABLE dp2 (v INT, FOREIGN KEY (v) REFERENCES pp(id))');
		alasql('CREATE TABLE dp3 (v INT REFERENCES pp)');
		alasql('CREATE TABLE dp4 (v INT, FOREIGN KEY (v) REFERENCES pp)');
		assert.strictEqual(alasql('INSERT INTO dp1 VALUES (1)'), 1);
		assert.strictEqual(alasql('INSERT INTO dp2 VALUES (1)'), 1);
		assert.strictEqual(alasql('INSERT INTO dp3 VALUES (1)'), 1);
		assert.strictEqual(alasql('INSERT INTO dp4 VALUES (1)'), 1);
		assert.deepStrictEqual(tables('dp3').schema.foreignKeys[0].refColumns, ['id']);
		assert.deepStrictEqual(tables('dp4').schema.foreignKeys[0].refColumns, ['id']);
		assert.throws(() => alasql('INSERT INTO dp1 VALUES (2)'), /Foreign key "2" not found/);
		assert.throws(() => alasql('INSERT INTO dp2 VALUES (2)'), /Foreign key "2" not found/);
	});

	it('E) A foreign key to columns without a key still searches rows', function () {
		alasql('CREATE TABLE pn (x INT)');
		alasql('INSERT INTO pn VALUES (5)');
		alasql('CREATE TABLE dn (v INT REFERENCES pn(x))');
		let searches = 0;
		let data = tables('pn').data;
		data.some = function (fn) {
			searches++;
			return Array.prototype.some.call(this, fn);
		};
		assert.strictEqual(alasql('INSERT INTO dn VALUES (5)'), 1);
		assert.strictEqual(searches, 1);
		assert.throws(() => alasql('INSERT INTO dn VALUES (6)'), /Foreign key "6" not found/);
	});

	it('F) A UNIQUE key is indexed even when the parent has no primary key', function () {
		alasql('CREATE TABLE pu (u INT UNIQUE)');
		alasql('INSERT INTO pu VALUES (7)');
		alasql('CREATE TABLE du (v INT REFERENCES pu(u))');
		let searches = 0;
		let data = tables('pu').data;
		data.some = function (fn) {
			searches++;
			return Array.prototype.some.call(this, fn);
		};
		assert.strictEqual(alasql('INSERT INTO du VALUES (7)'), 1);
		assert.strictEqual(searches, 0);
	});

	it('G) Rows of replaced parent data are found', function () {
		alasql('CREATE TABLE pr (id INT PRIMARY KEY, code INT UNIQUE)');
		alasql('CREATE TABLE dr (v INT REFERENCES pr(code))');
		tables('pr').data = [{id: 1, code: 70}];
		assert.strictEqual(alasql('INSERT INTO dr VALUES (70)'), 1);
		tables('pr').data = [];
		assert.throws(
			() => alasql('INSERT INTO dr VALUES (70)'),
			/Foreign key "70" not found in table "pr"/
		);
	});

	it('H) Foreign key error texts stay unchanged', function () {
		alasql('CREATE TABLE pe (a INT, b INT, PRIMARY KEY (a, b))');
		alasql('CREATE TABLE de (x INT, y INT, FOREIGN KEY (x, y) REFERENCES pe (a, b))');
		assert.throws(
			() => alasql('INSERT INTO de VALUES (1, NULL)'),
			/Invalid foreign key on table de$/
		);
		assert.throws(
			() => alasql('INSERT INTO de VALUES (1, 2)'),
			/Foreign key "1, 2" not found in table "pe"/
		);
		alasql('CREATE TABLE pnopk (x INT)');
		assert.throws(
			() => alasql('CREATE TABLE dnopk (x INT, FOREIGN KEY (x) REFERENCES pnopk)'),
			/FOREIGN KEY allowed only to tables with PRIMARY KEYs/
		);
		assert.throws(
			() => alasql('CREATE TABLE de2 (x INT, FOREIGN KEY (x) REFERENCES pe (a, b))'),
			/Invalid foreign key on table de2/
		);
	});

	it('I) The foreign key schema names the child, parent and referenced columns', function () {
		alasql('CREATE TABLE ps (id INT PRIMARY KEY, code INT UNIQUE)');
		alasql('CREATE TABLE ds (v INT, FOREIGN KEY (v) REFERENCES ps(code))');
		let fk = tables('ds').schema.foreignKeys[0];
		assert.deepStrictEqual(fk.columns, ['v']);
		assert.deepStrictEqual(fk.table, {databaseid: 'test' + testId, tableid: 'ps'});
		assert.deepStrictEqual(fk.refColumns, ['code']);
	});

	it('J) A parent that is dropped and created again is the one that is checked', function () {
		alasql('CREATE TABLE pj (u INT UNIQUE)');
		alasql('INSERT INTO pj VALUES (1)');
		alasql('CREATE TABLE dj (v INT REFERENCES pj(u))');
		alasql('DROP TABLE pj');
		alasql('CREATE TABLE pj (u INT UNIQUE)');
		alasql('INSERT INTO pj VALUES (2)');
		assert.strictEqual(alasql('INSERT INTO dj VALUES (2)'), 1);
		assert.throws(() => alasql('INSERT INTO dj VALUES (1)'), /Foreign key "1" not found/);
	});

	it('K) A row pushed into the parent is found', function () {
		alasql('CREATE TABLE pk1 (id INT PRIMARY KEY, u INT UNIQUE)');
		alasql('CREATE TABLE pk2 (u INT UNIQUE)');
		alasql('CREATE TABLE dk1 (v INT REFERENCES pk1(u))');
		alasql('CREATE TABLE dk2 (v INT REFERENCES pk2(u))');
		tables('pk1').data.push({id: 1, u: 7});
		tables('pk2').data.push({u: 7});
		assert.strictEqual(alasql('INSERT INTO dk1 VALUES (7)'), 1);
		assert.strictEqual(alasql('INSERT INTO dk2 VALUES (7)'), 1);
	});

	it('L) A row that has left table.data is not found through a UNIQUE key', function () {
		alasql('CREATE TABLE pl (u INT UNIQUE)');
		alasql('CREATE TABLE dl (v INT REFERENCES pl(u))');
		alasql('INSERT INTO pl VALUES (1), (2), (3)');
		tables('pl').data[0] = {u: 4};
		tables('pl').data.pop();
		assert.throws(() => alasql('INSERT INTO dl VALUES (1)'), /Foreign key "1" not found/);
		assert.throws(() => alasql('INSERT INTO dl VALUES (3)'), /Foreign key "3" not found/);
		assert.strictEqual(alasql('INSERT INTO dl VALUES (2), (4)'), 2);
		tables('pl').data = [{u: 5}];
		assert.throws(() => alasql('INSERT INTO dl VALUES (2)'), /Foreign key "2" not found/);
		assert.strictEqual(alasql('INSERT INTO dl VALUES (5)'), 1);
	});

	it('M) 4.x: a parent with a primary key is checked against its old rows (#3327)', function () {
		alasql('CREATE TABLE pm (id INT PRIMARY KEY, u INT UNIQUE)');
		alasql('CREATE TABLE dm1 (v INT REFERENCES pm(id))');
		alasql('CREATE TABLE dm2 (v INT REFERENCES pm(u))');
		alasql('INSERT INTO pm VALUES (1, 10)');
		tables('pm').data = [{id: 2, u: 20}];
		assert.strictEqual(alasql('INSERT INTO dm1 VALUES (1)'), 1);
		assert.throws(() => alasql('INSERT INTO dm1 VALUES (2)'), /Foreign key "2" not found/);
		assert.strictEqual(alasql('INSERT INTO dm2 VALUES (10), (20)'), 2);
	});

	it('N) A UNIQUE index created after the foreign key', function () {
		alasql('CREATE TABLE pn1 (a INT, u INT)');
		alasql('CREATE TABLE dn1 (v INT REFERENCES pn1(u))');
		alasql('INSERT INTO pn1 VALUES (1, 7)');
		alasql('CREATE UNIQUE INDEX ix2662 ON pn1 (u)');
		alasql('INSERT INTO pn1 VALUES (2, 8)');
		assert.strictEqual(alasql('INSERT INTO dn1 VALUES (7), (8)'), 2);
		assert.throws(() => alasql('INSERT INTO dn1 VALUES (1)'), /Foreign key "1" not found/);
	});

	it('O) An empty key column is not found by a text without a primary key', function () {
		alasql('CREATE TABLE po (u STRING UNIQUE, a STRING, b STRING, UNIQUE (a, b))');
		alasql('CREATE TABLE do1 (v STRING REFERENCES po(u))');
		alasql('CREATE TABLE do2 (x STRING, y STRING, FOREIGN KEY (x, y) REFERENCES po (a, b))');
		alasql('INSERT INTO po (a) VALUES ("k")');
		alasql('INSERT INTO po SELECT * FROM ?', [[{u: null, a: 'n', b: null}]]);
		for (const text of ['undefined', 'null']) {
			assert.throws(
				() => alasql('INSERT INTO do1 VALUES (?)', [text]),
				new RegExp('Foreign key "' + text + '" not found in table "po"')
			);
		}
		assert.throws(
			() => alasql('INSERT INTO do2 VALUES ("k", "undefined")'),
			/Foreign key "k, undefined" not found in table "po"/
		);
		assert.throws(
			() => alasql('INSERT INTO do2 VALUES ("n", "null")'),
			/Foreign key "n, null" not found in table "po"/
		);
		// A row that holds the text itself is found
		alasql('CREATE TABLE po3 (u STRING UNIQUE)');
		alasql('CREATE TABLE do3 (v STRING REFERENCES po3(u))');
		alasql('INSERT INTO po3 VALUES ("undefined")');
		assert.strictEqual(alasql('INSERT INTO do3 VALUES ("undefined")'), 1);
	});

	it('P) with a primary key a text does not find an empty UNIQUE column (#3441)', function () {
		alasql('CREATE TABLE pp1 (id INT PRIMARY KEY, u STRING UNIQUE)');
		alasql('CREATE TABLE dpp1 (v STRING REFERENCES pp1(u))');
		alasql('INSERT INTO pp1 (id) VALUES (1)');
		alasql('INSERT INTO pp1 SELECT * FROM ?', [[{id: 2, u: null}]]);
		assert.throws(
			() => alasql('INSERT INTO dpp1 VALUES ("undefined")'),
			/Foreign key "undefined" not found in table "pp1"/
		);
		assert.throws(
			() => alasql('INSERT INTO dpp1 VALUES ("null")'),
			/Foreign key "null" not found in table "pp1"/
		);
	});
});
