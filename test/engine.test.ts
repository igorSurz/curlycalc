import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Decimal, FormulaError, createEngine } from '../src/index.ts';

const engine = createEngine({ timezone: 'America/New_York', now: () => new Date('2026-03-07T17:00:00Z') });

const order = {
	customer: { name: 'Dana', 'Company name': 'Acme' },
	total: '19.90',
	quantity: 3,
	note: '',
	paid: false,
	createdAt: new Date('2026-03-07T17:00:00Z'),
	items: [
		{ name: 'Desk', price: '100.10', kind: 'goods' },
		{ name: 'Delivery', price: 20, kind: 'service' },
		{ name: 'Lamp', price: '', kind: 'goods' }
	]
};

const renders = (template: string, expected: string) =>
	test(`${template} -> ${expected}`, () => assert.equal(engine.render(template, order), expected));

const fails = (template: string, message: RegExp) =>
	test(`${template} fails`, () =>
		assert.throws(
			() => engine.render(template, order),
			error => error instanceof FormulaError && message.test(error.message)
		));

renders('Hi {{customer.name}}, total {{total * quantity}}', 'Hi Dana, total 59.7');
renders('no formulas', 'no formulas');
renders('\\{{ literal }} {{1}}', '{{ literal }} 1');
renders("{{'}}' & `total`}}", '}}19.90');
renders('{{customer.`Company name`}}', 'Acme');
renders("{{customer['Company name']}}", 'Acme');
renders('{{items[1].name}}', 'Delivery');
renders('{{missing.deep.path}}', '');

renders('{{0.1 + 0.2}}', '0.3');
renders('{{1 + 2 * 3}}', '7');
renders('{{(1 + 2) * 3}}', '9');
renders('{{10 - 3 - 2}}', '5');
renders('{{-2 * -3}}', '6');
renders('{{7 % 4}}', '3');
renders('{{round(2.345, 2)}}', '2.35');
renders('{{round(2.5)}}', '3');
renders('{{formatNumber(1234567.891, 2)}}', '1,234,567.89');
renders("{{formatNumber(1234.5, 2, 'de-DE')}}", '1.234,50');

renders('{{not paid and quantity > 2}}', 'true');
renders('{{true or 1 / 0}}', 'true');
renders('{{quantity = "3"}}', 'true');
renders("{{'007' = '7'}}", 'false');
renders('{{if(quantity >= 3, "bulk", 1 / 0)}}', 'bulk');
renders('{{ifEmpty(note, "none")}}', 'none');
renders('{{switch(quantity, 1, "one", 3, "three", "many")}}', 'three');

renders('{{sum(pluck(items, "price"))}}', '120.1');
renders('{{join(pluck(where(items, "kind", "goods"), "name"), ", ")}}', 'Desk, Lamp');
renders('{{length(items)}} {{length("abc")}}', '3 3');
renders('{{first(split("a-b", "-"))}}', 'a');
renders('{{json(customer.name & "\\"")}}', '"Dana\\""');
renders('{{upper(slice(customer.name, 0, 2))}}', 'DA');

renders('{{createdAt}}', '2026-03-07T12:00:00-05:00');
renders('{{formatDate(createdAt, "dd/MM/yyyy HH:mm")}}', '07/03/2026 12:00');
renders('{{formatDate(dateAdd(createdAt, 1, "day"), "yyyy-MM-dd HH:mm")}}', '2026-03-08 12:00');
renders('{{formatDate(dateAdd(createdAt, 24, "hours"), "yyyy-MM-dd HH:mm")}}', '2026-03-08 13:00');
renders('{{formatDate(dateAdd("2026-01-31", 1, "month"), "yyyy-MM-dd")}}', '2026-02-28');
renders('{{dateDiff("2026-03-01", "2026-03-31", "days")}}', '30');
renders('{{today()}}', '2026-03-07T00:00:00-05:00');
renders('{{date("31.12.2026", "dd.MM.yyyy")}}', '2026-12-31T00:00:00-05:00');
renders('{{createdAt > "2026-03-07"}}', 'true');

