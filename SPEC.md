# curlycalc specification

curlycalc evaluates formulas inside `{{ }}` in ordinary text. It is meant for products where end users write templates: workflow builders, emails, documents, notifications.

## Goals

- Never run user input as code: own parser, own evaluator, no `eval` or `new Function`.
- Decimal arithmetic with 40 significant digits: `0.1 + 0.2` is `0.3`, `10 / 3` is rounded at the 40th digit.
- Dates follow the time zone passed by the host, never the server's zone.
- Errors say what went wrong and where.

Not goals: loops and statements, async functions, spreadsheet cell ranges, an editor UI.

## Template

- Text outside `{{ }}` is copied as is. `\{{` writes a literal `{{`, `\\{{` writes one backslash and starts a formula.
- `}}` inside a quoted string or a quoted name does not close the formula.
- An unclosed `{{` and an empty `{{ }}` are syntax errors.

## Formula language

| Element | Form |
|---|---|
| Number | `12`, `1.5` |
| Text | `'a'` or `"a"`, escapes `\n` `\t` `\r` and `\` before any other character |
| Constants | `true` `false` `null` |
| Reference | `order.total`, ``order.`Unit price` ``, `items[0]`, `order['key']` |
| Call | `round(x, 2)` |

Precedence, weakest first: `or`, `and`, `not`, comparison (`=` `!=` `<` `<=` `>` `>=`), `&` (join text), `+ -`, `* / %`, unary `-`. Comparisons cannot be chained, and `not` on the right of an operator stronger than `and` needs parentheses. Lists are indexed from 0.

## Values

- References read own properties only. A missing path gives `null`.
- Arithmetic takes numbers and plain numeric text (`"19.90"`). Anything else, empty included, is an error, never a silent 0.
- `=` compares as numbers when at least one side is a number, a date and an ISO text by instant, otherwise strictly. Two texts are never compared as numbers: `'007' = '7'` is false.
- `<` and the others take numbers or dates.
- Date text is ISO 8601 and starts with `yyyy-MM-dd`. Without an offset it is read in the engine's zone.
- False in a condition: `false`, `null`, the number `0`, blank text, an empty list. The text `'0'` is true.
- As text: `null` is empty, a date is ISO 8601 in the engine's zone, a list or an object is JSON.
- `if`, `ifEmpty`, `switch`, `and` and `or` evaluate only what they need.

## Functions

- Logic: `if` `ifEmpty` `switch`
- Numbers: `round` `floor` `ceil` `abs` `min` `max` `sum` `avg` `number` `formatNumber`
- Text: `text` `upper` `lower` `trim` `replace` `split` `startsWith` `endsWith` `slice` `json`
- Lists: `length` `contains` `first` `last` `join` `pluck` `where`
- Dates: `now` `today` `date` `formatDate` `dateAdd` `dateDiff` `startOf` `isBefore`

`date(text, format)` accepts numeric formats only: `yyyy` `yy` `MM` `M` `dd` `d` `HH` `H` `mm` `m` `ss` `s`, with a separator between them. `formatDate` takes any [Luxon format](https://moment.github.io/luxon/#/formatting?id=table-of-tokens).

Adding days, weeks, months or years keeps the wall clock across a DST change. Adding hours, minutes or seconds moves the exact instant.

## API

`createEngine({ timezone, locale, now, functions, onError })` returns:

- `render(template, data)`: text.
- `evaluate(template, data)`: the raw value when the template is exactly one formula, otherwise text. Numbers computed by operators and built-in functions are `Decimal`.
- `compile(template)`: `{ references, render, evaluate }`; `references` lists the static paths the template reads.

Syntax errors, unknown functions and a wrong argument count throw `FormulaError` at compile time. Runtime errors throw `FormulaError` too, unless `onError(error, formula)` returns replacement text for `render`. `position` is an index into the whole template.

Custom functions are trusted host code. They cannot replace a built-in.

## Limits

10,000 characters per formula, 1,000 levels of depth, numbers up to 10^±1000, 1,000,000 characters per computed text, 10,000,000 characters of output. These bound memory, not CPU time: cap the size of templates that strangers send you.
