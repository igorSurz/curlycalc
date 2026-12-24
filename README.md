# curlycalc

Safe formulas inside `{{ }}` for text your users write: workflow builders, emails, documents, notifications.

```js
import { createEngine } from 'curlycalc';

const engine = createEngine({ timezone: 'Europe/Berlin' });

engine.render(
	'Hi {{customer.name}}, you owe {{formatNumber(price * quantity, 2)}} by {{formatDate(dateAdd(sentAt, 14, "days"), "dd LLL")}}.',
	{ customer: { name: 'Dana' }, price: '19.90', quantity: 3, sentAt: new Date('2026-03-20T09:00:00Z') }
);
// Hi Dana, you owe 59.70 by 03 Apr.
```

- **No `eval`.** Its own parser and evaluator. Formulas read own properties of the data you pass and call only known functions.
- **Decimal math.** 40 significant digits, so `0.1 + 0.2` is `0.3`.
- **Real time zones.** Dates follow the zone you set, not the server's. Adding a day keeps the clock time across a DST change.
- **Errors with a position.** An empty field in arithmetic is an error, not a silent zero.

## Install

Not on npm yet, so install from GitHub:

```bash
npm install --allow-git=root github:igorSurz/curlycalc
```

npm 12 blocks git packages unless you pass `--allow-git`. Node 22.18 or newer, ESM.

## Formulas

```
{{ order.`Unit price` * order.quantity }}
{{ if(total > 1000, "VIP", "Standard") }}
{{ ifEmpty(phone, "no phone") }}
{{ sum(pluck(items, "price")) }}
{{ join(pluck(where(items, "kind", "goods"), "name"), ", ") }}
```

[SPEC.md](SPEC.md) has the full language and every function.

## API

```js
import { createEngine, Decimal } from 'curlycalc';

const engine = createEngine({
	timezone: 'Europe/Berlin',
	locale: 'de-DE',
	functions: { vat: amount => new Decimal(amount).times('1.19') },
	onError: (error, formula) => '#ERROR'
});

engine.render(template, data); // text
engine.evaluate('{{items}}', data); // the raw value: list, Date, Decimal
engine.compile(template).references; // [['customer', 'name'], ...]
```

Without `onError`, a failed formula throws `FormulaError` with a `position` in the template. Syntax errors always throw. `Decimal` is exported from the package.

Custom functions are your code and run with full access, so treat their arguments as untrusted.

## License

MIT
