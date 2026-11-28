import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pages, assertPublicPage } from '../video_worker/capture_contract.mjs';

test('video recordings exclude private catalog and reject access screens', () => {
  assert.equal(pages.catalog, undefined);
  const filler = 'Website navigation and legal footer. '.repeat(12);
  for (const notice of ['Только для администраторов', 'Administrators only', 'Каталог доступен только администраторам.',
    'Just a moment', 'Verify you are human', 'Faqat administratorlar uchun']) {
    assert.throws(() => assertPublicPage(notice + filler));
  }
  assert.throws(() => assertPublicPage('Loading…'));
  assert.doesNotThrow(() => assertPublicPage('Новости рынка. ' + filler));
});
