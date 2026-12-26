import React from 'react';
import { ModalDialog } from '../../shared/ModalDialog.jsx';
import { portfolioCopy } from './copy.js';
import { TransactionForm } from './TransactionForm.jsx';
import { portfolioChanged, usePortfolio } from './usePortfolio.js';

/** The portfolio's own record form over any page: from a row, its card or «+ Создать». */
export function TradeDialog({ start, priceOf, lang, apiFetch, onSaved, onClose }) {
  const text = portfolioCopy(lang);
  const { data, loading, refreshError, refresh } = usePortfolio(apiFetch, true);
  const [saving, setSaving] = React.useState(false);
  return <ModalDialog title={text('record')} closeLabel={text('cancel')} onClose={onClose} busy={saving} wide>
    {data ? <TransactionForm bare start={start} priceOf={priceOf} lang={lang} instruments={data.instruments || []} apiFetch={apiFetch} text={text} onCancel={onClose}
      beginMutation={() => setSaving(true)} endMutation={() => setSaving(false)}
      onSaved={() => { portfolioChanged(); onSaved(text('saved')); }} />
      : loading ? <p role="status">{text('loading')}</p>
      : refreshError && <p role="alert">{text('failed')} <button type="button" className="secondary-btn" onClick={refresh}>{text('retry')}</button></p>}
  </ModalDialog>;
}
