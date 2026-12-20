import {test} from 'node:test';
import assert from 'node:assert/strict';
import {issuerDisplayName} from '../frontend/src/lib/issuerDisplayName.js';

test('issuer identity uses published short names and preserves full-name fallbacks',()=>{
  assert.equal(issuerDisplayName({company_name:'Full legal issuer',short_name:'Published short name'}),'Published short name');
  assert.equal(issuerDisplayName({company_name:'Full legal issuer',name:'Short issuer'}),'Short issuer');
  assert.equal(issuerDisplayName({name:'Universal Bank'}),'Universal Bank');
  assert.equal(issuerDisplayName({},'HMKB'),'HMKB');
});

test('quoted Uzbek legal names expose the issuer without splitting apostrophes',()=>{
  assert.equal(issuerDisplayName({name:'Chet el kapitali ishtirokidagi "Hamkorbank" aksiyadorlik tijorat banki'}),'Hamkorbank');
  assert.equal(issuerDisplayName({name:'“O‘zbekiston metallurgiya kombinati” aksiyadorlik jamiyati'}),'O‘zbekiston metallurgiya kombinati');
  assert.equal(issuerDisplayName({name:'"O\'zpartamponaj" aksiyadorlik jamiyati'}),"O'zpartamponaj");
  assert.equal(issuerDisplayName({name:"O'zbekiston pochtasi"}),"O'zbekiston pochtasi");
});

// Names as the catalogue lists them (openinfo, 2026-11): an unquoted name ends
// in its legal form, which the reader does not need («Kvarts AJ» → «Kvarts»).
test('an unquoted legal name drops the trailing legal form, a name that is only a word is kept',()=>{
  assert.equal(issuerDisplayName({name:'Kvarts AJ'}),'Kvarts');
  assert.equal(issuerDisplayName({name:"O'zmetkombinat AJ"}),"O'zmetkombinat");
  assert.equal(issuerDisplayName({name:'Agrobank ATB'}),'Agrobank');
  assert.equal(issuerDisplayName({name:'Saneg MChJ QK'}),'Saneg');
  assert.equal(issuerDisplayName({name:'Navoiyazot aksiyadorlik jamiyati'}),'Navoiyazot');
  assert.equal(issuerDisplayName({name:'Кварц АО'}),'Кварц');
  assert.equal(issuerDisplayName({name:'АО Кварц'}),'Кварц');
  // Bank, an ordinary word and the whole name are never cut.
  assert.equal(issuerDisplayName({name:'Tenge Bank'}),'Tenge Bank');
  assert.equal(issuerDisplayName({name:"O'zbekneftgaz"}),"O'zbekneftgaz");
  assert.equal(issuerDisplayName({name:'AJ'}),'AJ');
  assert.equal(issuerDisplayName({name:'Ajax Group'}),'Ajax Group');
});

// The prototype writes a name filed in capitals as a name: «Garant Bank».
test('a name filed in capitals reads in title case; short acronyms and mixed case are kept',()=>{
  assert.equal(issuerDisplayName({name:'GARANT BANK'}),'Garant Bank');
  assert.equal(issuerDisplayName({name:'"O\'ZTEMIRYOLKONTEYNER" aksiyadorlik jamiyati'}),"O'ztemiryolkonteyner");
  assert.equal(issuerDisplayName({name:'"DORI-DARMON" aksiyadorlik kompaniyasi'}),'Dori-Darmon');
  assert.equal(issuerDisplayName({name:"ALSKOM SUG'URTA KOMPANIYASI"}),"Alskom Sug'urta Kompaniyasi");
  assert.equal(issuerDisplayName({name:'«TASHGIPROGOR» Aksiyadorlik jamiyati'}),'Tashgiprogor');
  assert.equal(issuerDisplayName({name:'АГМК'}),'АГМК');
  assert.equal(issuerDisplayName({name:'UZEX'}),'UZEX');
  assert.equal(issuerDisplayName({name:'UZ AUTO'}),'UZ AUTO');
  assert.equal(issuerDisplayName({name:'UzAuto Motors'}),'UzAuto Motors');
  assert.equal(issuerDisplayName({},'HMKB'),'HMKB');
});
