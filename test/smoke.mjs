import assert from 'node:assert/strict';
import { createEngine } from '../dist/index.js';

const engine = createEngine({ timezone: 'Asia/Jerusalem' });
assert.equal(engine.render('{{formatNumber(0.1 + 0.2, 2)}}', {}), '0.30');
assert.equal(engine.render('{{formatDate("2026-03-26T22:30:00Z", "dd/MM/yyyy")}}', {}), '27/03/2026');
