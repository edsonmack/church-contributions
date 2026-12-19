import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { formatDay, formatTZS, lastDayOfMonth, monthLabel, shiftMonth, todayTZ } from '../format.js';

// Money that came in during one month: the total, a line per contribution type and the latest payments.
// Shown at the top of the Dashboard. The pot balances live on the Balance tab.
export default function Incoming({ refreshKey = 0 }) {
  const thisMonth = todayTZ().slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const [state, setState] = useState({ status: 'loading', payments: [], error: '' });
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, status: 'loading', error: '' }));
    const from = `${month}-01`;
    const to = lastDayOfMonth(month);
    (async () => {
      const all = [];
      for (let page = 1; page <= 25; page += 1) {
        const { payments, total } = await api.paymentsBetween(from, to, page);
        all.push(...payments);
        if (all.length >= total || payments.length === 0) break;
      }
      return all;
    })()
      .then((payments) => !cancelled && setState({ status: 'ready', payments, error: '' }))
      .catch((err) => !cancelled && setState({ status: 'error', payments: [], error: err.message }));
    return () => {
      cancelled = true;
    };
  }, [month, refreshKey, reloadKey]);

  const { payments } = state;
  const total = payments.reduce((sum, p) => sum + p.amount, 0);
  const byType = new Map();
  payments.forEach((p) => {
    const t = byType.get(p.contributionType.id) || { name: p.contributionType.name, amount: 0, count: 0 };
    t.amount += p.amount;
    t.count += 1;
    byType.set(p.contributionType.id, t);
  });
  const types = [...byType.values()].sort((a, b) => b.amount - a.amount);
  const latest = payments.slice(0, 5);

  return (
    <section className="sheet" aria-labelledby="incoming-title">
      <h2 id="incoming-title">Money in</h2>

      <div className="month-nav">
        <button type="button" className="btn btn-quiet" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month">
          Previous
        </button>
        <div className="month-label" aria-live="polite">{monthLabel(month)}</div>
        <button
          type="button"
          className="btn btn-quiet"
          onClick={() => setMonth(shiftMonth(month, 1))}
          disabled={month >= thisMonth}
          aria-label="Next month"
        >
          Next
        </button>
      </div>

      {state.status === 'error' && (
        <>
          <p className="error">{state.error}</p>
          <button type="button" className="btn btn-primary" onClick={() => setReloadKey((n) => n + 1)}>
            Try again
          </button>
        </>
      )}

      {state.status !== 'error' && (
        <div className={state.status === 'loading' ? 'incoming is-loading' : 'incoming'}>
          <div className="incoming-total">{formatTZS(total)}</div>
          <p className="meter-text">
            {payments.length === 1 ? '1 payment' : `${payments.length} payments`} received in {monthLabel(month)}
          </p>

          {types.length > 0 && (
            <dl className="tally-lines">
              {types.map((t) => (
                <div key={t.name}>
                  <dt>
                    {t.name} <span className="muted">({t.count})</span>
                  </dt>
                  <dd>{formatTZS(t.amount)}</dd>
                </div>
              ))}
            </dl>
          )}

          {latest.length > 0 && (
            <>
              <h3 className="group-title">Latest payments</h3>
              <ul className="incoming-latest">
                {latest.map((p) => (
                  <li key={p.id}>
                    <span className="incoming-who">
                      {p.member.name}
                      <span className="muted">
                        {' '}
                        · {p.contributionType.name} · {formatDay(p.paymentDate)}
                      </span>
                    </span>
                    <span className="incoming-amount">{formatTZS(p.amount)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </section>
  );
}
