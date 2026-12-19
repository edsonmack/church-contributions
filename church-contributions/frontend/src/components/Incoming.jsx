import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { formatDay, formatNumber, formatTZS, lastDayOfMonth, monthLabel, shiftMonth, todayTZ } from '../format.js';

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
    <section className="sheet incoming-sheet" aria-labelledby="incoming-title">
      <div className="incoming-head">
        <h2 id="incoming-title">Money in</h2>
        <div className="mini-month">
          <button type="button" className="icon-btn" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month">
            ‹
          </button>
          <span className="mini-month-label" aria-live="polite">{monthLabel(month)}</span>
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
          <div className="incoming-total">
            <Amount n={total} />
          </div>
          <p className="incoming-sub">{plural(payments.length)}</p>

          {types.length > 0 && (
            <ul className="in-rows" aria-label="Money in by contribution">
              {types.map((t) => (
                <li key={t.name} className="in-row">
                  <div className="in-main">
                    <div className="in-name">{niceName(t.name)}</div>
                    <div className="in-meta">{plural(t.count)}</div>
                  </div>
                  <Amount n={t.amount} />
                </li>
              ))}
            </ul>
          )}

          {latest.length > 0 && (
            <>
              <h3 className="in-heading">Latest payments</h3>
              <ul className="in-rows" aria-label="Latest payments">
                {latest.map((p) => (
                  <li key={p.id} className="in-row">
                    <div className="in-main">
                      <div className="in-name is-person">{niceName(p.member.name)}</div>
                      <div className="in-meta">
                        {niceName(p.contributionType.name)} · {formatDay(p.paymentDate)}
                      </div>
                    </div>
                    <Amount n={p.amount} />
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

// An amount with a small currency label, kept on one line.
function Amount({ n }) {
  return (
    <span className="in-amount" aria-label={formatTZS(n)}>
      <span className="in-cur">TZS</span> {formatNumber(n)}
    </span>
  );
}

function plural(n) {
  return n === 1 ? '1 payment' : `${n} payments`;
}

// Names typed in capitals read better in title case. Display only; nothing stored changes.
// Short all-capital words such as ADA stay as they are when they stand alone.
function niceName(name) {
  if (!name || /[a-z]/.test(name)) return name;
  if (/^[A-Z]{2,4}$/.test(name.trim())) return name;
  return name.toLowerCase().replace(/(^|[\s\-(/.])(\p{L})/gu, (m, sep, ch) => sep + ch.toUpperCase());
}
