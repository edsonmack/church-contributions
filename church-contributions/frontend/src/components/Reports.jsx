import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { formatDay, formatNumber, formatTZS, lastDayOfMonth, monthLabel, shiftMonth, todayTZ } from '../format.js';

const METHODS = [
  { key: 'CASH', label: 'Cash' },
  { key: 'MOBILE_MONEY', label: 'Mobile money' },
];

// A name, an amount, and a bar showing its share of the largest amount in the list.
function BarRow({ label, total, count, max }) {
  const width = max > 0 ? Math.round((total / max) * 100) : 0;
  return (
    <li className="bar-row">
      <div className="bar-head">
        <span className="bar-label">{label}</span>
        <span className="bar-amount">{formatTZS(total)}</span>
      </div>
      <div className="bar-track" aria-hidden="true">
        <span style={{ width: `${width}%` }} />
      </div>
      <div className="bar-count">
        {count} {count === 1 ? 'payment' : 'payments'}
      </div>
    </li>
  );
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
    <section className="ledger" aria-labelledby="exp-list-title">
      <h2 id="exp-list-title">Expenses</h2>
      {state.status === 'loading' && state.list.length === 0 && <p className="muted">Loading…</p>}
      {state.status === 'error' && <p className="error">{state.error}</p>}
      {state.status === 'ready' && state.list.length === 0 && <p className="muted">No expenses in {label}.</p>}
      {state.list.length > 0 && (
        <>
          <ul className="rows">
            {state.list.map((e) => (
              <li key={e.id} className={e.voidedAt ? 'row is-void' : 'row'}>
                <div className="row-body">
                  <div className="row-name">{e.note}</div>
                  <div className="row-line">
                    {formatDay(e.expenseDate)} · {e.pot.name}
                    {e.recordedBy ? ` · by ${e.recordedBy.name}` : ''}
                  </div>
                  {e.voidedAt && <div className="row-line">Voided: {e.voidReason}</div>}
                </div>
                <div className="row-actions">
                  <span className="pot-amount">{formatTZS(e.amount)}</span>
                </div>
              </li>
            ))}
          </ul>
          {byPot.size > 1 &&
            [...byPot.entries()].map(([name, amount]) => (
              <div key={name} className="expense-subtotal">
                <span>{name}</span>
                <span>{formatTZS(amount)}</span>
              </div>
            ))}
          <div className="expense-total">
            <span>Total spent in {label}</span>
            <span>{formatTZS(total)}</span>
          </div>
          {state.list.length >= 500 && <p className="hint">Showing the latest 500. The Excel file has them all.</p>}
        </>
      )}
    </section>
  );
}

