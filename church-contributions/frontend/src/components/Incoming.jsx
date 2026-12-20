import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { niceName } from '../names.js';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatDay, formatNumber, formatTZS, monthLabel, shiftMonth, todayTZ } from '../format.js';

// Money that counts in one month (one-off contributions in their own month, the rest by date received): the total, a line per contribution type and the latest payments.
// Shown at the top of the Dashboard. The pot balances live on the Balance tab.
export default function Incoming({ refreshKey = 0 }) {
  const thisMonth = todayTZ().slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const [state, setState] = useState({ status: 'loading', payments: [], error: '' });
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, status: 'loading', error: '' }));
    (async () => {
      const all = [];
      for (let page = 1; page <= 25; page += 1) {
        // A one-off contribution counts in its own month (set on Contribution types), the rest by date received.
        const { payments, total } = await api.paymentsCountingIn(month, page);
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
    <Card aria-labelledby="incoming-title">
      <CardHeader>
        <CardTitle id="incoming-title">Money in</CardTitle>
        <MonthSwitch
          label={monthLabel(month)}
          onPrev={() => setMonth(shiftMonth(month, -1))}
          onNext={() => setMonth(shiftMonth(month, 1))}
          nextDisabled={month >= thisMonth}
        />
      </CardHeader>

      {state.status === 'error' && (
        <CardContent>
          <p className="text-void">{state.error}</p>
          <Button onClick={() => setReloadKey((n) => n + 1)}>Try again</Button>
        </CardContent>
      )}

      {state.status !== 'error' && (
        <CardContent className={state.status === 'loading' ? 'opacity-60' : undefined}>
          <div className="rounded-xl bg-desk px-4 py-3">
            <div className="text-3xl font-bold leading-tight text-fg">
              <Amount n={total} />
            </div>
            <p className="m-0 mt-1 text-sm text-muted">{plural(payments.length)} this month</p>
          </div>

          {types.length > 0 && (
            <ul className="m-0 mt-3 list-none p-0" aria-label="Money in by contribution">
              {types.map((t) => (
                <Row key={t.name} title={niceName(t.name)} sub={plural(t.count)} amount={t.amount} clamp />
              ))}
            </ul>
          )}

          {latest.length > 0 && (
            <>
              <h3 className="m-0 mt-5 text-sm font-bold uppercase tracking-wider text-muted">Latest payments</h3>
              <ul className="m-0 mt-1 list-none p-0" aria-label="Latest payments">
                {latest.map((p) => (
                  <Row
                    key={p.id}
                    title={niceName(p.member.name)}
                    sub={`${niceName(p.contributionType.name)} · ${formatDay(p.paymentDate)}`}
                    amount={p.amount}
                  />
                ))}
              </ul>
            </>
          )}
        </CardContent>
      )}
    </Card>
  );
}

function Row({ title, sub, amount, clamp = false }) {
  return (
    <li className="flex items-center justify-between gap-3 border-t border-rule-soft py-2.5 first:border-t-0">
      <div className="min-w-0 flex-1">
        <div className={clamp ? 'line-clamp-2 font-semibold text-fg' : 'truncate font-semibold text-fg'}>{title}</div>
        <div className="truncate text-sm text-muted">{sub}</div>
      </div>
      <span className="shrink-0 font-bold tabular-nums text-fg">
        <Amount n={amount} />
      </span>
    </li>
  );
}

// Small ‹ month › control, shared with Payment status.
export function MonthSwitch({ label, onPrev, onNext, nextDisabled }) {
  return (
    <div className="flex items-center gap-1 whitespace-nowrap">
      <Button variant="outline" size="icon" onClick={onPrev} aria-label="Previous month">
        ‹
      </Button>
      <span className="min-w-[7.5em] text-center text-[0.95rem] font-bold text-fg" aria-live="polite">
        {label}
      </span>
      <Button variant="outline" size="icon" onClick={onNext} disabled={nextDisabled} aria-label="Next month">
        ›
      </Button>
    </div>
  );
}

// An amount with a small currency label, kept on one line.
function Amount({ n }) {
  return (
    <span className="whitespace-nowrap tabular-nums" aria-label={formatTZS(n)}>
      <span className="text-[0.7em] font-semibold tracking-wide text-muted">TZS</span> {formatNumber(n)}
    </span>
  );
}

function plural(n) {
  return n === 1 ? '1 payment' : `${n} payments`;
}
