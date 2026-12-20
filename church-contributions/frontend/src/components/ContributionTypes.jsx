import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { formatTZS, monthLabel, todayTZ } from '../format.js';
import AmountInput from './AmountInput.jsx';
import MonthField from './MonthField.jsx';

function AddType({ onDone, notify }) {
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  // A one-off contribution counts in the month it is for: this month unless another is picked.
  // A name starting with ADA (repeats every month) is left not tied to a month.
  const [startMonth, setStartMonth] = useState(todayTZ().slice(0, 7));
  const [monthTouched, setMonthTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const nameRef = useRef(null);

  useEffect(() => {
    if (monthTouched) return;
    setStartMonth(/^ADA\b/i.test(name.trim()) ? '' : todayTZ().slice(0, 7));
  }, [name, monthTouched]);

  useEffect(() => {
    setError('');
  }, [name, amount, startMonth]);

  async function submit(e) {
    e.preventDefault();
    setError('');
    if (!name.trim()) return setError('Enter a name, for example Monthly fee.');
    setBusy(true);
    try {
      const body = { name: name.trim() };
      if (amount) body.defaultAmount = Number(amount);
      if (startMonth) body.startMonth = startMonth;
      const { contributionType } = await api.addContributionType(body);
      notify(`Added ${contributionType.name}`);
      setName('');
      setAmount('');
      setMonthTouched(false);
      setStartMonth(todayTZ().slice(0, 7));
      onDone();
      if (nameRef.current) nameRef.current.focus();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <div className="field">
        <label htmlFor="type-name">Name</label>
        <input
          id="type-name"
          ref={nameRef}
          type="text"
          autoComplete="off"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="For example: Monthly fee"
        />
      </div>
      <div className="field">
        <label htmlFor="type-amount">Usual amount in shillings (optional)</label>
        <AmountInput id="type-amount" value={amount} onChange={setAmount} />
        <p className="hint">Leave this empty when the amount changes each time, such as a free will offering.</p>
      </div>
      <div className="field">
        <label htmlFor="type-month">Month it counts in</label>
        <MonthField
          id="type-month"
          value={startMonth}
          onChange={(v) => {
            setMonthTouched(true);
            setStartMonth(v);
          }}
        />
        <p className="hint">
          All its payments count in this month, even if they arrive later. It starts as this month; pick another if
          the collection belongs to a different month. Choose Not tied to a month for a contribution that repeats every
          month, such as ADA.
        </p>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
        {busy ? 'Adding…' : 'Add contribution type'}
      </button>
    </form>
  );
}

// Move every payment of a month-tied type (ADA - AUGUST 2026) onto one type that repeats every month (ADA).
function MovePayments({ type, targets, onDone, onCancel, notify }) {
  const [targetId, setTargetId] = useState('');
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function choose(id) {
    setTargetId(id);
    setPreview(null);
    setError('');
    if (!id) return;
    setBusy(true);
    try {
      setPreview(await api.moveTypePayments(type.id, { targetId: id }));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    setBusy(true);
    setError('');
    try {
      const done = await api.moveTypePayments(type.id, { targetId, confirm: true });
      notify(`Moved ${done.count} ${done.count === 1 ? 'payment' : 'payments'} to ${done.target.name}`);
      onDone();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <li className="row is-editing">
      <div className="row-edit">
        <h3 className="group-title">Move payments from {type.name}</h3>
        {targets.length === 0 ? (
          <p className="hint">
            First add a contribution with no month, for example ADA, on the form above. Then you can move these payments to it.
          </p>
        ) : (
          <div className="field">
            <label htmlFor={`move-${type.id}`}>Move them to</label>
            <select id={`move-${type.id}`} value={targetId} onChange={(e) => choose(e.target.value)} disabled={busy}>
              <option value="">Choose a contribution…</option>
              {targets.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          </div>
        )}
        {preview && (
          <p className="dupe" role="status">
            {preview.count === 0
              ? `${type.name} has no payments to move.`
              : `${preview.count} ${preview.count === 1 ? 'payment' : 'payments'} (${formatTZS(preview.total)}${
                  preview.voidedCount ? `, plus ${preview.voidedCount} voided` : ''
                }) will move to ${preview.target.name}.${
                  preview.countsForMonth ? ` They will still count for ${monthLabel(preview.countsForMonth)}.` : ''
                } ${type.name} will then be deactivated.`}
          </p>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="row-edit-actions">
          <button type="button" className="btn btn-quiet" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          {preview && preview.count > 0 && (
            <button type="button" className="btn btn-primary" onClick={confirm} disabled={busy}>
              {busy ? 'Moving…' : `Move ${preview.count} ${preview.count === 1 ? 'payment' : 'payments'}`}
            </button>
          )}
        </div>
      </div>
    </li>
  );
}

function TypeRow({ type, canEdit, targets, onChanged, notify }) {
  const [editing, setEditing] = useState(false);
  const [moving, setMoving] = useState(false);
  const [name, setName] = useState(type.name);
  const [amount, setAmount] = useState(type.defaultAmount ? String(type.defaultAmount) : '');
  const [startMonth, setStartMonth] = useState(type.startMonth || '');
  const [potKind, setPotKind] = useState(type.potKind || 'GENERAL');
  const [target, setTarget] = useState(type.target ? String(type.target) : '');
  const [budget, setBudget] = useState(type.budget ? String(type.budget) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function startEdit() {
    setName(type.name);
    setAmount(type.defaultAmount ? String(type.defaultAmount) : '');
    setStartMonth(type.startMonth || '');
    setPotKind(type.potKind || 'GENERAL');
    setTarget(type.target ? String(type.target) : '');
    setBudget(type.budget ? String(type.budget) : '');
    setError('');
    setEditing(true);
  }

  async function save(e) {
    e.preventDefault();
    setError('');
    if (!name.trim()) return setError('The name cannot be empty.');
    setBusy(true);
    try {
      await api.updateContributionType(type.id, {
        name: name.trim(),
        defaultAmount: amount ? Number(amount) : null,
        startMonth: startMonth || null,
        potKind,
        target: target ? Number(target) : null,
        budget: budget ? Number(budget) : null,
      });
      notify(`Saved changes to ${name.trim()}`);
      setEditing(false);
      onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function toggle() {
    setBusy(true);
    try {
      await api.updateContributionType(type.id, { active: !type.active });
      notify(type.active ? `${type.name} deactivated` : `${type.name} reactivated`);
      onChanged();
    } catch (err) {
      notify(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (moving) {
    return (
      <MovePayments
        type={type}
        targets={targets}
        notify={notify}
        onCancel={() => setMoving(false)}
        onDone={() => {
          setMoving(false);
          onChanged();
        }}
      />
    );
  }

  if (editing) {
    return (
      <li className="row is-editing">
        <form className="row-edit" onSubmit={save} noValidate>
          <div className="field">
            <label htmlFor={`tname-${type.id}`}>Name</label>
            <input id={`tname-${type.id}`} type="text" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          </div>
          <div className="field">
            <label htmlFor={`tamount-${type.id}`}>Usual amount in shillings (optional)</label>
            <AmountInput id={`tamount-${type.id}`} value={amount} onChange={setAmount} />
          </div>
          <div className="field">
            <label htmlFor={`tmonth-${type.id}`}>Month it counts in</label>
            <MonthField id={`tmonth-${type.id}`} value={startMonth} onChange={setStartMonth} />
          </div>
          <div className="field">
            <label htmlFor={`tpot-${type.id}`}>Where the money goes</label>
            <select id={`tpot-${type.id}`} value={potKind} onChange={(e) => setPotKind(e.target.value)}>
              <option value="GENERAL">General fund (offerings, monthly fees)</option>
              <option value="OWN">Its own pot (an event such as a retreat)</option>
            </select>
          </div>
          {potKind === 'OWN' && (
            <>
              <div className="field">
                <label htmlFor={`ttarget-${type.id}`}>Target to collect in total (optional)</label>
                <AmountInput id={`ttarget-${type.id}`} value={target} onChange={setTarget} />
              </div>
              <div className="field">
                <label htmlFor={`tbudget-${type.id}`}>Budget, what it should cost (optional)</label>
                <AmountInput id={`tbudget-${type.id}`} value={budget} onChange={setBudget} />
              </div>
            </>
          )}
          {error && <p className="error" role="alert">{error}</p>}
          <div className="row-edit-actions">
            <button type="button" className="btn btn-quiet" onClick={() => setEditing(false)} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save changes'}
            </button>
          </div>
        </form>
      </li>
    );
  }

  return (
    <li className={type.active ? 'row' : 'row is-off'}>
      <div className="row-body">
        <div className="row-name">
          {type.name}
          {!type.active && <span className="chip chip-unpaid">Deactivated</span>}
        </div>
        <div className="row-line">{type.defaultAmount ? formatTZS(type.defaultAmount) : 'No usual amount'}</div>
        {type.startMonth && <div className="row-line">For {monthLabel(type.startMonth)}</div>}
        {type.potKind === 'OWN' && (
          <div className="row-line">
            Own pot
            {type.target ? ` · target ${formatTZS(type.target)}` : ''}
            {type.budget ? ` · budget ${formatTZS(type.budget)}` : ''}
          </div>
        )}
      </div>
      {canEdit && (
        <div className="row-actions">
          <button type="button" className="btn btn-link" onClick={startEdit} aria-label={`Edit ${type.name}`}>
            Edit
          </button>
          {type.startMonth && (
            <button type="button" className="btn btn-link" onClick={() => setMoving(true)} aria-label={`Move payments from ${type.name}`}>
              Move payments
            </button>
          )}
          <button type="button" className="btn btn-link" onClick={toggle} disabled={busy} aria-label={`${type.active ? 'Deactivate' : 'Reactivate'} ${type.name}`}>
            {type.active ? 'Deactivate' : 'Reactivate'}
          </button>
        </div>
      )}
    </li>
  );
}

export default function ContributionTypes({ role, notify }) {
  const canEdit = role === 'OWNER';
  const [state, setState] = useState({ status: 'loading', types: [], error: '' });

  const load = useCallback(async () => {
    try {
      const { contributionTypes } = await api.allContributionTypes();
      setState({ status: 'ready', types: contributionTypes, error: '' });
    } catch (err) {
      setState((s) => ({ ...s, status: 'error', error: err.message }));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <>
      <section className="sheet" aria-labelledby="add-type-title">
        <h2 id="add-type-title">Add contribution type</h2>
        {canEdit ? (
          <AddType onDone={load} notify={notify} />
        ) : (
          <p>Only the treasurer can add or change contribution types. You can still record payments for them.</p>
        )}
      </section>

      <section className="ledger" aria-labelledby="types-title">
        <h2 id="types-title">Contribution types</h2>

        {state.status === 'loading' && <p className="muted">Loading…</p>}
        {state.status === 'error' && (
          <>
            <p className="error">{state.error}</p>
            <button type="button" className="btn btn-primary" onClick={load}>Try again</button>
          </>
        )}
        {state.status === 'ready' && state.types.length === 0 && (
          <p className="muted">No contribution types yet. Add one, for example Monthly fee.</p>
        )}

        {state.types.length > 0 && (
          <ul className="rows">
            {state.types.map((t) => (
              <TypeRow
                key={t.id}
                type={t}
                canEdit={canEdit}
                targets={state.types.filter((x) => x.active && !x.startMonth && x.id !== t.id)}
                onChanged={load}
                notify={notify}
              />
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
