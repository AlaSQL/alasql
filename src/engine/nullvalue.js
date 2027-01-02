/*
	NULL, in one place (#2588).

	Rows and parameters come from the user. NULL in them is null, undefined or a key that is not
	there, and isNull reads the three alike.

	What AlaSQL makes for NULL is undefined in 4.x, and null with the feature flag nullValue.
	internal.makeNull gives that value. It reads the flag, so it is called while a statement is
	compiled and not while rows run. As code the value is String(internal.makeNull()).

	A number without a value, NaN, is NULL for a user too. The code below reads it as one, so NaN
	never leaves a function as a value.
*/
export function isNull(value) {
	return value === null || value === undefined;
}

// NULL, or a number without a value
export function hasNoValue(value) {
	return isNull(value) || value !== value;
}

// NULL in a key that is text, and the same as code
export const NULL_KEY = '\x00null';
const NULL_KEY_JS = "'\\x00null'";

// hasNoValue as code. name is a variable, as it is read twice
const hasNoValueJS = name => `${name}==null||${name}!==${name}`;

// Code that is a number or a text, as a literal gives it, is never NULL and needs no test
const literal = /^(?:[+-]?\d+(?:\.\d+)?|\([+-]\(\d+(?:\.\d+)?\)\)|'(?:[^'\\]|\\.)*')$/;

// One read as givenJS writes it, like (params[0]??null), and that code without the ??null. A test
// for NULL reads undefined as one too, and testing twice made a WHERE a third slower on Bun
const given = /^\(([\w.]+(?:\[(?:\d+|'(?:[^'\\]|\\.)*')\])+)\?\?null\)$/;
const ungivenJS = js => String(js).replace(given, (_, read) => read);

export default function install(alasql, internal) {
	internal.makeNull = () => (internal.featureFlags.nullValue === 'v4' ? undefined : null);

	// Whether NULL is null, for the code that is not the same in 4.x
	internal.nullIsNull = () => internal.makeNull() === null;

	// Whether the value of a variable is NULL or NaN, as code
	internal.hasNoValueJS = hasNoValueJS;

	/**
	 * With the flag: the value of an expression, with null for undefined and NaN.
	 * @param {string} js The code of the expression
	 * @returns {string} Code. It uses y, which every generated function declares
	 */
	internal.orNullJS = js =>
		literal.test(js) ? js : `(y=${ungivenJS(js)},${hasNoValueJS('y')}?null:y)`;

	/**
	 * With the flag: the start of a generated function that does not declare y in 4.x, where the
	 * code of an expression writes a global y.
	 * @returns {string} Code
	 */
	internal.declareYJS = () => (internal.nullIsNull() ? 'var y;' : '');

	/**
	 * With the flag: a value as a part of a key, where NULL is one value, and not the same as the
	 * text 'null'.
	 * @param {string} js The code of the value
	 * @returns {string} Code
	 */
	internal.nullKeyJS = js => `(y=${ungivenJS(js)},${hasNoValueJS('y')}?${NULL_KEY_JS}:y)`;

	/**
	 * A value that the user gives, as code: a parameter, a variable or a column. With the flag a
	 * missing one is null. A NaN is left, as it is not made by AlaSQL.
	 * @param {string} js The code that reads the value
	 * @returns {string} Code
	 */
	internal.givenJS = js => (internal.nullIsNull() ? `(${js}??null)` : js);

	// For a place that tests the value for NULL itself
	internal.ungivenJS = ungivenJS;

	/**
	 * With the flag: a call that is NULL when one of its arguments is NULL, and else its result.
	 * @param {string[]} args The code of the arguments
	 * @param {function} callJS Gives the code of the call from the names of the arguments
	 * @returns {string} Code. Each argument is worked out once, before the call
	 */
	internal.strictJS = function (args, callJS) {
		const [first, ...others] = args;
		if (others.every(js => literal.test(js))) {
			if (literal.test(first)) return internal.orNullJS(callJS(args));
			// Without a function call. Only for the first argument, as the code of a call can
			// write to y once it has read that
			const call = callJS(['y', ...others]);
			return `(y=${ungivenJS(first)},${hasNoValueJS('y')}?null:${internal.orNullJS(call)})`;
		}
		const names = args.map((arg, i) => 'a' + i);
		const test = names.map(hasNoValueJS).join('||');
		// y is a parameter here, as a y shared with the function around it would be slower there
		return `((${names},y)=>${test}?null:${internal.orNullJS(callJS(names))})(${args.map(ungivenJS).join(',')})`;
	};
}
