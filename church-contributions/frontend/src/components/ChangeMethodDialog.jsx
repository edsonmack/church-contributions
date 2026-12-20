import { useEffect, useRef, useState } from 'react';
import { formatTZS } from '../format.js';
import { currentAccount } from '../payMethod';

const OPTIONS = [
  ['CASH', 'Cash'],
  ['MOBILE_MONEY', 'Mobile money'],
  ['BANK', 'Bank'],
];

// Change how a saved payment was paid: cash, mobile money or bank. Who changed it and when is recorded.
export default function ChangeMethodDialog({ payment, onCancel, onConfirm }) {
  const dialogRef = useRef(null);
  const [method, setMethod] = useState('MOBILE_MONEY');
  const [ref, setRef] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (payment && !dialog.open) {
      setMethod(currentAccount(payment));
      setRef(payment.mobileRef || '');
      setError('');
      setBusy(false);
      dialog.showModal();
    } else if (!payment && dialog.open) {
      dialog.close();
    }
  }, [payment]);

  async function submit(e) {
    e.preventDefault();
    const r = ref.trim();
    if (method !== 'CASH' && r && r.length < 4) return setError('The reference is too short. Leave it empty or enter all of it.');
    setBusy(true);
    setError('');
    try {
      await onConfirm({ method, mobileRef: method === 'CASH' ? undefined : r || undefined });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="dialog"
      aria-labelledby="method-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onCancel();
      }}
    >
      {payment && (
        <form onSubmit={submit}>
          <h2 id="method-title">Change how it was paid</h2>
          <p>
            {formatTZS(payment.amount)} from {payment.member.name} for {payment.contributionType.name}.
            The amount and date stay the same.
          </p>
          <fieldset className="field">
            <legend>Paid by</legend>
            <div className="segmented">
              {OPTIONS.map(([key, label]) => (
                <label key={key}>
                  <input type="radio" name="change-method" value={key} checked={method === key} onChange={() => setMethod(key)} />
                  <span>{label}</span>
                </label>
              ))}
            </div>
            {method === 'CASH' && <p className="hint">It will count as cash on hand until a deposit is recorded.</p>}
          </fieldset>
          {method !== 'CASH' && (
            <div className="field">
              <label htmlFor="change-ref">Reference (optional)</label>
              <input id="change-ref" type="text" autoComplete="off" autoCapitalize="characters" value={ref} onChange={(e) => setRef(e.target.value)} />
            </div>
          )}
          {error && <p className="error" role="alert">{error}</p>}
          <div className="dialog-actions">
            <button type="button" className="btn btn-quiet" onClick={onCancel} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save change'}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}
