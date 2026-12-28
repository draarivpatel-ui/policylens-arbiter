# PolicyLens

This browser tool parses pasted rules, terms, or contract text into clauses, flags patterns in six categories, and compares two versions. It is for people doing a first pass over contest or service terms before reading the source themselves.

Try it at <https://aariv.xyz/policylens-arbiter/>

## Open locally

Run `python3 -m http.server 8000` from this folder and open the local address it prints. The app uses JavaScript modules, so use the local server rather than double-clicking `index.html`. No package install is needed.

## Tests

Run `npm test` with Node.js for the 124 tests.

## What it does not do

It uses fixed regular-expression rules, not legal reasoning or a remote model. It can miss context, exceptions, negations, and new wording. Its verdict and risk score are not legal advice or proof that a document is safe.

## How the rules work

`src/analyzer.js` holds the parser and rule catalog. Each clause is matched against fixed regular expressions, findings receive severity weights, repeated rules add smaller contributions, and the total is rounded and capped at 100. `src/presets.js` supplies example documents, and the same analyzer implements clause similarity and version diffs.

AI coding tools helped build this project.
