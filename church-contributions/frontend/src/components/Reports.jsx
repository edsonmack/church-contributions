import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { niceName } from '../names.js';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { formatDay, formatNumber, formatTZS, lastDayOfMonth, monthLabel, shiftMonth, todayTZ } from '../format.js';

const METHODS = [
  { key: 'CASH', label: 'Cash' },
  { key: 'MOBILE_MONEY', label: 'Mobile money' },
  { key: 'BANK', label: 'Bank' },
];

// A name, an amount, and a bar showing its share of the largest amount in the list.
function BarRow({ label, total, count, max }) {
  const width = max > 0 ? Math.round((total / max) * 100) : 0;
  return (
    <li className="border-t border-rule-soft py-2.5 first:border-t-0">
      <div className="flex items-baseline justify-between gap-3">
        <span className="line-clamp-2 min-w-0 flex-1 font-semibold text-fg">{label}</span>
        <Money n={total} />
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-rule-soft" aria-hidden="true">
        <div className="h-full rounded-full bg-ink" style={{ width: `${width}%` }} />
      </div>
      <div className="mt-1 text-sm text-muted">
        {count} {count === 1 ? 'payment' : 'payments'}
      </div>
    </li>
  );
}

// An amount with a small currency label, kept on one line.
function Money({ n, className }) {
  return (
    <span className={cn('shrink-0 whitespace-nowrap font-bold tabular-nums text-fg', className)} aria-label={formatTZS(n)}>
      <span className="text-[0.7em] font-semibold tracking-wide text-muted">TZS</span> {formatNumber(n)}
    </span>
  );
}

