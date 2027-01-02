import {Node} from './node.js';
import {isNull} from '../engine/nullvalue.js';

export default function install(alasql, internal) {
	var yy = alasql.yy;
	/*
//
// JSON for Alasql.js
// Date: 19.11.2014
// (c) 2014, Andrey Gershun
//
*/

	yy.Json = class Json extends Node {};
	yy.Json.children = ['value'];
	yy.Json.prototype.toString = function () {
		var s = ''; // '@'
		s += JSONtoString(this.value);
		s += '';
		return s;
	};

	const JSONtoString = (alasql.utils.JSONtoString = function (obj) {
		// In 4.x a NULL in a JSON value throws below
		if (isNull(obj) && internal.nullIsNull()) return 'NULL';
		if (typeof obj === 'string') return `"${obj}"`;
		if (typeof obj === 'number' || typeof obj === 'boolean') return String(obj);
		if (typeof obj === 'bigint') return `${obj.toString()}n`;

		if (Array.isArray(obj)) {
			return `[${obj.map(b => JSONtoString(b)).join(',')}]`;
		}

		if (typeof obj === 'object') {
			if (!obj.toJS || obj instanceof yy.Json) {
				const ss = [];
				for (const k in obj) {
					const keyStr = typeof k === 'string' ? `"${k}"` : String(k);
					const valueStr = JSONtoString(obj[k]);
					ss.push(`${keyStr}:${valueStr}`);
				}
				return `{${ss.join(',')}}`;
			} else if (obj.toString) {
				return obj.toString();
			} else {
				throw new Error(`1: Cannot show JSON object ${JSON.stringify(obj)}`);
			}
		} else {
			throw new Error(`2: Cannot show JSON object ${JSON.stringify(obj)}`);
		}
	});

	// A string value or key of a JSON value goes between double quotes in the generated code. A
	// backslash pair keeps its meaning; a lone backslash at the end, a double quote and a line break
	// are escaped, so the string cannot end early.
	function escapeJSONString(s) {
		return s.replace(/\\[\s\S]|\\$|"|\n|\r|\u2028|\u2029/g, function (c) {
			if (c.length === 2) return c;
			if (c === '\\') return '\\\\';
			if (c === '"') return '\\"';
			if (c === '\n') return '\\n';
			if (c === '\r') return '\\r';
			return c === '\u2028' ? '\\u2028' : '\\u2029';
		});
	}

	function JSONtoJS(obj, context, tableid, defcols) {
		if (isNull(obj) && internal.nullIsNull()) return 'null';
		var s = '';
		if (typeof obj == 'string') s = '"' + escapeJSONString(obj) + '"';
		else if (typeof obj == 'number') s = '(' + obj + ')';
		else if (typeof obj == 'boolean') s = obj;
		else if (typeof obj === 'bigint') s = obj.toString() + 'n';
		else if (typeof obj === 'object') {
			if (Array.isArray(obj)) {
				s += `[${obj.map(b => JSONtoJS(b, context, tableid, defcols)).join(',')}]`;
			} else if (!obj.toJS || obj instanceof yy.Json) {
				let ss = [];
				for (const k in obj) {
					let keyStr = typeof k === 'string' ? `"${escapeJSONString(k)}"` : k.toString();
					let valueStr = JSONtoJS(obj[k], context, tableid, defcols);
					ss.push(`${keyStr}:${valueStr}`);
				}
				s = `{${ss.join(',')}}`;
			} else if (obj.toJS) {
				s = obj.toJS(context, tableid, defcols);
			} else {
				throw new Error(`Cannot parse JSON object ${JSON.stringify(obj)}`);
			}
		} else {
			throw new Error('2Can not parse JSON object ' + JSON.stringify(obj));
		}

		return s;
	}

	yy.Json.prototype.toJS = function (context, tableid, defcols) {
		// TODO redo
		return JSONtoJS(this.value, context, tableid, defcols);
	};

	internal.JSONtoJS = JSONtoJS;

	internal.JSONtoString = JSONtoString;
}
