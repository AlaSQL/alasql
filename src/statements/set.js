import {RunContext} from '../engine/runcontext.js';
import {hasNoValue} from '../engine/nullvalue.js';

export default function install(alasql, internal) {
	var yy = alasql.yy;
	/*
//
// SET for Alasql.js
// Date: 01.12.2014
// (c) 2014, Andrey Gershun
//
*/

	yy.SetVariable = function (params) {
		return Object.assign(this, params);
	};
	yy.SetVariable.prototype.toString = function () {
		var s = 'SET ';
		if (typeof this.value != 'undefined')
			s += this.variable.toUpperCase() + ' ' + (this.value ? 'ON' : 'OFF');
		if (this.expression) s += this.method + this.variable + ' = ' + this.expression.toString();
		return s;
	};

	yy.SetVariable.prototype.execute = function (databaseid, params, cb) {
		if (typeof this.value !== 'undefined') {
			let val = this.value;
			if (val === 'ON') val = true;
			else if (val === 'OFF') val = false;
			alasql.options[this.variable] = val;
		} else if (this.expression) {
			if (this.queries) {
				// A SET in a trigger runs without alasql.precompile
				this.ctx = new RunContext(params);
				this.queriesfn = internal.compileSubqueries(this.queries, databaseid);
			}

			let res = new Function(
				'params, alasql',
				'var y;return ' + this.expression.toJS('({})', '', null)
			).bind(this)(params, alasql);

			if (internal.nullIsNull() && hasNoValue(res)) {
				// NULL in every type, and not converted to 0 or a text
				res = null;
			} else if (alasql.declares[this.variable]) {
				res = alasql.stdfn.CONVERT(res, alasql.declares[this.variable]);
			}

			if (this.props && this.props.length > 0) {
				let fs;
				if (this.method === '@') {
					fs = `alasql.vars[k('${this.variable}')]`;
				} else {
					fs = `params[k('${this.variable}')]`;
				}
				this.props.forEach(prop => {
					if (typeof prop === 'string') {
						fs += `[k('${prop}')]`;
					} else if (typeof prop === 'number') {
						fs += `[${prop}]`;
					} else {
						// Assuming prop.toJS() is a method that converts prop to a JavaScript expression.
						fs += `[k(${prop.toJS()})]`;
					}
				});

				// A key of the path must not reach a prototype
				var k = `var k=function(x){if(x==='__proto__'||x==='constructor'||x==='prototype')throw new Error(x+' is not allowed');return x};`;
				new Function('value, params, alasql', `var y;${k}${fs} = value`)(res, params, alasql);
			} else {
				if (this.method === '@') {
					alasql.vars[this.variable] = res;
				} else {
					params[this.variable] = res;
				}
			}
		}

		let result = 1;
		if (cb) result = cb(result);
		return result;
	};
}
