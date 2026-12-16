import React from 'react';
import {useCatalogRequests} from '../../shared/CatalogData.jsx';
import {incomeFlow} from './incomeFlow.js';
import {axisTicks, bridgeSteps, comparisonColumn, comparisonRows, comparisonUrl, contradictsItself, incomePeriods, incomeRows, marginSeries, periodLabel} from './incomeDashboard.js';
import {LINE_LABELS, LOSS_LABELS, TOTAL_LABELS} from './IncomeSankey.jsx';
import './incomeDashboard.css';

const MARGIN_LABELS = {
  gross_profit: ['Валовая', 'Yalpi', 'Gross'],
  operating_income: ['Операционная', 'Operatsion', 'Operating'],
  net_income: ['Чистая', 'Sof', 'Net'],
};
const BANK_MARGIN_LABELS = {
  net_interest_before_ecl: ['Чист. проц. доход / проц. доходы', 'Sof foiz / foiz daromadi', 'Net interest / interest income'],
  net_income: ['Прибыль / все доходы', 'Foyda / barcha daromad', 'Profit / total income'],
};

// One line per bar: the full filed name stays in the tooltip and the table.
const SHORT_LABELS = {
  cost_of_sales: ['Себестоимость', 'Tannarx', 'Cost of sales'],
  operating_income: ['Операц. прибыль', 'Operatsion foyda', 'Operating profit'],
  other_operating_income: ['Прочие опер. доходы', 'Boshqa oper. daromad', 'Other oper. income'],
  other_operating_expense: ['Прочие опер. расходы', 'Boshqa oper. xarajat', 'Other oper. costs'],
  operating_expenses: ['Опер. расходы', 'Oper. xarajatlar', 'Operating costs'],
  admin_expense: ['Админ. расходы', 'Ma’muriy xarajatlar', 'Admin costs'],
  selling_expense: ['Расходы на сбыт', 'Sotish xarajatlari', 'Selling costs'],
  fx_expense: ['Курсовые разницы', 'Kurs tafovutlari', 'FX losses'],
  other_finance_cost: ['Прочие фин. расходы', 'Boshqa mol. xarajat', 'Other fin. costs'],
  net_interest_before_ecl: ['Чистый проц. доход', 'Sof foiz daromadi', 'Net interest income'],
  net_interest_after_ecl: ['После кредит. потерь', 'Zararlardan keyin', 'After credit losses'],
  income_before_opex: ['До опер. расходов', 'Oper. xarajatgacha', 'Before oper. costs'],
  noninterest_income: ['Непроц. доходы', 'Foizsiz daromadlar', 'Non-interest inc.'],
  noninterest_expense: ['Непроц. расходы', 'Foizsiz xarajatlar', 'Non-interest costs'],
  net_insurance_revenue: ['Страховая выручка', 'Sug‘urta tushumi', 'Insurance revenue'],
  insurance_cost: ['Страховые расходы', 'Sug‘urta xarajatlari', 'Insurance costs'],
  other_profit_payments: ['Платежи из прибыли', 'Foydadan to‘lovlar', 'Profit payments'],
  extraordinary_profit: ['Чрезвычайный итог', 'Favqulodda natija', 'Extraordinary'],
  difference: ['Несверенная разница', 'Solishtirilmagan', 'Unreconciled'],
};

function useWidth(initial) {
  const ref = React.useRef(null);
  const [width, setWidth] = React.useState(initial);
  React.useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(200, Math.trunc(entry.contentRect.width))));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

function Bridge({steps, label, short, amount, caption, title, empty}) {
  const heading = React.useId();
  const edges = (steps || []).flatMap(step => [step.start, step.end]);
  const low = Math.min(0, ...edges), span = Math.max(0, ...edges) - low || 1;
  const at = value => (value - low) / span * 100;
  return <section className="idb-card" aria-labelledby={heading}>
    <h3 id={heading}>{title}</h3><p className="idb-caption">{caption}</p>
    {!steps ? <p className="idb-empty" role="status">{empty}</p> : <ol className="idb-bridge">{steps.map((step, i) => {
      const kind = step.total ? 'total' : step.id === 'difference' ? 'difference' : step.value < 0 ? 'minus' : 'plus';
      return <li key={i} data-step={step.id} className={`is-${kind}`} title={`${label(step)}: ${amount(step.value, !step.total)}`}>
        <span className="idb-name">{short(step)}</span>
        <span className="idb-track" aria-hidden="true">
          <i className="idb-zero" style={{left: `${at(0)}%`}}/>
          <i className="idb-bar" style={{left: `${at(Math.min(step.start, step.end))}%`, width: `${Math.abs(step.value) / span * 100}%`}}/>
        </span>
        <span className="idb-amount">{amount(step.value, !step.total)}</span>
      </li>;
    })}</ol>}
  </section>;
}

