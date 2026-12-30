import {compileSource} from '../engine/source.js';

export default function install(alasql, internal) {
	var yy = alasql.yy;
	/*
//
// Select compiler part for Alasql.js
// Date: 03.11.2014
// (c) 2014, Andrey Gershun
//
*/

	/* global yy, alasql, Mongo */

	yy.Select.prototype.compileFrom = function (query) {
		query.sources = [];
		query.aliases = {};
		if (!this.from) return;

		for (const item of this.from) {
			query.sources.push(compileSource(alasql, internal.bind, query, item, this.parenthesised));
		}
		query.defaultTableid = query.sources[0].alias;
	};

	alasql.prepareFromData = function (data, array) {
		let res = data;
		if (typeof data === 'string') {
			res = data.split(/\r?\n/);
			if (array) {
				res = res.map(item => [item]);
			}
		} else if (array) {
			res = data.map(item => [item]);
		} else if (typeof data === 'object' && !Array.isArray(data)) {
			if (
				typeof Mongo !== 'undefined' &&
				typeof Mongo.Collection !== 'undefined' &&
				data instanceof Mongo.Collection
			) {
				res = data.find().fetch();
			} else {
				res = [];
				for (const key in data) {
					if (data.hasOwnProperty(key)) res.push([key, data[key]]);
				}
			}
		}
		return res;
	};
}
