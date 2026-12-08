import test from 'node:test';
import assert from 'node:assert/strict';
import { canOpenCatalog } from '../frontend/src/session/catalogAccess.js';

test('guests can preview the catalog only on loopback development servers', () => {
  for (const hostname of ['localhost', '127.0.0.1', '[::1]']) {
    assert.equal(canOpenCatalog({}, {development: true, hostname}), true);
    assert.equal(canOpenCatalog({}, {development: false, hostname}), false);
  }
  for (const hostname of ['uzstock.uz', '192.168.1.10', 'localhost.example.com', '127.0.0.1.example.com', '']) {
    assert.equal(canOpenCatalog({}, {development: true, hostname}), false);
  }
});

test('ordinary builds require a token and verified admin for catalog access', () => {
  for (const session of [{}, {token:'pending'}, {user:{is_admin:true}}, {token:'member',user:{is_admin:false}}]) {
    assert.equal(canOpenCatalog(session), false);
  }
  assert.equal(canOpenCatalog({token:'admin',user:{is_admin:true}}), true);
});
