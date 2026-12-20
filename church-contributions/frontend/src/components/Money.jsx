import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { formatDay, formatTZS, todayTZ } from '../format.js';
import AmountInput from './AmountInput.jsx';
import BalanceChart from './BalanceChart.jsx';

const money = (n) => (n < 0 ? `−${formatTZS(-n)}` : formatTZS(n));
const ACCOUNT_NAMES = { MOBILE_MONEY: 'Mobile money', BANK: 'Bank', CASH: 'Cash on hand' };
const PAID_FROM = { MOBILE_MONEY: 'mobile money', BANK: 'bank', CASH: 'cash' };

function Figures({ pot }) {
  const lines = [];
  if (pot.kind === 'GENERAL' && pot.openingBalance) lines.push(['Opening balance', pot.openingBalance]);
  if (pot.target) lines.push(['Target', pot.target]);
  lines.push(['Collected', pot.collected]);
  if (pot.received) lines.push(['Received from the church and others', pot.received]);
  if (pot.budget) lines.push(['Budget', pot.budget]);
  lines.push(['Spent', pot.spent]);
  if (pot.movedIn) lines.push([pot.kind === 'OWN' ? 'Covered by other pots' : 'Moved in', pot.movedIn]);
  if (pot.movedOut) lines.push(['Moved out', pot.movedOut]);
  return (
    <dl className="tally-lines">
      {lines.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{formatTZS(value)}</dd>
        </div>
      ))}
      <div className="is-total">
        <dt>{pot.balance < 0 ? 'Short' : 'Left'}</dt>
        <dd className={pot.balance < 0 ? 'money-negative' : undefined}>{formatTZS(Math.abs(pot.balance))}</dd>
      </div>
    </dl>
  );
}

