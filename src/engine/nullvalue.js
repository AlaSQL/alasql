/*
	NULL, in one place (#2588).

	Rows and parameters come from the user. NULL in them is null, undefined or a key that is not
	there, and isNull reads the three alike.

	What AlaSQL makes for NULL is undefined in 4.x, and null with the feature flag nullValue.
	internal.makeNull gives that value. It reads the flag, so it is called while a statement is
	compiled and not while rows run. As code the value is String(internal.makeNull()).
*/
export function isNull(value) {
	return value === null || value === undefined;
}

export default function install(alasql, internal) {
	internal.makeNull = () => (internal.featureFlags.nullValue === 'v4' ? undefined : null);
}
