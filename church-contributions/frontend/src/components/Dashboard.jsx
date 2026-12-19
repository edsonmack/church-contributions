import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { formatDay, formatTZS, lastDayOfMonth, monthLabel, shiftMonth, todayTZ } from '../format.js';
import { pickDefaultType, saveLastType } from '../prefs.js';
import { niceName } from '../names.js';
import { MonthSwitch } from './Incoming.jsx';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';

const GROUPS = [
  { status: 'UNPAID', title: 'Not paid', badge: 'bg-unpaid-bg text-unpaid' },
  { status: 'PARTIAL', title: 'Part paid', badge: 'bg-partial-bg text-partial' },
  { status: 'PAID', title: 'Paid', badge: 'bg-paid-bg text-paid' },
];

function detail(m) {
  if (m.status === 'PAID') return `Paid ${formatTZS(m.paid)}`;
  if (m.status === 'PARTIAL') return `Paid ${formatTZS(m.paid)}, owes ${formatTZS(m.owing)}`;
  return `Owes ${formatTZS(m.owing)}`;
}

// The payments that make up one person's total for the month shown on the dashboard.
function PaymentsOf({ member, typeId, month, tied, refreshKey, onVoid }) {
  const [state, setState] = useState({ status: 'loading', list: [], error: '' });

  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, status: 'loading', error: '' }));
    api
      .memberPayments(member.memberId, typeId)
      .then(({ payments }) => {
        if (cancelled) return;
        // The same rule the totals use: a contribution tied to a month takes everything; otherwise a payment
        // counts in the month it is marked for, or in the month it was received when none is marked.
        const list = payments.filter((p) =>
          tied ? true : p.forMonth ? p.forMonth === month : p.paymentDate.slice(0, 7) === month
        );
        setState({ status: 'ready', list, error: '' });
      })
      .catch((err) => {
        if (!cancelled) setState({ status: 'error', list: [], error: err.message });
      });
    return () => {
      cancelled = true;
    };
  }, [member.memberId, typeId, month, tied, refreshKey]);

  if (state.status === 'loading' && state.list.length === 0) return <p className="hint">Loading payments…</p>;
  if (state.status === 'error') return <p className="error">{state.error}</p>;
  if (state.list.length === 0) return <p className="hint">No payments to show.</p>;

  return (
    <ul className="mini-payments" aria-label={`Payments from ${member.name}`}>
      {state.list.map((p) => (
        <li key={p.id}>
          <span>
            {formatTZS(p.amount)}, {p.method === 'CASH' ? 'cash' : `mobile money ${p.mobileRef}`}, received{' '}
            {formatDay(p.paymentDate)}
          </span>
          <button
            type="button"
            className="btn btn-link"
            onClick={() => onVoid(p)}
            aria-label={`Void ${formatTZS(p.amount)} from ${member.name}`}
          >
            Void
          </button>
        </li>
      ))}
    </ul>
  );
}

