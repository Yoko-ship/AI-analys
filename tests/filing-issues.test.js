import assert from 'node:assert/strict';
import test from 'node:test';
import { filingIssues } from '../frontend/src/lib/filingIssues.js';

test('a reader sees words about a filing and never the code of a check', () => {
  for (const lang of ['ru', 'uz', 'en']) for (const code of ['FALSE_ZERO', 'LINE_CHECK_FAILED', 'A_CHECK_ADDED_LATER']) {
    const said = filingIssues([{ code }, { code }], lang);
    assert.ok(said.length > 10 && !/[A-Z]+_[A-Z]+/.test(said), said);
  }
  assert.equal(filingIssues(undefined, 'ru'), '');
});
