import { FormulaError, createEngine } from '../src/index.ts';

type Example = { name: string; template: string; data: object; timezone?: string };

const EXAMPLES: Example[] = [
	{
		name: 'Invoice email',
		template: `Hi {{customer.name}},

{{join(pluck(items, "name"), ", ")}}: {{formatNumber(sum(pluck(items, "price")), 2)}} {{currency}}
{{if(customer.vip, "VIP discount 10%: -" & formatNumber(sum(pluck(items, "price")) * 0.1, 2), "No discount")}}

Please pay by {{formatDate(dateAdd(sentAt, 14, "days"), "d LLLL yyyy")}}.
{{ifEmpty(note, "Questions? Just reply to this email.")}}`,
		data: {
			customer: { name: 'Dana', vip: true },
			currency: 'EUR',
			sentAt: '2027-01-20T09:00:00Z',
			note: '',
			items: [
				{ name: 'Desk', price: '249.90' },
				{ name: 'Lamp', price: '39.95' }
			]
		}
	},
	{
		name: 'Decimal math',
		template: `0.1 + 0.2 = {{0.1 + 0.2}}
1.005 rounded to cents = {{round(1.005, 2)}}
{{quantity}} × {{price}} = {{formatNumber(price * quantity, 2)}}
A third of {{price}} = {{round(price / 3, 4)}}`,
		data: { price: '19.90', quantity: 3 }
	},
	{
		name: 'Clock change',
		template: `Meeting:      {{formatDate(meeting, "ccc d LLL, HH:mm")}}
One day on:   {{formatDate(dateAdd(meeting, 1, "day"), "ccc d LLL, HH:mm")}}
24 hours on:  {{formatDate(dateAdd(meeting, 24, "hours"), "ccc d LLL, HH:mm")}}

Clocks change that night in New York, so a day and 24 hours differ.`,
		data: { meeting: '2027-03-13T17:00:00Z' },
		timezone: 'America/New_York'
	},
	{
		name: 'Filter a list',
		template: `Open tasks: {{length(where(tasks, "done", false))}} of {{length(tasks)}}
Next: {{first(pluck(where(tasks, "done", false), "title"))}}
Hours left: {{sum(pluck(where(tasks, "done", false), "hours"))}}`,
		data: {
			tasks: [
				{ title: 'Draft', done: true, hours: 2 },
				{ title: 'Review', done: false, hours: 1.5 },
				{ title: 'Publish', done: false, hours: 0.25 }
			]
		}
	},
	{
		name: 'Broken formula',
		template: `Total: {{price * quantity}}`,
		data: { price: '19.90', quantity: '' }
	}
];

const find = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const template = find<HTMLTextAreaElement>('#template');
const data = find<HTMLTextAreaElement>('#data');
const timezone = find<HTMLSelectElement>('#timezone');
const result = find<HTMLOutputElement>('#result');
const errorBox = find('#error');
const install = find<HTMLButtonElement>('#install');
const exampleButtons = find('#examples');

const localTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const timezones = [...new Set([localTimezone, 'UTC', 'America/New_York', 'Europe/Berlin', 'Asia/Jerusalem', 'Asia/Tokyo', 'Australia/Sydney'])];
timezone.append(...timezones.map(zone => new Option(zone, zone)));

const showError = (message: string, excerpt = '') => {
	errorBox.hidden = false;
	errorBox.querySelector('p')!.textContent = message;
	errorBox.querySelector('pre')!.textContent = excerpt;
};

const pointAt = (source: string, position: number) => {
	const lineStart = source.lastIndexOf('\n', position - 1) + 1;
	const lineEnd = source.indexOf('\n', position);
	const line = source.slice(lineStart, lineEnd < 0 ? undefined : lineEnd);
	return `${line}\n${' '.repeat(position - lineStart)}^`;
};

const update = () => {
	errorBox.hidden = true;
	let values: object;
	try {
		values = JSON.parse(data.value);
	} catch (error) {
		result.textContent = '';
		showError(`Data is not valid JSON: ${(error as Error).message}`);
		return;
	}

	const source = template.value;
	let firstError: FormulaError | undefined;
	try {
		const engine = createEngine({
			timezone: timezone.value,
			onError: error => {
				firstError ??= error;
				return '#ERROR';
			}
		});
		result.textContent = engine.render(source, values);
	} catch (error) {
		result.textContent = '';
		if (!(error instanceof FormulaError)) throw error;
		firstError = error;
	}
	if (firstError) showError(firstError.message, pointAt(source, firstError.position));
};

const markExample = (selected?: HTMLButtonElement) => {
	for (const button of exampleButtons.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button === selected));
};

const load = (example: Example, button: HTMLButtonElement) => {
	template.value = example.template;
	data.value = JSON.stringify(example.data, null, 2);
	timezone.value = example.timezone ?? localTimezone;
	markExample(button);
	update();
};

for (const example of EXAMPLES) {
	const button = document.createElement('button');
	button.type = 'button';
	button.textContent = example.name;
	button.addEventListener('click', () => load(example, button));
	exampleButtons.append(button);
}

for (const field of [template, data])
	field.addEventListener('input', () => {
		markExample();
		update();
	});
timezone.addEventListener('change', update);

install.addEventListener('click', async () => {
	await navigator.clipboard.writeText('npm install curlycalc');
	install.textContent = 'Copied';
	setTimeout(() => (install.textContent = 'npm install curlycalc'), 1200);
});

exampleButtons.querySelector('button')!.click();
