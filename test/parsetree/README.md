# Parsed statement check

Is a parsed statement complete, and does it stay as it is? This is the check of [#3374](https://github.com/AlaSQL/alasql/issues/3374). It runs in CI as the job "Parsed statement check".

```sh
yarn test-parsetree                    # build, run the suite, compare with the lists
bun test/parsetree/run.js              # the same on the dist folder as it is
bun test/parsetree/run.js --list       # also print every gap with a statement that has it
bun test/parsetree/run.js --update     # remove the fixed gaps from the lists
```

## The three parts

| List            | A gap is                                                                                                                                                        |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `printing.txt`  | A part of a statement that is lost or changed when the statement is printed with `toString()` and parsed again, or that makes a text that does not parse.       |
| `compiling.txt` | A property of the parsed statement that `compile()` adds, changes or removes. The parsed statement is kept in a cache and compiled again after a schema change. |
| `names.txt`     | A keyword that cannot be a name, with the places where it cannot.                                                                                               |

The first two parts look at every statement that the test suite parses and compiles. `record.js` records them while the suite runs. The third part writes every keyword of the lexer in the places at the top of `names.js`.

A gap in the first two lists is a property of a class in `alasql.yy`, as `Select.into`, and not a statement. So a new test can use something that has a known gap. A part that is lost in some statements only does not have the word `always`, and it fails as `NEW` when it is lost in all of them.

## When it fails

`NEW` is a gap that is not in the list. The line shows the shortest statement that has it.

- In `printing.txt`, make `toString()` of that class write the part. New syntax needs this in the same pull request as the grammar.
- In `compiling.txt`, keep what the compile works out on the compiled query or in a variable, and not on the parsed statement.
- In `names.txt`, a new keyword took a name away from people who use it for a column or a table. A keyword is a name by itself where the grammar has no other use for it, so the word is in the list `reserved` at the end of `src/alasqlparser.jison`, or a new rule uses it at that place.

`FIXED` is a gap in the list that is gone. Remove it from the list, or run with `--update`. If you did not fix it, the last test with such a statement was removed or changed. Then keep a test for it.

The lists only get shorter. The exception is a gap that was there before and was not seen. A new test can be the first one that shows it, and so can a fix, when it uncovers a second fault behind the first. Then add the line by hand, and say so in the pull request.

## What it does not see

- A second fault behind a gap that is listed. `AlterTable unparsable` stands for every text of ALTER TABLE that does not parse.
- What `execute()` changes. Only `compile()` is checked.
- `queries` and `queriesidx` in the first part. They are the subqueries of a statement as a list, and each one is compared where it is written.