export default function Dashboard({ notify, onRecord, onVoid, refreshKey = 0 }) {
  const thisMonth = todayTZ().slice(0, 7);
  const [types, setTypes] = useState({ status: 'loading', list: [], error: '' });
  const [typeId, setTypeId] = useState('');
  const [month, setMonth] = useState(thisMonth);
  const [report, setReport] = useState({ status: 'idle', data: null, error: '' });
  const [reloadKey, setReloadKey] = useState(0);
  const [openMember, setOpenMember] = useState(null); // whose payments are showing

  // Only types with a usual amount can be compared against what people paid.
  useEffect(() => {
    let cancelled = false;
    api
      .contributionTypes()
      .then(({ contributionTypes }) => {
        if (cancelled) return;
        const list = contributionTypes.filter((t) => t.defaultAmount);
        setTypes({ status: 'ready', list, error: '' });
        setTypeId(pickDefaultType(list));
      })
      .catch((err) => {
        if (!cancelled) setTypes({ status: 'error', list: [], error: err.message });
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  useEffect(() => {
    if (!typeId) return undefined;
    let cancelled = false;
    setReport((r) => ({ ...r, status: 'loading', error: '' }));
    api
      .monthly(typeId, month)
      .then((data) => {
        if (!cancelled) setReport({ status: 'ready', data, error: '' });
      })
      .catch((err) => {
        if (!cancelled) setReport({ status: 'error', data: null, error: err.message });
      });
    return () => {
      cancelled = true;
    };
  }, [typeId, month, reloadKey, refreshKey]);

  function changeType(id) {
    setTypeId(id);
    setOpenMember(null);
    saveLastType(id);
  }

  function record(m) {
    const tied = (types.list.find((x) => x.id === typeId) || {}).startMonth || null;
    onRecord({
      memberId: m.memberId,
      typeId,
      amount: m.owing,
      // A contribution tied to a month counts for that month whenever it is paid, so use today.
      // Otherwise, for an earlier month, backdate to its last day so the payment counts for that month.
      date: tied || month === thisMonth ? todayTZ() : lastDayOfMonth(month),
    });
  }

  if (types.status === 'loading') {
    return <section className="sheet"><p className="muted">Loading…</p></section>;
  }

  if (types.status === 'error') {
    return (
      <section className="sheet">
        <p className="error">{types.error}</p>
        <button type="button" className="btn btn-primary" onClick={() => setReloadKey((n) => n + 1)}>
          Try again
        </button>
      </section>
    );
  }

  if (types.list.length === 0) {
    return (
      <section className="sheet">
        <h2>Dashboard</h2>
        <p>
          The dashboard compares what people paid with the usual amount. Add a contribution type with a usual
          amount, such as Monthly fee, and it will show here.
        </p>
      </section>
    );
  }

  // A contribution tied to a month always shows that month, so there is nothing to step through.
  const tied = (types.list.find((x) => x.id === typeId) || {}).startMonth || null;
  const shownMonth = tied || month;

  const data = report.data;

  return (
    <Card aria-labelledby="status-title">
      <CardHeader>
        <CardTitle id="status-title">Payment status</CardTitle>
        {tied ? (
          <span className="text-[0.95rem] font-bold text-fg">{monthLabel(tied)}</span>
        ) : (
          <MonthSwitch
            label={monthLabel(shownMonth)}
            onPrev={() => setMonth(shiftMonth(month, -1))}
            onNext={() => setMonth(shiftMonth(month, 1))}
            nextDisabled={month >= thisMonth}
          />
        )}
      </CardHeader>

      <CardContent>
        <label className="visually-hidden" htmlFor="dash-type">Contribution</label>
        <select
          id="dash-type"
          value={typeId}
          onChange={(e) => changeType(e.target.value)}
          className="h-11 w-full rounded-xl border border-field-border bg-field px-3 text-base text-fg"
        >
          {types.list.map((x) => (
            <option key={x.id} value={x.id}>
              {niceName(x.name)} ({formatTZS(x.defaultAmount)})
            </option>
          ))}
        </select>

        {report.status === 'error' && (
          <div className="mt-3">
            <p className="text-void">{report.error}</p>
            <Button onClick={() => setReloadKey((n) => n + 1)}>Try again</Button>
          </div>
        )}

        {report.status === 'loading' && !data && <p className="mt-3 text-muted">Loading…</p>}
        {data && data.members.length === 0 && (
          <p className="mt-3 text-muted">There are no active members yet. Add them from Members in the menu.</p>
        )}

        {data &&
          GROUPS.map((g) => {
            const rows = data.members.filter((m) => m.status === g.status);
            if (rows.length === 0) return null;
            return (
              <div key={g.status} className={report.status === 'loading' ? 'mt-4 opacity-60' : 'mt-4'}>
                <h3 className="m-0 flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-muted">
                  {g.title}
                  <span className={cn('rounded-full px-2 py-0.5 text-xs normal-case tracking-normal', g.badge)}>
                    {rows.length}
                  </span>
                </h3>
                <ul className="m-0 mt-1 list-none p-0">
                  {rows.map((m) => (
                    <li key={m.memberId} className="border-t border-rule-soft py-2.5 first:border-t-0">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-semibold text-fg">{niceName(m.name)}</div>
                          <div className="truncate text-sm text-muted">{detail(m)}</div>
                          {m.phone && <div className="truncate text-sm text-muted">{m.phone}</div>}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {m.status !== 'PAID' && m.phone && (
                            <Button asChild variant="ghost" size="sm">
                              <a href={`tel:${m.phone}`} aria-label={`Call ${m.name}`}>Call</a>
                            </Button>
                          )}
                          {m.paid > 0 && (
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-expanded={openMember === m.memberId}
                              onClick={() => setOpenMember(openMember === m.memberId ? null : m.memberId)}
                              aria-label={`${openMember === m.memberId ? 'Hide' : 'Show'} payments from ${m.name}`}
                            >
                              {openMember === m.memberId ? 'Hide' : 'Payments'}
                            </Button>
                          )}
                          {m.owing > 0 && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => record(m)}
                              aria-label={`Add payment for ${m.name}`}
                            >
                              Add
                            </Button>
                          )}
                        </div>
                      </div>
                      {openMember === m.memberId && m.paid > 0 && (
                        <PaymentsOf
                          member={m}
                          typeId={typeId}
                          month={shownMonth}
                          tied={Boolean(tied)}
                          refreshKey={refreshKey}
                          onVoid={onVoid}
                        />
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
      </CardContent>
    </Card>
  );
}