// Two or more choices side by side, one picked.
function Segmented({ label, options, value, onChange }) {
  return (
    <div role="group" aria-label={label} className="flex gap-1 rounded-xl border border-rule-soft bg-desk p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            'min-h-9 flex-1 cursor-pointer rounded-lg border-0 px-2 text-sm font-semibold transition-colors',
            value === o.value ? 'bg-ink text-on-ink' : 'bg-transparent text-muted hover:text-fg'
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function SectionTitle({ children }) {
  return <h3 className="m-0 mb-1 mt-5 text-sm font-bold uppercase tracking-wider text-muted first:mt-0">{children}</h3>;
}

// Every expense in the period, across all pots, newest first. Voided ones stay in the list, crossed out,
// and are not counted in the total.
function ExpensesList({ from, to, label }) {
  const [state, setState] = useState({ status: 'loading', list: [], error: '' });

  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, status: 'loading', error: '' }));
    api
      .expenses(from, to)
      .then(({ expenses }) => !cancelled && setState({ status: 'ready', list: expenses, error: '' }))
      .catch((err) => !cancelled && setState({ status: 'error', list: [], error: err.message }));
    return () => {
      cancelled = true;
    };
  }, [from, to]);

  const live = state.list.filter((e) => !e.voidedAt);
  const total = live.reduce((sum, e) => sum + e.amount, 0);
  const byPot = new Map();
  live.forEach((e) => byPot.set(e.pot.name, (byPot.get(e.pot.name) || 0) + e.amount));

  return (
    <Card aria-labelledby="exp-list-title">
      <CardHeader>
        <CardTitle id="exp-list-title">Expenses</CardTitle>
        {state.list.length > 0 && <Money n={total} />}
      </CardHeader>
      <CardContent>
        {state.status === 'loading' && state.list.length === 0 && <p className="text-muted">Loading…</p>}
        {state.status === 'error' && <p className="text-void">{state.error}</p>}
        {state.status === 'ready' && state.list.length === 0 && <p className="text-muted">No expenses in {label}.</p>}
        {state.list.length > 0 && (
          <>
            <ul className="m-0 list-none p-0">
              {state.list.map((e) => (
                <li
                  key={e.id}
                  className={cn(
                    'flex items-center justify-between gap-3 border-t border-rule-soft py-2.5 first:border-t-0',
                    e.voidedAt && 'opacity-60'
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <div className={cn('line-clamp-2 font-semibold text-fg', e.voidedAt && 'line-through')}>{e.note}</div>
                    <div className="truncate text-sm text-muted">
                      {formatDay(e.expenseDate)} · {niceName(e.pot.name)}
                      {e.recordedBy ? ` · by ${e.recordedBy.name}` : ''}
                    </div>
                    {e.voidedAt && <div className="truncate text-sm text-void">Voided: {e.voidReason}</div>}
                  </div>
                  <Money n={e.amount} className={e.voidedAt ? 'line-through' : undefined} />
                </li>
              ))}
            </ul>
            {byPot.size > 1 && (
              <div className="mt-3 rounded-xl bg-desk px-3 py-2">
                {[...byPot.entries()].map(([name, amount]) => (
                  <div key={name} className="flex justify-between gap-3 py-1 text-sm">
                    <span className="min-w-0 truncate text-muted">{niceName(name)}</span>
                    <Money n={amount} />
                  </div>
                ))}
              </div>
            )}
            <div className="mt-3 flex justify-between gap-3 border-t-2 border-ink pt-2 font-bold">
              <span>Total spent</span>
              <Money n={total} />
            </div>
            {state.list.length >= 500 && (
              <p className="mt-2 text-sm text-muted">Showing the latest 500. The Excel file has them all.</p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

export default function Reports({ notify, canDownload = true, canWorkbook = true, showExpenses = true }) {
  const thisMonth = todayTZ().slice(0, 7);
  const thisYear = thisMonth.slice(0, 4);
  const [mode, setMode] = useState('month');
  const [month, setMonth] = useState(thisMonth);
  const [year, setYear] = useState(thisYear);
  const [basis, setBasis] = useState('contribution');
  const [state, setState] = useState({ status: 'loading', data: null, error: '' });
  const [exporting, setExporting] = useState(false);
  const [bookBusy, setBookBusy] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const period = mode === 'month' ? { month } : { year };

  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, status: 'loading', error: '' }));
    api
      .summary(mode === 'month' ? { month } : { year }, basis)
      .then((data) => {
        if (!cancelled) setState({ status: 'ready', data, error: '' });
      })
      .catch((err) => {
        if (!cancelled) setState({ status: 'error', data: null, error: err.message });
      });
    return () => {
      cancelled = true;
    };
  }, [mode, month, year, basis, reloadKey]);

  async function exportFile() {
    setExporting(true);
    try {
      const name = await api.exportExcel(period, basis);
      notify(`Downloaded ${name}`);
    } catch (err) {
      notify(err.message);
    } finally {
      setExporting(false);
    }
  }

  async function exportWorkbook() {
    setBookBusy(true);
    try {
      const name = await api.membersWorkbook(reportYear);
      notify(`Downloaded ${name}`);
    } catch (err) {
      notify(err.message);
    } finally {
      setBookBusy(false);
    }
  }

  const reportYear = mode === 'month' ? month.slice(0, 4) : year;
  const data = state.data;
  const typeMax = data ? Math.max(0, ...data.byContributionType.map((t) => t.total)) : 0;
  const monthMax = data && data.byMonth ? Math.max(0, ...data.byMonth.map((m) => m.total)) : 0;
  // In the month-by-month table, only the months that have payments, so a phone is not full of dashes.
  const gridMonths = data && data.byMonth ? data.byMonth.filter((m) => m.total > 0).map((m) => m.month) : [];
  const label = mode === 'month' ? monthLabel(month) : year;
  const atLatest = mode === 'month' ? month >= thisMonth : year >= thisYear;

  function step(delta) {
    if (mode === 'month') setMonth(shiftMonth(month, delta));
    else setYear(String(Number(year) + delta));
  }

  const methodMax = data ? Math.max(...METHODS.map((m) => (data.byMethod[m.key] ? data.byMethod[m.key].total : 0))) : 0;

  return (
    <>
      <Card aria-labelledby="rep-title">
        <CardHeader>
          <CardTitle id="rep-title">Reports</CardTitle>
          <div className="flex items-center gap-1 whitespace-nowrap">
            <Button
              variant="outline"
              size="icon"
              onClick={() => step(-1)}
              aria-label={mode === 'month' ? 'Previous month' : 'Previous year'}
            >
              ‹
            </Button>
            <span className="min-w-[7.5em] text-center text-[0.95rem] font-bold text-fg" aria-live="polite">
              {label}
            </span>
            <Button
              variant="outline"
              size="icon"
              onClick={() => step(1)}
              disabled={atLatest}
              aria-label={mode === 'month' ? 'Next month' : 'Next year'}
            >
              ›
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <Segmented
            label="Show"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'month', label: 'One month' },
              { value: 'year', label: 'Whole year' },
            ]}
          />
          <div>
            <div className="mb-1 text-sm font-semibold text-muted">Count money by</div>
            <Segmented
              label="Count money by"
              value={basis}
              onChange={setBasis}
              options={[
                { value: 'contribution', label: 'Contribution month' },
                { value: 'received', label: 'Date received' },
              ]}
            />
            <p className="m-0 mt-1.5 text-sm text-muted">
              {basis === 'received'
                ? 'Each payment counts in the month the money was received.'
                : 'Each payment counts in the month it is for, even if it arrived later.'}
            </p>
          </div>
        </CardContent>
      </Card>

      {state.status === 'error' && (
        <Card>
          <p className="text-void">{state.error}</p>
          <Button onClick={() => setReloadKey((n) => n + 1)}>Try again</Button>
        </Card>
      )}

      {data && (
        <Card aria-labelledby="sum-title" className={state.status === 'loading' ? 'opacity-60' : undefined}>
          <CardTitle id="sum-title">Summary</CardTitle>
          <CardContent>
            <div className="rounded-xl bg-desk px-4 py-3">
              <div className="text-3xl font-bold leading-tight">
                <Money n={data.totalCollected} />
              </div>
              <p className="m-0 mt-1 text-sm text-muted">
                Collected in {label} from {data.paymentCount} {data.paymentCount === 1 ? 'payment' : 'payments'}
              </p>
            </div>
            <SectionTitle>By payment method</SectionTitle>
            <ul className="m-0 list-none p-0">
              {METHODS.map((m) => (
                <BarRow
                  key={m.key}
                  label={m.label}
                  total={data.byMethod[m.key].total}
                  count={data.byMethod[m.key].count}
                  max={methodMax}
                />
              ))}
            </ul>
            {data.voided.count > 0 && (
              <p className="m-0 mt-2 text-sm text-muted">
                {data.voided.count} voided {data.voided.count === 1 ? 'payment' : 'payments'} (
                {formatTZS(data.voided.total)}) not counted.
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {data && (
        <Card aria-labelledby="by-type-title" className={state.status === 'loading' ? 'opacity-60' : undefined}>
          <CardTitle id="by-type-title">By contribution</CardTitle>
          <CardContent>
            {data.byContributionType.length === 0 ? (
              <p className="text-muted">No payments in {label}.</p>
            ) : (
              <ul className="m-0 list-none p-0">
                {data.byContributionType.map((t) => (
                  <BarRow key={t.contributionTypeId} label={niceName(t.name)} total={t.total} count={t.count} max={typeMax} />
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      {data && data.byMonth && (
        <Card aria-labelledby="by-month-title">
          <CardTitle id="by-month-title">Month by month</CardTitle>
          <CardContent>
            <ul className="m-0 list-none p-0">
              {data.byMonth.map((m) => (
                <BarRow key={m.month} label={monthLabel(m.month).split(' ')[0]} total={m.total} count={m.count} max={monthMax} />
              ))}
            </ul>

            {data.byContributionMonth && data.byContributionMonth.length > 0 && gridMonths.length > 0 && (
              <>
                <SectionTitle>Each contribution by month</SectionTitle>
                <p className="m-0 mb-2 text-sm text-muted">In shillings. Months with no payments are left out.</p>
                <div className="grid-wrap" role="region" aria-label="Each contribution by month" tabIndex={0}>
                  <table className="month-grid">
                    <thead>
                      <tr>
                        <th scope="col">Contribution</th>
                        {gridMonths.map((m) => (
                          <th scope="col" key={m}>{monthLabel(m).slice(0, 3)}</th>
                        ))}
                        <th scope="col">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.byContributionMonth.map((line) => (
                        <tr key={line.contributionTypeId}>
                          <th scope="row">{niceName(line.name)}</th>
                          {line.months
                            .filter((m) => gridMonths.includes(m.month))
                            .map((m) => (
                              <td key={m.month}>{m.total ? formatNumber(m.total) : '–'}</td>
                            ))}
                          <td className="grid-total">{formatNumber(line.total)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr>
                        <th scope="row">All</th>
                        {data.byMonth
                          .filter((m) => gridMonths.includes(m.month))
                          .map((m) => (
                            <td key={m.month}>{formatNumber(m.total)}</td>
                          ))}
                        <td className="grid-total">{formatNumber(data.totalCollected)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      )}

      {showExpenses && (
        <ExpensesList
          from={mode === 'month' ? `${month}-01` : `${year}-01-01`}
          to={mode === 'month' ? lastDayOfMonth(month) : `${year}-12-31`}
          label={label}
        />
      )}

      {canDownload && data && (
        <Card aria-labelledby="dl-title">
          <CardTitle id="dl-title">Download</CardTitle>
          <CardContent>
            <Button className="w-full" onClick={exportFile} disabled={exporting}>
              {exporting ? 'Preparing…' : `Download Excel for ${label}`}
            </Button>
            <p className="m-0 mt-2 text-sm text-muted">
              Has a summary and every payment{mode === 'month' ? ', plus who has paid or still owes' : ''}
              {showExpenses ? ', and the expenses' : ''}.
            </p>
            {canWorkbook && (
              <>
                <Button variant="outline" className="mt-4 w-full" onClick={exportWorkbook} disabled={bookBusy}>
                  {bookBusy ? 'Preparing…' : `Download every member for ${reportYear}`}
                </Button>
                <p className="m-0 mt-2 text-sm text-muted">
                  One sheet per contribution, ADA first: each member by month with the amount they paid.
                </p>
              </>
            )}
          </CardContent>
        </Card>
      )}
    </>
  );
}