const PLOT = {top: 12, bottom: 24, left: 8};

function Margins({series, title, percent, t}) {
  const heading = React.useId();
  const [ref, width] = useWidth(420);
  const [active, setActive] = React.useState(null);
  const {slots, lines, form} = series;
  const name = id => t(...((form === 'BANK_PL' ? BANK_MARGIN_LABELS : MARGIN_LABELS)[id]));
  const values = lines.flatMap(line => line.values).filter(value => value != null);
  const ticks = axisTicks(Math.min(0, ...values), Math.max(0, ...values));
  const low = ticks[0], high = ticks.at(-1), span = high - low || 1;
  const height = width < 400 ? 165 : 300;
  const tick = value => percent(value, span < 4 ? 1 : 0);
  const right = 12 + 7 * Math.max(...ticks.map(value => tick(value).length));
  const step = (width - PLOT.left - right) / Math.max(1, slots.length);
  const x = i => PLOT.left + step * (i + .5);
  const y = value => PLOT.top + (high - value) / span * (height - PLOT.top - PLOT.bottom);
  const every = Math.ceil(64 / step);
  // Without a pointer or focus the latest period is read out.
  const latest = slots.findLastIndex((_, i) => lines.some(line => line.values[i] != null));
  const shown = active ?? Math.max(0, latest);
  const reading = i => lines.map(line => `${name(line.id)} ${percent(line.values[i])}`).join(', ');
  return <section className="idb-card" aria-labelledby={heading}>
    <h3 id={heading}>{title}</h3>
    {lines.length > 0 && <div className="idb-legend" data-testid="margin-reading" aria-live="polite"><strong>{slots[shown].label}</strong>{lines.map((line, n) =>
      <span key={line.id} className={`idb-series-${n + 1}`}><i/>{name(line.id)} <b>{percent(line.values[shown])}</b></span>)}</div>}
    <div className="idb-plot" ref={ref} onPointerLeave={() => setActive(null)}>
      {lines.length === 0 ? <p className="idb-empty">{t('Недостаточно данных для маржи.', 'Marja uchun ma’lumot yetarli emas.', 'Not enough data for margins.')}</p> : <>
      <svg role="img" aria-label={title} width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
        {ticks.map(value => <g key={value}><line className={value === 0 ? 'idb-axis' : 'idb-grid'} x1={PLOT.left} x2={width - right} y1={y(value)} y2={y(value)}/>
          <text x={width - right + 6} y={y(value) + 4}>{tick(value)}</text></g>)}
        {slots.map((slot, i) => (slots.length - 1 - i) % every === 0 && <text key={slot.key} x={x(i)} y={height - 6} textAnchor="middle">{slot.label}</text>)}
        {active != null && <line className="idb-cursor" x1={x(active)} x2={x(active)} y1={PLOT.top} y2={height - PLOT.bottom}/>}
        {lines.map((line, n) => <g key={line.id} className={`idb-series-${n + 1}`}>
          {line.values.map((value, i) => value != null && line.values[i - 1] != null && <line key={i} className="idb-line" x1={x(i - 1)} y1={y(line.values[i - 1])} x2={x(i)} y2={y(value)}/>)}
          {line.values.map((value, i) => value != null && <circle key={i} cx={x(i)} cy={y(value)} r="4"/>)}
        </g>)}
      </svg>
      <div className="idb-targets" style={{left: PLOT.left, right, gridTemplateColumns: `repeat(${slots.length}, 1fr)`}}>
        {slots.map((slot, i) => <button key={slot.key} type="button" aria-label={`${slot.label}: ${reading(i)}`}
          onPointerEnter={() => setActive(i)} onFocus={() => setActive(i)} onBlur={() => setActive(null)} onClick={() => setActive(i)}/>)}
      </div></>}
    </div>
  </section>;
}