export default function Reports({ notify, canDownload = true, showExpenses = true }) {
  const thisMonth = todayTZ().slice(0, 7);
  const thisYear = thisMonth.slice(0, 4);
  const [mode, setMode] = useState('month');
  const [month, setMonth] = useState(thisMonth);
  const [year, setYear] = useState(thisYear);
  const [basis, setBasis] = useState('contribution');
  const [state, setState] = useState({ status: 'loading', data: null, error: '' });
  const [exporting, setExporting] = useState(false);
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

  return (
    <>
      <section className="sheet" aria-labelledby="rep-title">
        <h2 id="rep-title">Reports</h2>

        <fieldset className="field">
          <legend>Show</legend>
          <div className="segmented">
            <label>
              <input type="radio" name="mode" checked={mode === 'month'} onChange={() => setMode('month')} />
              <span>One month</span>
            </label>
            <label>
              <input type="radio" name="mode" checked={mode === 'year'} onChange={() => setMode('year')} />
              <span>Whole year</span>
            </label>
          </div>
        </fieldset>

        <div className="month-nav">
          <button
            type="button"
            className="btn btn-quiet"
            onClick={() => step(-1)}
            aria-label={mode === 'month' ? 'Previous month' : 'Previous year'}
          >
            Previous
          </button>
          <div className="month-label" aria-live="polite">{label}</div>
          <button
            type="button"
            className="btn btn-quiet"
            onClick={() => step(1)}
            disabled={atLatest}
            aria-label={mode === 'month' ? 'Next month' : 'Next year'}
          >
            Next
          </button>
        </div>

        <fieldset className="field">
          <legend>Count money by</legend>
          <div className="segmented">
            <label>
              <input
                type="radio"
                name="basis"
                checked={basis === 'contribution'}
                onChange={() => setBasis('contribution')}
              />
              <span>Contribution month</span>
            </label>
            <label>
              <input type="radio" name="basis" checked={basis === 'received'} onChange={() => setBasis('received')} />
              <span>Date received</span>
            </label>
          </div>
        </fieldset>

        <p className="hint">
          {basis === 'received'
            ? 'Every payment counts in the month the money was received, whatever month the contribution is for.'
            : 'Each contribution counts in the month it is for, even if the money arrived later. A contribution with no month counts by the date it was received.'}
        </p>

        {state.status === 'error' && (
          <>
            <p className="error">{state.error}</p>
            <button type="button" className="btn btn-primary" onClick={() => setReloadKey((n) => n + 1)}>
              Try again
            </button>
          </>
        )}

        {data && (
          <div className={state.status === 'loading' ? 'tally is-loading' : 'tally'}>
            <dl className="tally-lines">
              <div className="is-total">
                <dt>Total collected</dt>
                <dd>{formatTZS(data.totalCollected)}</dd>
              </div>
              <div>
                <dt>Payments</dt>
                <dd>{data.paymentCount}</dd>
              </div>
            </dl>
            {data.voided.count > 0 && (
              <p className="hint">
                {data.voided.count} voided {data.voided.count === 1 ? 'payment' : 'payments'} (
                {formatTZS(data.voided.total)}) not counted.
              </p>
            )}
            {canDownload && (
              <>
                <button type="button" className="btn btn-primary btn-block" onClick={exportFile} disabled={exporting}>
                  {exporting ? 'Preparing…' : 'Download Excel file'}
                </button>
                <p className="hint">
                  Includes a summary and every payment{mode === 'month' ? ', and who has paid or still owes' : ''}.
                </p>
              </>
            )}
          </div>
        )}
      </section>

      {data && (
        <section className="ledger" aria-labelledby="by-type-title">
          <h2 id="by-type-title">By contribution</h2>
          {data.byContributionType.length === 0 ? (
            <p className="muted">No payments were received in {label}.</p>
          ) : (
            <ul className="bars">
              {data.byContributionType.map((t) => (
                <BarRow key={t.contributionTypeId} label={t.name} total={t.total} count={t.count} max={typeMax} />
              ))}
            </ul>
          )}

          <h2 className="report-gap">By payment method</h2>
          <ul className="bars">
            {METHODS.map((m) => (
              <BarRow
                key={m.key}
                label={m.label}
                total={data.byMethod[m.key].total}
                count={data.byMethod[m.key].count}
                max={Math.max(data.byMethod.CASH.total, data.byMethod.MOBILE_MONEY.total)}
              />
            ))}
          </ul>

          {data.byMonth && (
            <>
              <h2 className="report-gap">By month</h2>
              <ul className="bars">
                {data.byMonth.map((m) => (
                  <BarRow
                    key={m.month}
                    label={monthLabel(m.month).split(' ')[0]}
                    total={m.total}
                    count={m.count}
                    max={monthMax}
                  />
                ))}
              </ul>
            </>
          )}

          {data.byContributionMonth && data.byContributionMonth.length > 0 && (
            <>
              <h2 className="report-gap">Each contribution, month by month</h2>
              <p className="hint">Amounts in shillings. Months with no payments are left out here, but the Excel file has all 12.</p>
              <div className="grid-wrap" role="region" aria-label="Each contribution, month by month" tabIndex={0}>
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
                        <th scope="row">{line.name}</th>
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
        </section>
      )}

      {showExpenses && <ExpensesList
        from={mode === 'month' ? `${month}-01` : `${year}-01-01`}
        to={mode === 'month' ? lastDayOfMonth(month) : `${year}-12-31`}
        label={label}
      />}
    </>
  );
}
