import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { formatDay, formatTZS, todayTZ } from '../format.js';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import AmountInput from './AmountInput.jsx';
import MemberPicker from './MemberPicker.jsx';

const METHOD_NAMES = { MOBILE_MONEY: 'Mobile money', BANK: 'Bank', CASH: 'Cash' };
const noStatus = () => null;

// Things handed over on credit, for example T-shirts: who took them, what they still owe, and the
// payments that clear them. A payment here is an ordinary payment of the contribution, so the money
// shows in the pot and the balance as soon as it comes in.

function NewSale({ type, members, onSaved, notify }) {
  const [open, setOpen] = useState(false);
  const [member, setMember] = useState(null);
  const [quantity, setQuantity] = useState('1');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayTZ());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // With a usual amount on the contribution, the amount owed fills in from how many were taken.
  useEffect(() => {
    if (type && type.defaultAmount && Number(quantity) > 0) setAmount(String(type.defaultAmount * Number(quantity)));
  }, [type, quantity]);

  if (!open) {
    return (
      <Button className="w-full" onClick={() => setOpen(true)}>
        + Record a sale on credit
      </Button>
    );
  }

  async function save(e) {
    e.preventDefault();
    setError('');
    if (!member) return setError('Choose who took it.');
    if (!Number.isInteger(Number(quantity)) || Number(quantity) < 1) return setError('Enter how many, 1 or more.');
    if (!amount || Number(amount) < 1) return setError('Enter the amount they owe.');
    setBusy(true);
    try {
      await api.addCreditSale({
        memberId: member.id,
        contributionTypeId: type.id,
        quantity: Number(quantity),
        amount: Number(amount),
        saleDate: date,
        note: note.trim() || undefined,
      });
      notify(`Recorded: ${member.name} owes ${formatTZS(Number(amount))}`);
      setMember(null);
      setQuantity('1');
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
        <label htmlFor="member-input">Who took it</label>
        <MemberPicker members={members} value={member} onChange={setMember} statusFor={noStatus} focusSignal={1} />
      </div>
      <div className="field">
        <label htmlFor="cs-qty">How many</label>
        <input id="cs-qty" type="text" inputMode="numeric" value={quantity} onChange={(e) => setQuantity(e.target.value.replace(/\D/g, '').slice(0, 3))} />
      </div>
      <div className="field">
        <label htmlFor="cs-amount">Amount they owe in total</label>
        <AmountInput id="cs-amount" value={amount} onChange={setAmount} />
      </div>
      <div className="field">
        <label htmlFor="cs-date">Date handed over</label>
        <input id="cs-date" type="date" max={todayTZ()} value={date} onChange={(e) => setDate(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="cs-note">Note (optional)</label>
        <input id="cs-note" type="text" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: size L, promised to pay end of month" />
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row-edit-actions">
        <button type="button" className="btn btn-quiet" onClick={() => setOpen(false)} disabled={busy}>Cancel</button>
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </form>
  );
}

function PayForm({ sale, onDone, onCancel, notify }) {
  const [amount, setAmount] = useState(String(sale.owed));
  const [method, setMethod] = useState('MOBILE_MONEY');
  const [date, setDate] = useState(todayTZ());
  const [ref, setRef] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(e) {
    e.preventDefault();
    setError('');
    if (!amount || Number(amount) < 1) return setError('Enter the amount paid.');
    if (Number(amount) > sale.owed) return setError(`They owe ${formatTZS(sale.owed)}, so the payment cannot be more than that.`);
    setBusy(true);
    try {
      await api.payCreditSale(sale.id, {
        amount: Number(amount),
        method,
        paymentDate: date,
        mobileRef: method === 'CASH' ? undefined : ref.trim() || undefined,
      });
      const left = sale.owed - Number(amount);
      notify(left > 0 ? `Saved. ${sale.member.name} still owes ${formatTZS(left)}` : `Saved. ${sale.member.name} has paid in full`);
      onDone();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} noValidate className="row-edit">
      <div className="field">
        <label htmlFor={`pay-amount-${sale.id}`}>Amount paid now</label>
        <AmountInput id={`pay-amount-${sale.id}`} value={amount} onChange={setAmount} />
      </div>
      <fieldset className="field">
        <legend>Paid by</legend>
        <div className="segmented">
          {['MOBILE_MONEY', 'CASH', 'BANK'].map((m) => (
            <label key={m}>
              <input type="radio" name={`pay-method-${sale.id}`} value={m} checked={method === m} onChange={() => setMethod(m)} />
              <span>{METHOD_NAMES[m]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {method !== 'CASH' && (
        <div className="field">
          <label htmlFor={`pay-ref-${sale.id}`}>Reference (optional)</label>
          <input id={`pay-ref-${sale.id}`} type="text" maxLength={50} value={ref} onChange={(e) => setRef(e.target.value)} />
        </div>
      )}
      <div className="field">
        <label htmlFor={`pay-date-${sale.id}`}>Date paid</label>
        <input id={`pay-date-${sale.id}`} type="date" max={todayTZ()} value={date} onChange={(e) => setDate(e.target.value)} />
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row-edit-actions">
        <button type="button" className="btn btn-quiet" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save payment'}</button>
      </div>
    </form>
  );
}

function VoidForm({ sale, onDone, onCancel }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(e) {
    e.preventDefault();
    if (reason.trim().length < 3) return setError('Write a short reason, at least 3 characters.');
    setBusy(true);
    try {
      await api.voidCreditSale(sale.id, reason.trim());
      onDone();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }
  return (
    <form className="row-edit" onSubmit={submit} noValidate>
      <div className="field">
        <label htmlFor={`void-${sale.id}`}>Why void this sale?</label>
        <input id={`void-${sale.id}`} type="text" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row-edit-actions">
        <button type="button" className="btn btn-quiet" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Voiding…' : 'Void'}</button>
      </div>
    </form>
  );
}

function SaleRow({ sale, role, notify, onChanged }) {
  const [mode, setMode] = useState(null); // 'pay' | 'void' | null
  const count = `${sale.quantity} ${sale.quantity === 1 ? 'item' : 'items'}`;
  const done = () => {
    setMode(null);
    onChanged();
  };
  return (
    <li className="border-t border-rule-soft py-3 first:border-t-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-bold">
            {sale.member.memberNumber ? `${sale.member.memberNumber}. ` : ''}
            {sale.member.name}
          </div>
          <div className="text-sm text-muted">
            {count} · {formatDay(sale.saleDate)}
            {sale.note ? ` · ${sale.note}` : ''}
          </div>
          {sale.paid > 0 && sale.owed > 0 && (
            <div className="text-sm text-muted">Paid {formatTZS(sale.paid)} of {formatTZS(sale.amount)}</div>
          )}
        </div>
        <div className="shrink-0 text-right">
          {sale.owed > 0 ? (
            <div className="font-bold text-partial">owes {formatTZS(sale.owed)}</div>
          ) : (
            <span className="inline-block rounded-full bg-paid-bg px-2.5 py-0.5 text-sm font-bold text-paid">Paid {formatTZS(sale.amount)}</span>
          )}
        </div>
      </div>
      {mode === null && sale.owed > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" onClick={() => setMode('pay')}>Record payment</Button>
          {role === 'OWNER' && sale.paid === 0 && (
            <Button size="sm" variant="outline" onClick={() => setMode('void')}>Void</Button>
          )}
        </div>
      )}
      {mode === 'pay' && <PayForm sale={sale} notify={notify} onDone={done} onCancel={() => setMode(null)} />}
      {mode === 'void' && <VoidForm sale={sale} onDone={done} onCancel={() => setMode(null)} />}
    </li>
  );
}

export default function CreditSales({ role, notify, onSaved }) {
  const [types, setTypes] = useState([]);
  const [members, setMembers] = useState([]);
  const [typeId, setTypeId] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [showPaid, setShowPaid] = useState(false);

  useEffect(() => {
    Promise.all([api.contributionTypes(), api.members()])
      .then(([t, m]) => {
        const list = t.contributionTypes || [];
        setTypes(list);
        setMembers(m.members || []);
        const shirt = list.find((x) => /shirt/i.test(x.name));
        setTypeId((shirt || list[0] || {}).id || '');
      })
      .catch((err) => setError(err.message));
  }, []);

  const load = useCallback(() => {
    if (!typeId) return;
    api
      .creditSales(typeId)
      .then((d) => {
        setData(d);
        setError('');
      })
      .catch((err) => setError(err.message));
  }, [typeId]);

  useEffect(() => {
    setData(null);
    load();
  }, [load]);

  const changed = () => {
    load();
    if (onSaved) onSaved();
  };

  const type = useMemo(() => types.find((t) => t.id === typeId) || null, [types, typeId]);
  const open = data ? data.sales.filter((s) => s.owed > 0) : [];
  const paid = data ? data.sales.filter((s) => s.owed === 0) : [];

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Sold on credit</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="field">
            <label htmlFor="cs-type">Contribution</label>
            <select
              id="cs-type"
              className="h-11 w-full rounded-xl border border-field-border bg-field px-3 text-base text-fg"
              value={typeId}
              onChange={(e) => setTypeId(e.target.value)}
            >
              {types.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          </div>
          {data && (
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-rule-soft bg-desk p-3">
              <div>
                <div className="text-sm text-muted">Still owed</div>
                <div className="text-xl font-bold text-partial">{formatTZS(data.totals.owed)}</div>
              </div>
              <div>
                <div className="text-sm text-muted">People who owe</div>
                <div className="text-xl font-bold">{data.totals.people}</div>
              </div>
            </div>
          )}
          {type && <NewSale type={type} members={members} onSaved={changed} notify={notify} />}
          {error && <p className="error" role="alert">{error}</p>}
        </CardContent>
      </Card>

      {data && (
        <Card>
          <CardHeader>
            <CardTitle as="h3" className="text-lg">Who still owes</CardTitle>
          </CardHeader>
          <CardContent>
            {open.length === 0 ? (
              <p className="m-0 text-muted">Nobody owes anything on {type ? type.name : 'this contribution'}.</p>
            ) : (
              <ul className="m-0 list-none p-0">
                {open.map((s) => (
                  <SaleRow key={s.id} sale={s} role={role} notify={notify} onChanged={changed} />
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      {data && paid.length > 0 && (
        <Card>
          <button
            type="button"
            className="flex w-full cursor-pointer items-center justify-between border-0 bg-transparent p-0 text-left font-[inherit] text-fg"
            aria-expanded={showPaid}
            onClick={() => setShowPaid((v) => !v)}
          >
            <span className="text-lg font-bold text-ink">Paid in full ({paid.length})</span>
            <span aria-hidden="true">{showPaid ? '▴' : '▾'}</span>
          </button>
          {showPaid && (
            <ul className="m-0 mt-3 list-none p-0">
              {paid.map((s) => (
                <SaleRow key={s.id} sale={s} role={role} notify={notify} onChanged={changed} />
              ))}
            </ul>
          )}
        </Card>
      )}
    </div>
  );
}