/** Last year's interval for a year-to-date period, read only when this feed lacks it. */
function useComparison(data, active, interimUrl) {
  const {read} = useCatalogRequests();
  const own = comparisonColumn(active, data.columns);
  const url = active?.basis === 'ytd' && !own ? comparisonUrl(interimUrl, active) : null;
  const [loaded, setLoaded] = React.useState(null);
  React.useEffect(() => {
    if (!url) return undefined;
    let alive = true;
    const controller = new AbortController();
    read(url, {signal: controller.signal, validate: payload => payload?.ok === true})
      .then(payload => alive && setLoaded({url, payload}), () => alive && setLoaded({url, failed: true}));
    return () => { alive = false; controller.abort(); };
  }, [url, read]);
  if (!url) return {payload: data, column: own};
  if (loaded?.url !== url) return {loading: true};
  return loaded.failed ? {failed: true} : {payload: loaded.payload, column: comparisonColumn(active, loaded.payload.columns)};
}

/**
 * With `period` the flow diagram above leads: it shows the same steps as the
 * bridge and picks the period, so only the margins and the comparison follow.
 */
export function IncomeDashboard({data, interimUrl, lang, t, showDifference = false, period: followed}) {
  const [selected, setSelected] = React.useState('');
  const picker = React.useRef(null);
  const periods = React.useMemo(() => incomePeriods(data), [data]);
  const series = React.useMemo(() => marginSeries(data), [data]);
  const flows = React.useMemo(() => Object.fromEntries(periods.map(period => [period.key, incomeFlow(incomeRows(data), period.key)])), [data, periods]);
  const follows = followed !== undefined;
  const active = follows ? periods.find(period => period.key === followed) : periods.find(period => period.key === selected) || periods.at(-1);
  const comparison = useComparison(data, active, interimUrl);
  React.useEffect(() => {
    if (picker.current) picker.current.scrollLeft = picker.current.scrollWidth;
  }, [periods]);
  const annual = data.freq === 'annual';
  const locale = lang === 'en' ? 'en-US' : lang === 'uz' ? 'uz-UZ' : 'ru-RU';
  const number = (value, places, signed) => {
    if (value == null) return '—';
    const text = Math.abs(value).toLocaleString(locale, {minimumFractionDigits: places, maximumFractionDigits: places});
    const zero = !/[1-9]/.test(text);
    return (zero ? '' : value < 0 ? '−' : signed ? '+' : '') + text;
  };
  const percent = (value, places = 1, signed = false) => value == null ? '—' : `${number(value, places, signed)}%`;
  const margins = <Margins series={series} percent={percent} t={t}
    title={annual ? t('Маржинальность по годам', 'Yillar bo‘yicha marja', 'Margins by year') : t('Маржинальность по периодам', 'Davrlar bo‘yicha marja', 'Margins by period')}/>;
  // The diagram already says which lines a period lacks.
  if (!active && follows) return periods.length > 0 ? <div className="income-dashboard" data-testid="income-dashboard">{margins}</div> : null;
  if (!active && data.freq === 'quarter') return <p className="idb-empty" role="status">{t('В отчётах нет сумм за отдельные кварталы. Выберите «Годовые» или «6M / 9M».',
    'Hisobotlarda alohida chorak summalari yo‘q. «Yillik» yoki «6M / 9M»ni tanlang.', 'The filings carry no standalone quarter amounts. Choose “Annual” or “6M / 9M”.')}</p>;
  if (!active) return <p className="idb-empty" role="status">{t('Для моста от доходов к прибыли не хватает строк отчёта.',
    'Daromaddan foydagacha sxema uchun hisobot satrlari yetarli emas.', 'The filing lacks the lines needed for an income-to-profit bridge.')}</p>;

  const flow = flows[active.key];
  const explained = showDifference || flow.issues.length > 0;
  const steps = bridgeSteps(flow);
  const unexplained = steps.some(step => step.id === 'difference');
  const visible = explained ? steps : steps.filter(step => step.id !== 'difference');
  const rows = comparisonRows(data, active.key, comparison.payload, comparison.column?.key);
  const compared = rows.some(row => row.previous != null);

  // Source amounts are in thousands of UZS.
  const largest = Math.max(...steps.filter(step => step.total).map(step => Math.abs(step.value)));
  const billions = largest >= 1e6, scale = billions ? 1e6 : 1e3;
  const unit = billions ? t('млрд сум', 'mlrd so‘m', 'UZS bn') : t('млн сум', 'mln so‘m', 'UZS mn');
  const digits = largest / scale < 10 ? 2 : 1;
  const amount = (value, signed) => number(value == null ? null : value / scale, digits, signed);
  // Beyond tenfold a percentage only says the base was tiny.
  const change = value => value > 1000 ? '>1000%' : value < -1000 ? '<−1000%' : percent(value, 1, true);
  const label = step => t(...((step.total ? (step.value < 0 && LOSS_LABELS[step.id]) || TOTAL_LABELS[step.id] : LINE_LABELS[step.id]) || [step.label, step.label, step.label]));
  const unreconciled = t('Итоги в отчёте не сходятся', 'Hisobot jamlari mos emas', 'Filed totals do not reconcile');

  return <div className="income-dashboard" data-testid="income-dashboard">
    {follows ? margins : <>
    <div className="idb-periods" role="group" aria-label={t('Период', 'Davr', 'Period')} ref={picker}>{periods.map(period =>
      <button key={period.key} type="button" aria-pressed={period.key === active.key} onClick={() => setSelected(period.key)}
        title={flows[period.key].issues.length > 0 ? unreconciled : undefined}>{periodLabel(period)}{flows[period.key].issues.length > 0 && <span className="idb-flag"><span aria-hidden="true"> ⚑</span><span className="sr-only"> {unreconciled}</span></span>}</button>)}</div>
    <div className="idb-charts">
      <Bridge steps={contradictsItself(flow) ? null : visible} label={label}
        short={step => SHORT_LABELS[step.id] && !(step.total && step.value < 0 && LOSS_LABELS[step.id]) ? t(...SHORT_LABELS[step.id]) : label(step)} amount={amount} title={t('Мост: от доходов к чистой прибыли', 'Daromaddan sof foydagacha', 'Bridge: income to net profit')}
        caption={<><span className="idb-caption-period">{periodLabel(active)} · </span>{unit}</>} empty={t('Строки отчёта за этот период противоречат друг другу, поэтому схема и маржа не строятся. Суммы из отчёта — в таблице ниже.',
          'Bu davr hisobot satrlari bir-biriga zid, shuning uchun sxema va marja tuzilmaydi. Hisobotdagi summalar quyidagi jadvalda.',
          'The filed lines for this period contradict each other, so no bridge or margin is drawn. The filed amounts are in the table below.')}/>
      {margins}
    </div>
    {flow.issues.length > 0 && !contradictsItself(flow) && <p className="idb-caption idb-flag">⚑ {unreconciled}: {periodLabel(active)}</p>}
    {unexplained && !explained && !contradictsItself(flow) && <p className="idb-caption">{t('Строки отчёта не полностью объясняют разницу между итогами.', 'Hisobot satrlari jamilar orasidagi farqni to‘liq tushuntirmaydi.', 'The filed lines do not fully explain the gap between the totals.')}</p>}
    </>}
    <div className="idb-card idb-table">
      <table data-own-export>
        <caption>{t('Отчёт о прибылях', 'Foyda hisoboti', 'Income statement')} · {periodLabel(active)}{compared && ` ${t('к', '/', 'vs')} ${periodLabel(comparison.column)}`} · {unit}</caption>
        <thead><tr><th scope="col">{t('Строка отчёта', 'Hisobot satri', 'Filing line')}</th><th scope="col">{periodLabel(active)}</th>
          {compared && <><th scope="col">{periodLabel(comparison.column)}</th><th scope="col">{t('Изм.', 'O‘zg.', 'Change')}</th></>}</tr></thead>
        <tbody>{rows.map(row => <tr key={row.id} className={row.total ? 'is-total' : row.part ? 'is-part' : undefined}>
          <th scope="row">{row.label}{row.flagged && <span title={t('Требует проверки', 'Tekshirish kerak', 'Needs review')}> ⚑</span>}</th>
          <td>{amount(row.current)}</td>
          {compared && <><td>{amount(row.previous)}</td>
            <td className={row.expense ? undefined : row.change > 0 ? 'is-up' : row.change < 0 ? 'is-down' : undefined}
              title={row.change == null && row.current != null && row.previous != null ? t('Процент не считается от нулевой или отрицательной базы', 'Nol yoki manfiy bazadan foiz hisoblanmaydi', 'No percentage from a zero or negative base') : undefined}>{change(row.change)}</td></>}
        </tr>)}</tbody>
      </table>
      {!compared && <p className="idb-caption" role="status">{comparison.loading ? t('Загрузка прошлогоднего периода…', 'O‘tgan yil davri yuklanmoqda…', 'Loading last year’s period…') :
        comparison.failed ? t('Не удалось загрузить прошлогодний период. Обновите экран.', 'O‘tgan yil davri yuklanmadi. Ekranni yangilang.', 'Could not load last year’s period. Refresh this screen.') :
          t('Нет сопоставимого отчёта за прошлый год.', 'O‘tgan yil uchun taqqoslanadigan hisobot yo‘q.', 'No comparable filing for the previous year.')}</p>}
    </div>
  </div>;
}
