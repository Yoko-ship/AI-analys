import React from 'react';
import {safeHref} from '../../../lib/safeHref.js';
import {qualityReason} from '../financialColumnQuality.js';
import {amount,selectedColumn,fieldValue,notesPages,ratioColumn} from './model.js';
import {RatioInfo} from '../../../shared/RatioInfo.jsx';
import {ratioGroups} from '../../../lib/ratioGroups.js';

export function Ratios({data,t,format,open,lang,compact=false}) {
  const column=selectedColumn(data),ratios=(data.ratios||[]).filter(r=>r.cells?.[ratioColumn(data,r)?.key]?.quality!=='not_applicable');
  const groups=ratioGroups(ratios,data.display_template==='bank');
  return <section className="investor-panel investor-pad">
    <div className="investor-panel-head"><div><small>RAT / IFRS</small><h2>{t('Финансовые коэффициенты','Moliyaviy koeffitsiyentlar','Financial ratios')}</h2><p>{column?.label}</p></div></div>
    {groups.map(group=><section key={group.id} aria-label={t(...group.label)}>
      {(groups.length>1||group.id==='bank')&&<h3>{t(...group.label)}</h3>}
      <div className="investor-ratios">{(compact&&group.id==='general'?group.rows.slice(0,4):group.rows).map(row=>{
        const selected=ratioColumn(data,row),cell=row.cells?.[selected?.key];
        return <article key={row.id}><div>{row.label} <RatioInfo name={row.label} field={row.metric_id} formula={cell?.formula} lang={lang}/></div>
          <button type="button" className="investor-number" onClick={()=>open(row,cell,selected)}>{format(amount(cell,row.unit))}{cell?.value!=null?(row.unit==='percent'?'%':row.unit==='ratio'?'×':row.unit==='UZS_per_share'?' UZS':row.unit==='UZS_thousand'?t(' млрд UZS',' mlrd UZS',' billion UZS'):''):''}</button>
          <small>{selected?.label}</small>{cell?.reason&&<small>{qualityReason(cell.reason,t)}</small>}
        </article>;
      })}</div>
    </section>)}
    {!ratios.length&&<p>{t('Нет подтверждённых расчётов за выбранный период.','Tanlangan davr uchun tasdiqlangan hisoblar yo‘q.','No verified calculations for the selected period.')}</p>}
  </section>;
}
export function Notes({data,t}) {
  const pages=notesPages(data);
  return <section className="investor-panel investor-pad"><small>IFRS / {t('Примечания','Izohlar','Notes')}</small><h2>{t('Расшифровки и пояснения','Tafsilotlar va tushuntirishlar','Disclosures and explanations')}</h2>{pages.length?pages.map((page,i)=><details className="investor-note" key={i}><summary>{t('Примечания · страница','Izohlar · sahifa','Notes · page')} {page.page??'—'} · {page.period}</summary><pre>{page.text||t('Текст не распознан. Откройте исходный документ.','Matn aniqlanmadi. Asl hujjatni oching.','Text is not available. Open the source document.')}</pre>{page.url&&<a href={safeHref(page.url)+(page.page?`#page=${page.page}`:'')} target="_blank" rel="noreferrer">{t('Открыть PDF','PDF ochish','Open PDF')}</a>}</details>):<p className="investor-empty">{t('Примечания за выбранную дату не загружены или не проверены.','Tanlangan sana uchun izohlar yuklanmagan yoki tekshirilmagan.','Notes for the selected date have not been imported or verified.')}</p>}</section>;
}
export function DebtLiquidity({data,t,format,open}) {
  const column=selectedColumn(data,'stock');
  const fields=data.display_template==='bank'?['cash','customerDeposits','bankInterbankLiab','borrowing']:['cash','debtShort','debtLong','currentLiabilities'];
  return <section className="investor-panel investor-pad"><h2>{t('Долг и ликвидность','Qarz va likvidlik','Debt and liquidity')}</h2><p className="investor-muted">{column?.end} · {t('млрд UZS','mlrd UZS','billion UZS')}</p><dl className="investor-quality">{fields.map(field=>{const row=data.statements.bs.flatMap(g=>g.rows).find(r=>r.field===field);return row?<div key={field}><dt>{row.label}</dt><dd><button type="button" className="investor-number" onClick={()=>open(row,row.cells[column?.key],column)}>{format(amount(row.cells[column?.key],row.unit))}</button></dd></div>:null;})}</dl><p className="investor-muted">{t('Отсутствующее значение не означает отсутствие долга. Ограничения на денежные средства проверяйте по примечаниям.','Qiymat yo‘qligi qarz yo‘qligini anglatmaydi. Pul mablag‘lari cheklovlarini izohlardan tekshiring.','A missing value does not imply no debt. Check the notes for restrictions on cash.')}</p></section>;
}
export function Quality({data,t,format}) {
  const column=selectedColumn(data,'stock'),parts=['assets','equity','liabilities'].map(f=>fieldValue(data,f,column)),complete=parts.every(v=>v!=null),delta=complete?parts[0]-parts[1]-parts[2]:null;
  const cells=(data.rows||[]).flatMap(r=>Object.values(r.cells||{})),audits=[...new Set(cells.map(c=>c.audit_status).filter(Boolean))];
  return <div className="investor-grid"><section className="investor-panel investor-pad"><h2>{t('Проверка отображаемых данных','Ko‘rsatilgan ma’lumotlarni tekshirish','Displayed data quality')}</h2><dl className="investor-quality">
    <div><dt>{t('Первоисточники','Birlamchi manbalar','Source coverage')}</dt><dd>{data.coverage?.complete?t('Полное покрытие','To‘liq qamrov','Complete'):t('Частичное покрытие','Qisman qamrov','Partial')}</dd></div>
    <div><dt>{t('Аудиторское мнение','Auditor xulosasi','Audit status')}</dt><dd>{audits.length?audits.join(', '):t('Не подтверждено','Tasdiqlanmagan','Not verified')}</dd></div>
    <div><dt>{t('Стандарт / периметр','Standart / qamrov','Standard / scope')}</dt><dd>IFRS · {data.scope}</dd></div>
    <div><dt>TTM / BS</dt><dd>{t('TTM только для потоков','TTM faqat oqimlar uchun','TTM applies only to flows')}</dd></div>
  </dl>{(data.coverage?.issues||[]).map(code=><p key={code} className="investor-muted">{qualityReason(code,t)}</p>)}{(data.issues||[]).map((issue,i)=><p key={i}>{issue.period_end} · {qualityReason(issue.code,t)}</p>)}</section>
  <section className="investor-panel investor-pad"><h2>{t('Активы = капитал + обязательства','Aktivlar = kapital + majburiyatlar','Assets = equity + liabilities')}</h2><p>{column?.end}</p><strong className="investor-check-value">{delta==null?'—':format(Math.abs(delta))}</strong><p>{delta==null?t('Не хватает проверенных исходных значений для сверки.','Solishtirish uchun tekshirilgan qiymatlar yetarli emas.','Verified inputs are missing for this check.'):Math.abs(delta)<=.000001?t('Равенство выполнено в пределах точности источника.','Manba aniqligi doirasida tenglik bajarilgan.','Balances reconcile within source precision.'):t('Обнаружено расхождение.','Tafovut aniqlandi.','A discrepancy was found.')}</p><p className="investor-muted">{t('млрд UZS','mlrd UZS','billion UZS')}</p></section></div>;
}