fails('{{1 / 0}}', /Division by zero/);
fails('{{note + 1}}', /Expected a number/);
fails('{{1 < 2 < 3}}', /cannot be chained/);
fails('{{nope(1)}}', /Unknown function nope/);
fails('{{round()}}', /Wrong number of arguments/);
fails('{{}}', /Unexpected end/);
fails('text {{1 + ', /Unclosed \{\{ at position 5/);
fails('{{"abc}}', /Unclosed "/);
fails('{{date("2026-02-31")}}', /Expected a date/);
fails('{{dateAdd(createdAt, 1.5, "days")}}', /whole number/);

renders('C:\\\\{{1}}', 'C:\\1');
renders('{{min(3, "1.5", 2)}} {{max(pluck(items, "price"))}} {{min(split("", "x"))}}', '1.5 100.1 ');
renders('{{floor(-1.5)}} {{ceil(1.2)}} {{abs(-2)}} {{avg(pluck(items, "price"))}} {{number("07")}}', '-2 2 2 60.05 7');
renders('{{formatNumber(-0.001, 2)}}', '0.00');
renders('{{text(quantity)}} {{lower("AB")}} [{{trim(" a ")}}] {{replace("a-b-c", "-", "+")}}', '3 ab [a] a+b+c');
renders('{{startsWith("abc", "ab")}} {{endsWith("abc", "ab")}} {{contains("abc", "b")}}', 'true false true');
renders('{{contains(split("1,2", ","), 2)}} {{last(split("a-b", "-"))}}', 'true b');
renders('{{now()}} {{startOf(createdAt, "month")}}', '2026-03-07T12:00:00-05:00 2026-03-01T00:00:00-05:00');
renders('{{isBefore("2026-01-01", createdAt)}} {{date("2026-03-07") = "2026-03-07"}}', 'true true');
renders(`{{${'1+'.repeat(400)}1}}`, '401');
renders('[{{(1 + 1).constructor}}{{createdAt.getTime}}{{customer[null]}}]', '[]');

fails('{{quantity = not paid}}', /Unexpected not/);
fails('{{date("12:00")}}', /Expected a date/);
fails(`{{date("${'1'.repeat(32)}x", "${'yS'.repeat(12)}!")}}`, /Unsupported date format/);
fails(`{{${' '.repeat(3)}'${'a'.repeat(20_000)}'}}`, /too long/);

test('text growth is bounded', () => {
	const long = 'a'.repeat(3000);
	const bomb = `{{replace(replace('${long}', 'a', '${long}'), 'a', '${'a'.repeat(50)}')}}`;
	assert.throws(() => engine.render(bomb, {}), /Text is too long/);
	assert.throws(() => engine.render('{{text}}'.repeat(11), { text: 'a'.repeat(1_000_000) }), /Output is too long/);
});

test('min and max take long lists', () =>
	assert.equal(engine.render('{{max(list)}}', { list: Array.from({ length: 300_000 }, (_, index) => index) }), '299999'));

test('prototype members are unreachable', () => {
	for (const template of ['{{constructor}}', '{{customer.constructor}}', '{{customer.__proto__}}', '{{items.map}}', '{{customer["toString"]}}'])
		assert.equal(engine.render(template, order), '');
	for (const template of ['{{constructor()}}', '{{toString()}}', '{{hasOwnProperty(1)}}'])
		assert.throws(() => engine.compile(template), /Unknown function/);
});

test('hostile templates end in a FormulaError', () => {
	for (const body of ['('.repeat(5000), '-'.repeat(5000), 'not '.repeat(2000), 'abs('.repeat(2000), '1+'.repeat(4000) + '1', 'a' + '[0]'.repeat(3000), '9'.repeat(5000)])
		assert.throws(() => engine.render(`{{${body}}}`, order), FormulaError);
});

test('evaluate keeps the raw value of a single formula', () => {
	assert.equal(engine.evaluate('{{items}}', order), order.items);
	assert.ok((engine.evaluate('{{quantity + 1}}', order) as Decimal).eq(4));
	assert.equal(engine.evaluate('n={{quantity}}', order), 'n=3');
});

test('compile lists the static paths', () =>
	assert.deepEqual(engine.compile('{{customer.`Company name`}} {{sum(items[0].price)}} {{total}}{{total}}').references, [
		['customer', 'Company name'],
		['items', '0', 'price'],
		['total']
	]));

test('onError replaces only the failed formula', () => {
	const lenient = createEngine({ onError: (error, formula) => `[${formula} ${error.position}]` });
	assert.equal(lenient.render('a {{1 / 0}} b', {}), 'a [{{1 / 0}} 6] b');
	assert.throws(() => lenient.render('{{1 +}}', {}), FormulaError);
});

test('custom functions extend but never replace built-ins', () => {
	const custom = createEngine({ functions: { vat: amount => new Decimal(amount).times('1.18') } });
	assert.equal(custom.render('{{vat(100)}}', {}), '118');
	assert.throws(() => createEngine({ functions: { round: () => 0 } }), /already exists/);
	assert.throws(() => createEngine({ timezone: 'Mars/Base' }), RangeError);
});
