import React from 'react';
import {ModalDialog} from '../../shared/ModalDialog.jsx';
import {marketDisplayPrice} from '../../shared/marketModel.jsx';
import {formatMarketNumber} from '../../shared/format.jsx';
import {failureText} from '../../lib/requestError.js';
import {alertCopy} from './alertCopy.js';
import './priceAlert.css';

const upper = value => String(value || '').trim().toUpperCase();
const price = value => value === '' ? null : Number(value);

/** A price alert for a share, chosen here or already known from a row or its card. */
export function PriceAlertDialog({ticker: given, lang, rows, favorites, hasProAccess, pricesMuted, onSave, onClose}) {
  const copy = alertCopy(lang), id = React.useId();
  const [ticker, setTicker] = React.useState(given || '');
  const row = rows.find(item => item.ticker === upper(ticker));
  const favorite = favorites.find(item => upper(item.ticker) === upper(ticker));
  const [form, setForm] = React.useState({above: '', below: ''});
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const known = favorite?.ticker;
  React.useEffect(() => {
    setForm({above: favorite?.price_alert_above ?? '', below: favorite?.price_alert_below ?? ''});
    setError('');
  }, [known]); // eslint-disable-line react-hooks/exhaustive-deps
  const field = name => ({value: form[name], onChange: event => { setError(''); setForm(now => ({...now, [name]: event.target.value})); }});

  const send = async (settings, message) => {
    setBusy(true); setError('');
    try { await onSave(upper(ticker), row?.name || favorite?.company_name, settings, message); }
    catch (failure) { setError(failureText(failure, copy.failed)); setBusy(false); }
  };
  const submit = event => {
    event.preventDefault();
    const above = price(form.above), below = price(form.below);
    if (!row && !favorite) setError(copy.unknown);
    else if (above === null && below === null) setError(copy.empty);
    else if (above !== null && below !== null && above <= below) setError(copy.crossed);
    else send({price_alert_enabled: true, price_alert_above: above, price_alert_below: below}, copy.saved(upper(ticker)));
  };
  const last = row && marketDisplayPrice(row);
  const above = price(form.above), below = price(form.below);
  const met = !last ? null : above !== null && last >= above ? copy.metAbove : below !== null && last <= below ? copy.metBelow : null;
  return <ModalDialog title={copy.title} closeLabel={copy.close} onClose={onClose} busy={busy}>
    <form className="price-alert" onSubmit={submit}>
      {given ? <p className="price-alert-share"><b>{given}</b> <span>{row?.name || favorite?.company_name}</span></p>
        : <label className="modal-field">{copy.ticker}<input data-autofocus required list={`${id}list`} maxLength={40} autoComplete="off" placeholder="HMKB" value={ticker} onChange={event => setTicker(event.target.value)} />
          <datalist id={`${id}list`}>{rows.filter(item => item.type !== 'bond').map(item => <option key={item.ticker} value={item.ticker}>{item.name}</option>)}</datalist></label>}
      {(row || favorite) && <p className="price-alert-now">{copy.now}: <b>{last ? `${formatMarketNumber(last, lang)} UZS` : copy.noPrice}</b></p>}
      <div className="price-alert-prices">
        <label className="modal-field">{copy.above}<input data-autofocus={given ? '' : undefined} type="number" min="0" step="any" inputMode="decimal" {...field('above')} /></label>
        <label className="modal-field">{copy.below}<input type="number" min="0" step="any" inputMode="decimal" {...field('below')} /></label>
      </div>
      {(row && !favorite || !hasProAccess || pricesMuted) && <p className="price-alert-note">{[row && !favorite && copy.adds, !hasProAccess ? copy.pro : pricesMuted && copy.muted].filter(Boolean).join(' ')}</p>}
      {met && <p className="price-alert-note" role="status">{met}</p>}
      {error && <p className="price-alert-error" role="alert">{error}</p>}
      <div className="modal-dialog-actions">
        <button type="submit" className="is-primary" disabled={busy}>{busy ? copy.saving : copy.save}</button>
        {favorite?.price_alert_enabled && <button type="button" disabled={busy} onClick={() => send({price_alert_enabled: false}, copy.turnedOff(upper(ticker)))}>{copy.off}</button>}
      </div>
    </form>
  </ModalDialog>;
}