// Add expenses one after another: the form stays open and clears after each save.
function AddExpense({ potId, potName, onSaved, notify }) {
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(todayTZ());
  const [account, setAccount] = useState('MOBILE_MONEY');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(e) {
    e.preventDefault();
    setError('');
    if (!amount) return setError('Enter the amount spent.');
    if (note.trim().length < 2) return setError('Write what it was for, for example Food or Bus hire.');
    setBusy(true);
    try {
      await api.addExpense({ potId, amount: Number(amount), note: note.trim(), expenseDate: date, account });
      notify(`Added ${formatTZS(Number(amount))} for ${note.trim()} to ${potName}`);
      setAmount('');
      setNote('');
      onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} noValidate>
      <div className="field">
        <label htmlFor="exp-note">What it was for</label>
        <input id="exp-note" type="text" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Food, transport, venue, returned to church…" />
      </div>
      <div className="field">
        <label htmlFor="exp-amount">Amount in shillings</label>
        <AmountInput id="exp-amount" value={amount} onChange={setAmount} />
      </div>
      <fieldset className="field">
        <legend>Paid from</legend>
        <div className="segmented">
          {['MOBILE_MONEY', 'BANK', 'CASH'].map((a) => (
            <label key={a}>
              <input type="radio" name="exp-account" value={a} checked={account === a} onChange={() => setAccount(a)} />
              <span>{a === 'CASH' ? 'Cash' : ACCOUNT_NAMES[a]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="field">
        <label htmlFor="exp-date">Date spent</label>
        <input id="exp-date" type="date" max={todayTZ()} value={date} onChange={(e) => setDate(e.target.value)} />
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
        {busy ? 'Saving…' : 'Add expense'}
      </button>
    </form>
  );
}

// Money given for a pot that is not a member's contribution, such as funds the church gives for an event.
function AddIncome({ potId, potName, onSaved, notify }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [source, setSource] = useState('Church');
  const [account, setAccount] = useState('MOBILE_MONEY');
  const [date, setDate] = useState(todayTZ());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!open) {
    return (
      <button type="button" className="btn btn-quiet btn-block" onClick={() => setOpen(true)}>
        Record money from the church
      </button>
    );
  }

  async function save(e) {
    e.preventDefault();
    setError('');
    if (!amount || Number(amount) < 1) return setError('Enter the amount received.');
    setBusy(true);
    try {
      await api.addIncome({ potId, amount: Number(amount), source: source.trim() || 'Church', account, incomeDate: date, note: note.trim() || undefined });
      notify(`Recorded ${formatTZS(Number(amount))} from ${source.trim() || 'Church'} for ${potName}`);
      setAmount('');
      setNote('');
      setOpen(false);
      onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} noValidate className="row-edit">
      <div className="field">
        <label htmlFor="inc-amount">Amount received</label>
        <AmountInput id="inc-amount" value={amount} onChange={setAmount} />
      </div>
      <div className="field">
        <label htmlFor="inc-source">From</label>
        <input id="inc-source" type="text" maxLength={100} value={source} onChange={(e) => setSource(e.target.value)} />
      </div>
      <fieldset className="field">
        <legend>Received into</legend>
        <div className="segmented">
          {['MOBILE_MONEY', 'BANK', 'CASH'].map((a) => (
            <label key={a}>
              <input type="radio" name="inc-account" value={a} checked={account === a} onChange={() => setAccount(a)} />
              <span>{a === 'CASH' ? 'Cash' : ACCOUNT_NAMES[a]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="field">
        <label htmlFor="inc-date">Date received</label>
        <input id="inc-date" type="date" max={todayTZ()} value={date} onChange={(e) => setDate(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="inc-note">Note (optional)</label>
        <input id="inc-note" type="text" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: church support for the retreat" />
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row-edit-actions">
        <button type="button" className="btn btn-quiet" onClick={() => setOpen(false)} disabled={busy}>Cancel</button>
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Record it'}</button>
      </div>
    </form>
  );
}

// Asks for a reason inline before voiding. Nothing is deleted: the line stays, crossed out.
function VoidInline({ label, onVoid, onCancel }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(e) {
    e.preventDefault();
    if (reason.trim().length < 3) return setError('Write a short reason, at least 3 characters.');
    setBusy(true);
    try {
      await onVoid(reason.trim());
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }
  return (
    <form className="row-edit" onSubmit={submit} noValidate>
      <div className="field">
        <label htmlFor="void-reason">Why void {label}?</label>
        <input id="void-reason" type="text" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row-edit-actions">
        <button type="button" className="btn btn-quiet" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Voiding…' : 'Void'}</button>
      </div>
    </form>
  );
}

function OpeningBalance({ pot, onSaved, notify }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(pot.openingBalance ? String(pot.openingBalance) : '');
  const [date, setDate] = useState(pot.openingBalanceDate || todayTZ());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!open) {
    return (
      <button type="button" className="btn btn-quiet btn-block" onClick={() => setOpen(true)}>
        {pot.openingBalance ? 'Change the opening balance' : 'Set the opening balance'}
      </button>
    );
  }
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.setOpeningBalance({ amount: amount === '' ? null : Number(amount), date });
      notify('Opening balance saved');
      setOpen(false);
      onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="row-edit" onSubmit={save} noValidate>
      <p className="hint">Money that was already in the account before you started using the app. It counts in the General fund.</p>
      <div className="field">
        <label htmlFor="ob-amount">Opening balance in shillings</label>
        <AmountInput id="ob-amount" value={amount} onChange={setAmount} />
      </div>
      <div className="field">
        <label htmlFor="ob-date">As of</label>
        <input id="ob-date" type="date" max={todayTZ()} value={date} onChange={(e) => setDate(e.target.value)} />
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row-edit-actions">
        <button type="button" className="btn btn-quiet" onClick={() => setOpen(false)} disabled={busy}>Cancel</button>
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </form>
  );
}

// Covers a pot's shortfall from another pot of your choice (ADA first when it has its own pot,
// otherwise the General fund), or moves a pot's leftover back to the General fund.
function MoveButton({ pot, sources, onDone, notify }) {
  const options = sources.filter((p) => p.id !== pot.id);
  const preferred =
    options.find((p) => /^ADA\b/i.test(p.name.trim())) || options.find((p) => p.id === 'general') || options[0];
  const [confirming, setConfirming] = useState(false);
  const [fromId, setFromId] = useState(preferred ? preferred.id : 'general');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const cover = pot.balance < 0;
  const amount = Math.abs(pot.balance);
  if (pot.kind !== 'OWN' || amount === 0) return null;

  const from = options.find((p) => p.id === fromId) || { id: 'general', name: 'General fund', balance: 0 };
  const text = cover ? `Cover the ${formatTZS(amount)} shortfall` : `Move the ${formatTZS(amount)} left over to the General fund`;

  async function go() {
    setBusy(true);
    setError('');
    try {
      await api.moveMoney(
        cover
          ? { fromPotId: from.id, toPotId: pot.id, amount, note: `${from.name} covered the ${pot.name} shortfall` }
          : { fromPotId: pot.id, toPotId: 'general', amount, note: `${pot.name} leftover moved to the General fund` }
      );
      notify(cover ? `${from.name} covered ${formatTZS(amount)} for ${pot.name}` : `Moved ${formatTZS(amount)} to the General fund`);
      setConfirming(false);
      onDone();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (!confirming) {
    return (
      <button type="button" className="btn btn-quiet btn-block" onClick={() => setConfirming(true)}>
        {text}
      </button>
    );
  }
  return (
    <div className="row-edit">
      {cover ? (
        <div className="field">
          <label htmlFor="cover-from">Take the {formatTZS(amount)} from</label>
          <select id="cover-from" value={from.id} onChange={(e) => setFromId(e.target.value)}>
            {options.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} (holds {formatTZS(p.balance)})
              </option>
            ))}
          </select>
          {from.balance < amount && (
            <p className="hint">{from.name} holds {formatTZS(from.balance)}, so it will go below zero.</p>
          )}
          {!options.some((p) => /^ADA\b/i.test(p.name.trim())) && (
            <p className="hint">To take it from ADA, give ADA its own pot on Contribution types first.</p>
          )}
        </div>
      ) : (
        <p>{text}?</p>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row-edit-actions">
        <button type="button" className="btn btn-quiet" onClick={() => setConfirming(false)} disabled={busy}>Cancel</button>
        <button type="button" className="btn btn-primary" onClick={go} disabled={busy}>{busy ? 'Saving…' : 'Yes, record it'}</button>
      </div>
    </div>
  );
}

function PotView({ potId, sources, isOwner, onBack, onChanged, notify }) {
  const [state, setState] = useState({ status: 'loading', data: null, error: '' });
  const [voiding, setVoiding] = useState(null); // { kind: 'expense' | 'move', id }
  const [reloadKey, setReloadKey] = useState(0);

  const reload = useCallback(() => {
    setReloadKey((n) => n + 1);
    onChanged();
  }, [onChanged]);

  useEffect(() => {
    let cancelled = false;
    api
      .pot(potId)
      .then((data) => !cancelled && setState({ status: 'ready', data, error: '' }))
      .catch((err) => !cancelled && setState({ status: 'error', data: null, error: err.message }));
    return () => {
      cancelled = true;
    };
  }, [potId, reloadKey]);

  if (state.status === 'loading' && !state.data) return <section className="sheet"><p className="muted">Loading…</p></section>;
  if (state.status === 'error') {
    return (
      <section className="sheet">
        <p className="error">{state.error}</p>
        <button type="button" className="btn btn-quiet" onClick={onBack}>Back</button>
      </section>
    );
  }

  const { pot, expenses, moves, incomes = [] } = state.data;
  const live = expenses.filter((e) => !e.voidedAt);
  const spentListed = live.reduce((sum, e) => sum + e.amount, 0);

  return (
    <>
      <section className="sheet" aria-labelledby="pot-title">
        <button type="button" className="btn btn-link" onClick={onBack}>← All pots</button>
        <h2 id="pot-title">{pot.name}</h2>
        <Figures pot={pot} />
        {pot.kind === 'OWN' && pot.target && pot.collected < pot.target && (
          <p className="hint">{formatTZS(pot.target - pot.collected)} short of the target.</p>
        )}
        {pot.kind === 'OWN' && pot.budget && pot.spent > pot.budget && (
          <p className="hint">Spending is {formatTZS(pot.spent - pot.budget)} over the budget.</p>
        )}
        <AddIncome potId={pot.id} potName={pot.name} onSaved={reload} notify={notify} />
        {isOwner && <MoveButton pot={pot} sources={sources} onDone={reload} notify={notify} />}
        {isOwner && pot.kind === 'GENERAL' && <OpeningBalance pot={pot} onSaved={reload} notify={notify} />}
      </section>

      <section className="sheet" aria-labelledby="add-exp-title">
        <h2 id="add-exp-title">Add an expense to {pot.name}</h2>
        <AddExpense potId={pot.id} potName={pot.name} onSaved={reload} notify={notify} />
      </section>

      <section className="ledger" aria-labelledby="exp-title">
        <h2 id="exp-title">Expenses ({live.length})</h2>
        {expenses.length === 0 && <p className="muted">No expenses yet.</p>}
        {expenses.length > 0 && (
          <ul className="rows">
            {expenses.map((e) =>
              voiding && voiding.kind === 'expense' && voiding.id === e.id ? (
                <li key={e.id} className="row is-editing">
                  <VoidInline
                    label={`${e.note}, ${formatTZS(e.amount)}`}
                    onCancel={() => setVoiding(null)}
                    onVoid={async (reason) => {
                      await api.voidExpense(e.id, reason);
                      notify(`Voided ${e.note}`);
                      setVoiding(null);
                      reload();
                    }}
                  />
                </li>
              ) : (
                <li key={e.id} className={e.voidedAt ? 'row is-void' : 'row'}>
                  <div className="row-body">
                    <div className="row-name">{e.note}</div>
                    <div className="row-line">
                      {formatDay(e.expenseDate)}
                      {e.account ? ` · from ${PAID_FROM[e.account]}` : ''}
                      {pot.kind === 'GENERAL' && e.pot.id !== 'general' ? ` · ${e.pot.name}` : ''}
                      {e.recordedBy ? ` · by ${e.recordedBy.name}` : ''}
                    </div>
                    {e.voidedAt && <div className="row-line">Voided: {e.voidReason}</div>}
                  </div>
                  <div className="row-actions">
                    <span className="pot-amount">{formatTZS(e.amount)}</span>
                    {isOwner && !e.voidedAt && (
                      <button type="button" className="btn btn-link" onClick={() => setVoiding({ kind: 'expense', id: e.id })} aria-label={`Void ${e.note}`}>
                        Void
                      </button>
                    )}
                  </div>
                </li>
              )
            )}
          </ul>
        )}
        {live.length > 0 && (
          <div className="expense-total">
            <span>Total spent</span>
            <span>{formatTZS(spentListed)}</span>
          </div>
        )}

        {incomes.length > 0 && (
          <>
            <h3 className="group-title">Money received</h3>
            <ul className="rows">
              {incomes.map((i) =>
                voiding && voiding.kind === 'income' && voiding.id === i.id ? (
                  <li key={i.id} className="row is-editing">
                    <VoidInline
                      label={`${formatTZS(i.amount)} from ${i.source}`}
                      onCancel={() => setVoiding(null)}
                      onVoid={async (reason) => {
                        await api.voidIncome(i.id, reason);
                        notify('Voided');
                        setVoiding(null);
                        reload();
                      }}
                    />
                  </li>
                ) : (
                  <li key={i.id} className={i.voidedAt ? 'row is-void' : 'row'}>
                    <div className="row-body">
                      <div className="row-name">From {i.source}</div>
                      <div className="row-line">
                        {formatDay(i.incomeDate)}
                        {i.account ? ` · into ${PAID_FROM[i.account]}` : ''}
                        {pot.kind === 'GENERAL' && i.pot.id !== 'general' ? ` · ${i.pot.name}` : ''}
                        {i.note ? ` · ${i.note}` : ''}
                        {i.recordedBy ? ` · by ${i.recordedBy.name}` : ''}
                      </div>
                      {i.voidedAt && <div className="row-line">Voided: {i.voidReason}</div>}
                    </div>
                    <div className="row-actions">
                      <span className="pot-amount">{formatTZS(i.amount)}</span>
                      {isOwner && !i.voidedAt && (
                        <button type="button" className="btn btn-link" onClick={() => setVoiding({ kind: 'income', id: i.id })} aria-label={`Void ${formatTZS(i.amount)} from ${i.source}`}>
                          Void
                        </button>
                      )}
                    </div>
                  </li>
                )
              )}
            </ul>
          </>
        )}

        {moves.length > 0 && (
          <>
            <h3 className="group-title">Money moved</h3>
            <ul className="rows">
              {moves.map((m) =>
                voiding && voiding.kind === 'move' && voiding.id === m.id ? (
                  <li key={m.id} className="row is-editing">
                    <VoidInline
                      label={`this move of ${formatTZS(m.amount)}`}
                      onCancel={() => setVoiding(null)}
                      onVoid={async (reason) => {
                        await api.voidMove(m.id, reason);
                        notify('Move voided');
                        setVoiding(null);
                        reload();
                      }}
                    />
                  </li>
                ) : (
                  <li key={m.id} className={m.voidedAt ? 'row is-void' : 'row'}>
                    <div className="row-body">
                      <div className="row-name">{m.fromPot.name} → {m.toPot.name}</div>
                      <div className="row-line">
                        {formatDay(m.moveDate)}
                        {m.note ? ` · ${m.note}` : ''}
                      </div>
                      {m.voidedAt && <div className="row-line">Voided: {m.voidReason}</div>}
                    </div>
                    <div className="row-actions">
                      <span className="pot-amount">{formatTZS(m.amount)}</span>
                      {isOwner && !m.voidedAt && (
                        <button type="button" className="btn btn-link" onClick={() => setVoiding({ kind: 'move', id: m.id })} aria-label={`Void move of ${formatTZS(m.amount)}`}>
                          Void
                        </button>
                      )}
                    </div>
                  </li>
                )
              )}
            </ul>
          </>
        )}

        {pot.kind === 'GENERAL' && pot.contributions.length > 0 && (
          <>
            <h3 className="group-title">Money in, by contribution</h3>
            <ul className="rows">
              {pot.contributions.map((c) => (
                <li key={c.id} className="row">
                  <div className="row-body"><div className="row-name">{c.name}</div></div>
                  <div className="row-actions"><span className="pot-amount">{formatTZS(c.collected)}</span></div>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </>
  );
}

// Record cash on hand going into the mobile money account (or the bank). Treasurer and assistant.
function DepositCash({ cash, onSaved, notify }) {
  const [amount, setAmount] = useState(cash > 0 ? String(cash) : '');
  const [to, setTo] = useState('MOBILE_MONEY');
  const [date, setDate] = useState(todayTZ());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(e) {
    e.preventDefault();
    setError('');
    if (!amount || Number(amount) < 1) return setError('Enter the amount deposited.');
    if (Number(amount) > cash) return setError(`Cash on hand is ${formatTZS(cash)}, so the deposit can be at most that.`);
    setBusy(true);
    try {
      await api.addDeposit({ amount: Number(amount), toAccount: to, depositDate: date, note: note.trim() || undefined });
      notify(`Deposited ${formatTZS(Number(amount))} into ${ACCOUNT_NAMES[to].toLowerCase()}`);
      onSaved();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} noValidate className="mt-3">
      <div className="field">
        <label htmlFor="dep-amount">Amount deposited</label>
        <AmountInput id="dep-amount" value={amount} onChange={setAmount} />
      </div>
      <fieldset className="field">
        <legend>Deposited into</legend>
        <div className="segmented">
          {['MOBILE_MONEY', 'BANK'].map((a) => (
            <label key={a}>
              <input type="radio" name="dep-to" value={a} checked={to === a} onChange={() => setTo(a)} />
              <span>{ACCOUNT_NAMES[a]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="field">
        <label htmlFor="dep-date">Date deposited</label>
        <input id="dep-date" type="date" max={todayTZ()} value={date} onChange={(e) => setDate(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="dep-note">Note (optional)</label>
        <input id="dep-note" type="text" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Reference or who deposited" />
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
        {busy ? 'Saving…' : 'Record deposit'}
      </button>
    </form>
  );
}

// Where the money is held: mobile money, bank and cash still to deposit, with the cash deposits.
function Accounts({ accounts, isOwner, onChanged, notify }) {
  const [depositing, setDepositing] = useState(false);
  const [deposits, setDeposits] = useState(null);
  const [voiding, setVoiding] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    api.deposits().then((d) => !cancelled && setDeposits(d.deposits)).catch(() => !cancelled && setDeposits([]));
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const cash = accounts.CASH;
  const after = () => {
    setDepositing(false);
    setVoiding(null);
    setReloadKey((n) => n + 1);
    onChanged();
  };

  return (
    <div className="mt-3">
      <dl className="tally-lines">
        {['MOBILE_MONEY', 'BANK', 'CASH'].map((a) => (
          <div key={a}>
            <dt>{ACCOUNT_NAMES[a]}{a === 'CASH' && cash > 0 ? ', still to deposit' : ''}</dt>
            <dd className={accounts[a] < 0 ? 'money-negative' : undefined}>{money(accounts[a])}</dd>
          </div>
        ))}
      </dl>
      {cash > 0 && !depositing && (
        <button type="button" className="btn btn-primary btn-block mt-3" onClick={() => setDepositing(true)}>
          Deposit cash
        </button>
      )}
      {depositing && (
        <>
          <DepositCash cash={cash} onSaved={after} notify={notify} />
          <button type="button" className="btn btn-quiet btn-block mt-2" onClick={() => setDepositing(false)}>Cancel</button>
        </>
      )}
      {deposits && deposits.length > 0 && (
        <>
          <h3 className="mt-4 mb-1 text-sm font-semibold">Cash deposits</h3>
          <ul className="rows">
            {deposits.slice(0, 10).map((d) =>
              voiding === d.id ? (
                <li key={d.id} className="row">
                  <VoidInline
                    label="this deposit"
                    onVoid={async (reason) => {
                      await api.voidDeposit(d.id, reason);
                      notify('Deposit voided. The money counts as cash on hand again.');
                      after();
                    }}
                    onCancel={() => setVoiding(null)}
                  />
                </li>
              ) : (
                <li key={d.id} className={d.voidedAt ? 'row is-void' : 'row'}>
                  <div className="row-body">
                    <div className="row-name">Into {ACCOUNT_NAMES[d.toAccount].toLowerCase()}</div>
                    <div className="row-line">
                      {formatDay(d.depositDate)}
                      {d.note ? ` · ${d.note}` : ''}
                      {d.recordedBy ? ` · by ${d.recordedBy.name}` : ''}
                    </div>
                    {d.voidedAt && <div className="row-line">Voided: {d.voidReason}</div>}
                  </div>
                  <div className="row-actions">
                    <span className="pot-amount">{formatTZS(d.amount)}</span>
                    {isOwner && !d.voidedAt && (
                      <button type="button" className="btn btn-link" onClick={() => setVoiding(d.id)} aria-label="Void this deposit">
                        Void
                      </button>
                    )}
                  </div>
                </li>
              )
            )}
          </ul>
        </>
      )}
    </div>
  );
}

// The Balance page: the account balance, its split by pot, and each pot's expenses.
export default function Money({ role, notify, refreshKey = 0 }) {
  const isOwner = role === 'OWNER';
  const [state, setState] = useState({ status: 'loading', data: null, error: '' });
  const [potId, setPotId] = useState(null);
  const [showAccounts, setShowAccounts] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const changed = useCallback(() => setReloadKey((n) => n + 1), []);

  useEffect(() => {
    let cancelled = false;
    api
      .balance()
      .then((data) => !cancelled && setState({ status: 'ready', data, error: '' }))
      .catch((err) => !cancelled && setState((s) => ({ ...s, status: 'error', error: err.message })));
    return () => {
      cancelled = true;
    };
  }, [reloadKey, refreshKey]);

  if (state.status === 'loading' && !state.data) return <section className="sheet"><p className="muted">Loading…</p></section>;
  if (state.status === 'error' && !state.data) {
    return (
      <section className="sheet">
        <p className="error">{state.error}</p>
        <button type="button" className="btn btn-primary" onClick={changed}>Try again</button>
      </section>
    );
  }

  const { total, general, pots, accounts } = state.data;

  if (potId) {
    return (
      <PotView
        potId={potId}
        sources={[general, ...pots]}
        isOwner={isOwner}
        onBack={() => setPotId(null)}
        onChanged={changed}
        notify={notify}
      />
    );
  }

  const all = [general, ...pots];
  return (
    <>
      <section className="sheet" aria-labelledby="money-title">
        <h2 id="money-title">Account balance</h2>
        <button
          type="button"
          className={total < 0 ? 'balance-total is-negative balance-tap' : 'balance-total balance-tap'}
          onClick={() => setShowAccounts((v) => !v)}
          aria-expanded={showAccounts}
        >
          {money(total)}
          <span className="balance-tap-hint">{showAccounts ? 'Hide where it is held' : 'Tap to see where it is held'}</span>
        </button>
        {accounts && accounts.CASH > 0 && !showAccounts && (
          <p className="hint">{formatTZS(accounts.CASH)} cash on hand is still to deposit.</p>
        )}
        {showAccounts && accounts && <Accounts accounts={accounts} isOwner={isOwner} onChanged={changed} notify={notify} />}
        <BalanceChart general={general} pots={pots} />
        {pots.length === 0 && (
          <p className="hint">
            Everything is in the General fund. To keep an event's money apart, such as a leaders retreat, open
            Contribution types, choose Edit and set it to keep its own pot.
          </p>
        )}
      </section>

      <section className="ledger" aria-labelledby="pots-title">
        <h2 id="pots-title">Pots</h2>
        <p className="hint">These add up to the account balance. Tap one to see its expenses or add one.</p>
        <ul className="rows pot-list">
          {all.map((p) => (
            <li key={p.id} className={p.active === false ? 'row is-off' : 'row'} onClick={() => setPotId(p.id)}>
              <div className="row-body">
                <div className="row-name">{p.name}</div>
                <div className="row-line">
                  Collected {formatTZS(p.collected)}
                  {p.received ? ` · from church ${formatTZS(p.received)}` : ''} · spent {formatTZS(p.spent)}
                  {p.kind === 'OWN' && p.movedIn ? ` · covered ${formatTZS(p.movedIn)}` : ''}
                </div>
              </div>
              <div className="row-actions">
                <span className={p.balance < 0 ? 'pot-amount money-negative' : 'pot-amount'}>{money(p.balance)}</span>
                <button type="button" className="btn btn-link" onClick={(e) => { e.stopPropagation(); setPotId(p.id); }} aria-label={`Open ${p.name}`}>
                  Open
                </button>
              </div>
            </li>
          ))}
        </ul>
        <div className="expense-total">
          <span>Account balance</span>
          <span className={total < 0 ? 'money-negative' : undefined}>{money(total)}</span>
        </div>
      </section>
    </>
  );
}
