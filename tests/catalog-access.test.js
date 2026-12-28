import test from 'node:test';
import assert from 'node:assert/strict';
import { canOpenCatalog, hasCatalogTools } from '../frontend/src/session/catalogAccess.js';
import { offered, openedFunction, openedMarket } from '../frontend/src/lib/siteSwitches.js';
import { ISSUER_FUNCTIONS, MARKET_FUNCTIONS, parseCommand, suggestCommands, tickerIndex } from '../frontend/src/lib/terminalCommands.js';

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

const member = {token:'member', user:{is_admin:false}};
const admin = {token:'admin', user:{is_admin:true}};

test('the open catalog admits whoever may read the site, and nobody else', () => {
  assert.equal(canOpenCatalog(member, {open:true, canRead:true}), true);
  assert.equal(canOpenCatalog(member, {open:false, canRead:true}), false);
  assert.equal(canOpenCatalog(member, {canRead:true}), false); // the switch is not read yet
  assert.equal(canOpenCatalog({}, {open:true, canRead:false}), false);
  assert.equal(canOpenCatalog({}, {open:true, canRead:true}), true); // a guest, once the site reads without an account
  assert.equal(canOpenCatalog(member, {open:true, canRead:true, native:true}), false); // the app keeps its own rule
  for (const env of [{}, {open:false}, {open:true, canRead:true}, {native:true}]) assert.equal(canOpenCatalog(admin, env), true);
});

test('an open catalog hands nobody its administrator tools', () => {
  assert.equal(hasCatalogTools(member, {open:true, canRead:true}), false);
  assert.equal(hasCatalogTools({}, {open:true, canRead:true}), false);
  assert.equal(hasCatalogTools(admin), true);
});

test('screener, monitor, panels and valuation belong to administrators whatever the switches say', () => {
  const codes = list => list.map(f => f.code);
  for (const valuation of [true, false]) {
    const reader = {valuation, tools:false};
    assert.deepEqual(codes(offered(MARKET_FUNCTIONS, reader)), ['CAT', 'LAST', 'HELP']);
    assert.ok(!codes(offered(ISSUER_FUNCTIONS, reader)).includes('FV'));
    assert.equal(offered(ISSUER_FUNCTIONS, reader).length, ISSUER_FUNCTIONS.length - 1);
    assert.equal(openedFunction('FV', reader), 'SUM');
    assert.equal(openedFunction('RV', reader), 'RV');
    for (const code of ['EQS', 'MON', 'PNL', 'ADM']) {
      assert.equal(openedMarket(code, reader), null);
      assert.equal(openedMarket(code, {valuation, tools:true}), code);
    }
  }
  assert.equal(offered(MARKET_FUNCTIONS, {valuation:false, tools:true}).length, MARKET_FUNCTIONS.length);
  assert.equal(openedFunction('FV', {valuation:true, tools:true}), 'FV');
  assert.equal(openedFunction('FV', {valuation:false, tools:true}), 'SUM');
  assert.equal(openedFunction('FV', {valuation:true}), 'SUM'); // a reader nobody vouched for
});

test('to a reader without the tools their codes are ordinary words', () => {
  const companies = [{ticker:'MONT', company_name:'Monolit'}, {ticker:'SQBN', company_name:'SQB'}];
  const index = tickerIndex(companies), markets = offered(MARKET_FUNCTIONS, {tools:false});
  for (const code of ['EQS', 'MON', 'PNL', 'ADM']) {
    assert.deepEqual(parseCommand(code, index, markets).unknown, [code]);
    assert.equal(parseCommand(code, index).market, code);
  }
  assert.equal(parseCommand('HELP', index, markets).market, 'HELP');
  assert.deepEqual(suggestCommands('MON', companies, 'ru', 12, ISSUER_FUNCTIONS, markets).map(s => s.code), ['MONT']);
});
