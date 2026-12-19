import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { formatDay, formatTZS, lastDayOfMonth, monthLabel, shiftMonth, todayTZ } from '../format.js';
import { pickDefaultType, saveLastType } from '../prefs.js';
import { niceName } from '../names.js';

const GROUPS = [
  { status: 'UNPAID', title: 'Not paid' },
  { status: 'PARTIAL', title: 'Part paid' },
  { status: 'PAID', title: 'Paid' },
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
    <>
      <section className="ledger" aria-labelledby="status-title">
        <h2 id="status-title">Payment status</h2>

        <div className="status-controls">
          <label className="visually-hidden" htmlFor="dash-type">Contribution</label>
          <select id="dash-type" className="status-type" value={typeId} onChange={(e) => changeType(e.target.value)}>
            {types.list.map((x) => (
              <option key={x.id} value={x.id}>
                {niceName(x.name)} ({formatTZS(x.defaultAmount)})
              </option>
            ))}
          </select>
          {tied ? (
            <span className="mini-month-label">{monthLabel(tied)}</span>
          ) : (
            <div className="mini-month">
              <button type="button" className="icon-btn" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month">
                ‹
              </button>
              <span className="mini-month-label" aria-live="polite">{monthLabel(shownMonth)}</span>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setMonth(shiftMonth(month, 1))}
                disabled={month >= thisMonth}
                aria-label="Next month"
              >
                ›
              </button>
            </div>
          )}
        </div>

        {report.status === 'error' && (
          <>
            <p className="error">{report.error}</p>
            <button type="button" className="btn btn-primary" onClick={() => setReloadKey((n) => n + 1)}>
              Try again
            </button>
          </>
        )}

        {report.status === 'loading' && !data && <p className="muted">Loading…</p>}
        {data && data.members.length === 0 && (
          <p className="muted">There are no active members yet. Add them on the Members tab.</p>
        )}

        {data &&
          GROUPS.map((g) => {
            const rows = data.members.filter((m) => m.status === g.status);
            if (rows.length === 0) return null;
            return (
              <div key={g.status}>
                <h3 className="group-title">
                  {g.title} ({rows.length})
                </h3>
                <ul className="rows">
                  {rows.map((m) => (
                    <li key={m.memberId} className="row">
                      <div className="row-body">
                        <div className="row-name">{m.name}</div>
                        <div className="row-line">{detail(m)}</div>
                        {m.phone && <div className="row-line">{m.phone}</div>}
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
                      </div>
                      <div className="row-actions">
                        {m.status !== 'PAID' && m.phone && (
                          <a className="btn btn-link" href={`tel:${m.phone}`} aria-label={`Call ${m.name}`}>
                            Call
                          </a>
                        )}
                        {m.paid > 0 && (
                          <button
                            type="button"
                            className="btn btn-link"
                            aria-expanded={openMember === m.memberId}
                            onClick={() => setOpenMember(openMember === m.memberId ? null : m.memberId)}
                            aria-label={`${openMember === m.memberId ? 'Hide' : 'Show'} payments from ${m.name}`}
                          >
                            {openMember === m.memberId ? 'Hide' : 'Payments'}
                          </button>
                        )}
                        {m.owing > 0 && (
                          <button
                            type="button"
                            className="btn btn-link"
                            onClick={() => record(m)}
                            aria-label={`Add payment for ${m.name}`}
                          >
                            Add payment
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
      </section>
    </>
  );
}
