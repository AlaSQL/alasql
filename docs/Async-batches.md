# Yielding between async statements

Many short queries can hold up input and rendering even when you use promises.
Set `alasql.options.yieldIntervalMs` to a number of milliseconds to give other tasks a turn
between statements. The default is `false`. Each batch measures time from its own start or
the end of its last yield. Set the interval to `0` to yield at every boundary.

This applies to `alasql.promise([...])`, `alasql.promise('A; B; C')` and batches with a
callback. Synchronous calls run as usual. A batch never yields after its last statement.

## Let the browser render progress

The built-in yield uses the browser scheduler when available, or a message channel.
Node.js uses `setImmediate`. The fallback is a zero-delay timer. Set `alasql.options.yieldFn`
to a function returning a promise to choose when to resume. The same interval still applies.
For example, let the next frame update an HTML progress bar with the id `progress`.

```js
const bar = document.getElementById('progress');
alasql.options.progress = (total, done) => {
	bar.max = total;
	bar.value = done;
};
alasql.options.yieldIntervalMs = 16;
alasql.options.yieldFn = () => new Promise(resolve => requestAnimationFrame(resolve));
await alasql.promise('SELECT VALUE 1; SELECT VALUE 2; SELECT VALUE 3');
```

## Count the yields

```js
let yields = 0;
alasql.options.yieldIntervalMs = 0;
alasql.options.yieldFn = async () => { yields++; };
await alasql.promise(['SELECT VALUE 1', 'SELECT VALUE 2', 'SELECT VALUE 3']);
console.log(yields); // 2
```

Set `yieldFn` back to `null` for the built-in scheduler. Set `yieldIntervalMs` back to
`false` to disable yielding. These options apply to subsequent batches.

With yielding enabled, the next statement resumes in the database selected by the batch,
even if a second batch ran `USE` while the first was waiting for input. The default
`false` setting keeps the existing shared database selection. Avoid overlapping batches
that switch databases in that mode.

Yielding does not isolate changes to the data. Other work can still change a table
while the batch is paused. A single long query can still hold up the page. For that
case, consider the [worker build](../README.md#use-alasql-as-a-web-worker).
