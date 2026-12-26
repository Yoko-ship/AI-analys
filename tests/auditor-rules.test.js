import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { RULES, findingTitle } from '../frontend/src/admin/auditorRules.js';

test('every rule of the auditor is worded in Uzbek and English', () => {
  const codes = [...readFileSync(new URL('../audit/rules.py', import.meta.url), 'utf8').matchAll(/Rule\("([A-Z]+-\d+)"/g)].map(m => m[1]);
  assert.ok(codes.length > 90);
  assert.deepEqual(Object.keys(RULES).sort(), [...new Set(codes)].sort());
  for (const words of Object.values(RULES)) assert.ok(words.length === 2 && words.every(w => w && !/[а-я]/i.test(w)));
});

test('a finding keeps the auditor\'s own words in Russian', () => {
  const finding = { rule: 'FIN-04', message: 'валовая прибыль больше выручки' };
  assert.equal(findingTitle(finding, 'ru'), finding.message);
  assert.equal(findingTitle(finding, 'en'), 'Failed check: gross profit is not above revenue');
});
