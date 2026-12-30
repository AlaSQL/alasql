/*
	Part 3: is a keyword accepted as a name?

	Every keyword of the lexer is written in every place below, and the statement has to parse to
	the same tree as with the name in brackets. A gap is one of two kinds.

	  plan  table          a parse error
	  null  column:other   it parses, and the word is read as something else than a name
*/

const tree = require('./tree.js');

const places = {
	column: name => `SELECT ${name} FROM t`,
	table: name => `SELECT a FROM ${name}`,
	alias: name => `SELECT a AS ${name} FROM t`,
	tablealias: name => `SELECT a FROM t AS ${name}`,
	create: name => `CREATE TABLE t (${name} INT)`,
	where: name => `SELECT a FROM t WHERE ${name} = 1`,
	orderby: name => `SELECT a FROM t ORDER BY ${name}`,
	insert: name => `INSERT INTO t (${name}) VALUES (1)`,
	update: name => `UPDATE t SET ${name} = 1`,
};

/** The words of the lexer rules that are one word: SELECT, TABLE, DATABASE(S)?, MAX before a ( */
function keywords(alasql) {
	const words = new Set();
	for (const {source} of alasql.parser.lexer.rules) {
		const rule = source.replace(/^\^\(\?:/, '').replace(/\)$/, '');
		if (!/^[A-Z]{2}/.test(rule) || rule.includes('\\s+')) continue;
		const word = rule.replace(/\\b$|\\s\*\(\?=.*$/, '');
		if (!/^[A-Z_]+(\([A-Z_]\)\?[A-Z_]*)?$/.test(word)) continue;
		words.add(word.replace(/\(.\)\?/, '').toLowerCase());
		words.add(word.replace(/\((.)\)\?/, '$1').toLowerCase());
	}
	return Array.from(words).sort();
}

module.exports = function (alasql) {
	const {compare} = tree(alasql);
	const gaps = new Map();

	for (const word of keywords(alasql)) {
		for (const [place, write] of Object.entries(places)) {
			const asName = alasql.parse(write('[' + word + ']'));
			let ast;
			try {
				ast = alasql.parse(write(word));
			} catch (e) {
				gaps.set(`${word} ${place}`, write(word));
				continue;
			}
			if (!compare(asName, ast, 'Statements', new Set(), new Set()))
				gaps.set(`${word} ${place}:other`, write(word));
		}
	}
	return gaps;
};
