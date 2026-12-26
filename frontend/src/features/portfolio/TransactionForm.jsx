import React from 'react';
import { still } from '../../shared/motion/arrival.js';
import { formatMarketNumber } from '../../lib/numberFormat.js';
import { QUICK, changeUnit, shownAmount, stepShares, tradeSum, typedShares } from '../../lib/tradeAmount.js';
import { failureText } from '../../lib/requestError.js';
import { portfolioError } from './copy.js';
import './transactionForm.css';

export function tashkentDate() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const part = type => parts.find(p => p.type === type).value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** «Штуки / Лоты», − and +, and the usual amounts (Б.8). The number itself can still be typed. */
function Amount({ shares, onChange, text }) {
  const [unit, setUnit] = React.useState('pieces');
  // What is being typed stays as typed: «1.» must not turn into «1» under the cursor.
  const [typing, setTyping] = React.useState(null);
  const input = React.useRef(null), id = React.useId();
  const set = value => { setTyping(null); onChange(value); };
  const step = by => {
    set(stepShares(shares, unit, by));
    if (!still()) input.current.animate([{ opacity: 0, transform: `translateY(${by * 14}px)` }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' });
  };
  return <div className="trade-amount">
    <label htmlFor={id}>{text('quantity')}</label>
    <div className="trade-choice" role="group" aria-label={text('units')}>
      {['pieces', 'lots'].map(key => <button type="button" key={key} aria-pressed={unit === key} onClick={() => { setUnit(key); set(changeUnit(shares, key)); }}>{text(key)}</button>)}
    </div>
    <div className="trade-stepper">
      <button type="button" aria-label={text('less')} disabled={!(Number(shares) > 0)} onClick={() => step(-1)}>−</button>
      <span><input ref={input} id={id} required type="number" inputMode="decimal" placeholder="0" min="0.000001" max="1000000000000" step="0.000001"
        value={typing ?? shownAmount(shares, unit)} onBlur={() => setTyping(null)}
        onChange={event => { setTyping(event.target.value); onChange(typedShares(event.target.value, unit)); }} /></span>
      <button type="button" aria-label={text('moreOf')} onClick={() => step(1)}>+</button>
    </div>
    <div className="trade-choice" data-uzt-skip role="group" aria-label={text('quick')}>
      {QUICK[unit].map(amount => <button type="button" key={amount} aria-pressed={shownAmount(shares, unit) === String(amount)} onClick={() => set(typedShares(amount, unit))}>{amount}</button>)}
    </div>
  </div>;
}

/** `start` fills a new record in: the share and price of the row or card it was opened from.
 *  `bare` leaves the frame and the title to the dialog around it. */
export function TransactionForm({ transaction, start = null, priceOf = null, bare = false, lang, instruments, apiFetch, text, onCancel, onSaved, beginMutation, endMutation }) {
  const [form, setForm] = React.useState(() => ({
    ticker: transaction?.ticker || start?.ticker || '', kind: transaction?.kind || 'buy',
    trade_date: transaction?.trade_date || tashkentDate(), quantity: String(transaction?.quantity ?? ''),
    price: String(transaction?.price ?? start?.price ?? ''), fees: String(transaction?.fees ?? '0'),
    amount: String(transaction?.amount ?? ''), note: transaction?.note || '',
  }));
  const [key] = React.useState(() => crypto.randomUUID());
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState('');
  const ticker = React.useRef(null), amount = React.useRef(null);
  const busy = React.useRef(false);
  // A share already named leaves only its amount to say.
  React.useEffect(() => { (start?.ticker ? amount.current?.querySelector('input') : ticker.current)?.focus(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const field = name => ({ value: form[name], onChange: e => setForm(prev => ({ ...prev, [name]: e.target.value })) });
  // Naming a share fills in its price, until the reader writes a price of their own.
  const filled = React.useRef('');
  const nameTicker = event => {
    const name = event.target.value, known = priceOf?.(name.trim().toUpperCase());
    setForm(prev => {
      const price = prev.price === '' || prev.price === filled.current ? String(known ?? '') : prev.price;
      if (price !== prev.price) filled.current = price;
      return { ...prev, ticker: name, price };
    });
  };
  const opening = form.kind === 'opening';
  const dividend = form.kind === 'dividend';
  const submit = async event => {
    event.preventDefault();
    if (busy.current) return;
    busy.current = true;
    setSaving(true); setError(''); beginMutation();
    const payload = { ...form, ticker: form.ticker.trim().toUpperCase(),
      trade_date: opening ? null : form.trade_date, quantity: dividend ? '0' : form.quantity,
      price: dividend ? '0' : form.price, fees: opening ? '0' : (form.fees || '0'), amount: dividend ? form.amount : '0',
      ...(transaction ? { version: transaction.version } : { id: key }),
    };
    try {
      const response = await apiFetch(transaction ? `/api/portfolio/transactions/${encodeURIComponent(transaction.id)}` : '/api/portfolio/transactions', {
        method: transaction ? 'PUT' : 'POST', body: JSON.stringify(payload),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.ok) throw new Error(portfolioError(response, body, text));
      await onSaved();
    } catch (err) { setError(failureText(err, text('failed'))); }
    finally { endMutation(); busy.current = false; setSaving(false); }
  };
  const sum = tradeSum(form.quantity, form.price);
  const Frame = bare ? 'div' : 'article';
  return <Frame className={bare ? 'portfolio-form' : 'portfolio-form panel'} aria-labelledby={bare ? undefined : 'portfolio-form-title'}>
    {!bare && <h2 id="portfolio-form-title">{text(transaction ? 'editTitle' : 'record')}</h2>}
    <form onSubmit={submit} onKeyDown={e => { if (e.key === 'Escape' && !saving) onCancel(); }}>
      <fieldset disabled={saving}>
        <div className="portfolio-form-grid">
          <label className="field"><span>{text('kind')}</span><select {...field('kind')}>
            {['buy', 'sell', 'dividend', 'opening'].map(kind => <option value={kind} key={kind}>{text(kind)}</option>)}
          </select></label>
          <label className="field"><span>{text('ticker')}</span><input ref={ticker} required list="portfolio-instruments" maxLength={40} autoComplete="off" placeholder="AGBA" value={form.ticker} onChange={nameTicker} /></label>
          <datalist id="portfolio-instruments">{instruments.map(item => <option key={item.ticker} value={item.ticker}>{item.name}</option>)}</datalist>
          {!opening && <label className="field"><span>{text('tradeDate')}</span><input required type="date" min="1900-01-01" max={tashkentDate()} {...field('trade_date')} /></label>}
          {dividend ? <label className="field"><span>{text('amount')}</span><input required type="number" min="0.000001" max="1000000000000" step="0.000001" {...field('amount')} /></label> : <>
            <div className="trade-amount-row" ref={amount}><Amount shares={form.quantity} text={text} onChange={quantity => setForm(prev => ({ ...prev, quantity }))} /></div>
            <label className="field trade-price"><span>{text(opening ? 'openingPrice' : 'price')}</span><input required type="number" min="0" max="1000000000000" step="0.000001" {...field('price')} /></label>
          </>}
          {!opening && <label className="field"><span>{text('fees')}</span><input type="number" min="0" max="1000000000000" step="0.000001" {...field('fees')} /></label>}
          <label className="field portfolio-note"><span>{text('note')}</span><input maxLength={1000} {...field('note')} /></label>
        </div>
        {!dividend && <p className="trade-sum" role="status">{[form.ticker.trim().toUpperCase(), text('lot')].filter(Boolean).join(', ')} {text('sum')} <b>{sum === null ? '—' : `${formatMarketNumber(sum, lang)} ${text('uzs')}`}</b></p>}
        {(opening || dividend) && <p className="muted">{text(opening ? 'openingHelp' : 'dividendHelp')}</p>}
        {error && <p className="portfolio-error" role="alert">{error}</p>}
        <div className="portfolio-actions"><button type="submit" className="primary-btn">{text(saving ? 'saving' : 'save')}</button><button type="button" className="secondary-btn" onClick={onCancel}>{text('cancel')}</button></div>
      </fieldset>
    </form>
  </Frame>;
}
