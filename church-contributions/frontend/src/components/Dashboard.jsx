import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { formatDay, formatTZS, lastDayOfMonth, monthLabel, shiftMonth, todayTZ } from '../format.js';
import { pickDefaultType, saveLastType } from '../prefs.js';
import { niceName } from '../names.js';
import { copyText } from '../clipboard.js';
import { adaMessage, isAda, loadCollectorLine, saveCollectorLine } from '../ada.js';
import { MonthSwitch } from './Incoming.jsx';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { methodText } from '../payMethod';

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
function PaymentsOf({ member, typeId, month, tied, refreshKey, onVoid, onChangeMethod }) {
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
            {formatTZS(p.amount)}, {methodText(p)}, received{' '}
            {formatDay(p.paymentDate)}
          </span>
          {onChangeMethod && (
            <button
              type="button"
              className="btn btn-link"
              onClick={() => onChangeMethod({ ...p, member: p.member || { id: member.memberId, name: member.name } })}
              aria-label={`Change how ${member.name} paid ${formatTZS(p.amount)}`}
            >
              Change
            </button>
          )}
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

export default function Dashboard({ notify, onRecord, onVoid, onChangeMethod, refreshKey = 0, orgId, savedCollectorLine = '' }) {
  const thisMonth = todayTZ().slice(0, 7);
  const [types, setTypes] = useState({ status: 'loading', list: [], error: '' });
  const [typeId, setTypeId] = useState('');
  const [month, setMonth] = useState(thisMonth);
  const [report, setReport] = useState({ status: 'idle', data: null, error: '' });
  const [reloadKey, setReloadKey] = useState(0);
  const [openMember, setOpenMember] = useState(null); // whose payments are showing
  const [show, setShow] = useState('UNPAID'); // which group of members the list shows
  const [collectorLine, setCollectorLine] = useState(() => loadCollectorLine(orgId) || savedCollectorLine);
  const [savedLine, setSavedLine] = useState(savedCollectorLine || '');
  const [lineOpen, setLineOpen] = useState(false);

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

  // Saved for the whole group, so everyone gets the same line; a copy is kept on this phone too.
  async function saveLine() {
    saveCollectorLine(orgId, collectorLine);
    if (collectorLine.trim() === savedLine.trim()) return;
    try {
      const { adaCollectorLine } = await api.saveAdaCollectorLine(collectorLine);
      setSavedLine(adaCollectorLine || '');
      notify('Collector and M-PESA line saved');
    } catch (err) {
      notify(err.message);
    }
  }

  async function copyAda() {
    if (!collectorLine.trim()) {
      setLineOpen(true);
      notify('Type the collector and M-PESA line first. It is kept for next time.');
      return;
    }
    const ok = await copyText(adaMessage(report.data, collectorLine));
    notify(ok ? 'ADA message copied. Paste it into the WhatsApp group.' : 'Could not copy the message.');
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

        {data && isAda(types.list.find((x) => x.id === typeId)) && (
          <div className="mt-3 rounded-xl border border-rule-soft bg-desk p-3">
            <Button variant="outline" className="w-full" onClick={copyAda} disabled={report.status !== 'ready'}>
              Copy ADA message for {monthLabel(shownMonth)}
            </Button>
            <button
              type="button"
              className="mt-2 cursor-pointer border-0 bg-transparent p-0 text-sm font-semibold text-ink"
              aria-expanded={lineOpen}
              onClick={() => setLineOpen(!lineOpen)}
            >
              {lineOpen ? 'Hide' : collectorLine.trim() ? 'Change' : 'Add'} collector and M-PESA line
            </button>
            {lineOpen && (
              <div className="mt-2">
                <label className="visually-hidden" htmlFor="ada-line">Collector and M-PESA line</label>
                <textarea
                  id="ada-line"
                  rows={2}
                  value={collectorLine}
                  onChange={(e) => setCollectorLine(e.target.value)}
                  onBlur={saveLine}
                  placeholder="Collector's name and M-PESA number, as you want it in the message"
                  className="w-full rounded-xl border border-field-border bg-field p-3 text-base text-fg"
                />
                <p className="m-0 mt-1 text-sm text-muted">Saved for the group and used every month.</p>
              </div>
            )}
          </div>
        )}

        {data && data.members.length > 0 && (
          <div role="group" aria-label="Show members who" className="mt-3 flex gap-1 rounded-xl border border-rule-soft bg-desk p-1">
            {GROUPS.filter((g) => g.status !== 'PARTIAL' || data.members.some((m) => m.status === 'PARTIAL')).map((g) => {
              const n = data.members.filter((m) => m.status === g.status).length;
              return (
                <button
                  key={g.status}
                  type="button"
                  aria-pressed={show === g.status}
                  onClick={() => {
                    setShow(g.status);
                    setOpenMember(null);
                  }}
                  className={cn(
                    'flex min-h-10 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border-0 px-2 text-sm font-semibold transition-colors',
                    show === g.status ? 'bg-ink text-on-ink' : 'bg-transparent text-muted hover:text-fg'
                  )}
                >
                  {g.title}
                  <span className={cn('rounded-full px-1.5 text-xs', show === g.status ? 'bg-on-ink/20' : g.badge)}>{n}</span>
                </button>
              );
            })}
          </div>
        )}

        {data &&
          GROUPS.filter((g) => g.status === show).map((g) => {
            const rows = data.members.filter((m) => m.status === g.status);
            if (rows.length === 0) {
              return (
                <p key={g.status} className="mt-4 text-muted">
                  Nobody is {g.title.toLowerCase()} for {monthLabel(shownMonth)}.
                </p>
              );
            }
            return (
              <div key={g.status} className={report.status === 'loading' ? 'mt-2 opacity-60' : 'mt-2'}>
                <ul className="m-0 list-none p-0">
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
                          onChangeMethod={onChangeMethod}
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
