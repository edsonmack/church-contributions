import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { formatNumber, formatTZS, monthLabel, todayTZ } from '../format.js';

const PICK_KEY = 'cc_grid_type';

// ADA is shown month by month; every other contribution as one amount per member.
const isMonthly = (t) => /^ADA\b/i.test(t.name.trim()) && !t.startMonth;

// Who paid what, month by month, for one contribution (ADA by default). Read only: it fills itself
// from the payments recorded on Add payment. A green box shows the amount paid that month.
export default function MemberGrid({ notify, organisation, canDownload = true }) {
  const thisYear = todayTZ().slice(0, 4);
  const [types, setTypes] = useState({ status: 'loading', list: [], error: '' });
  const [typeId, setTypeId] = useState('');
  const [year, setYear] = useState(thisYear);
  const [state, setState] = useState({ status: 'idle', data: null, error: '' });
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    api
      .allContributionTypes()
      .then(({ contributionTypes }) => {
        // Active contributions, ADA first, then the rest by name.
        const list = contributionTypes
          .filter((t) => t.active)
          .sort((a, b) => isMonthly(b) - isMonthly(a) || a.name.localeCompare(b.name));
        let saved = '';
        try {
          saved = window.localStorage.getItem(PICK_KEY) || '';
        } catch {
          /* no storage */
        }
        const pick =
          list.find((t) => t.id === saved) || list.find(isMonthly) || list[0];
        setTypes({ status: 'ready', list, error: '' });
        if (pick) setTypeId(pick.id);
      })
      .catch((err) => setTypes({ status: 'error', list: [], error: err.message }));
  }, []);

  useEffect(() => {
    if (!typeId) return undefined;
    let cancelled = false;
    setState((s) => ({ ...s, status: 'loading', error: '' }));
    api
      .memberGrid(typeId, year)
      .then((data) => !cancelled && setState({ status: 'ready', data, error: '' }))
      .catch((err) => !cancelled && setState({ status: 'error', data: null, error: err.message }));
    return () => {
      cancelled = true;
    };
  }, [typeId, year]);

  function choose(id) {
    setTypeId(id);
    try {
      window.localStorage.setItem(PICK_KEY, id);
    } catch {
      /* no storage */
    }
  }

  async function download() {
    setExporting(true);
    try {
      const name = await api.membersWorkbook(year);
      notify(`Downloaded ${name}`);
    } catch (err) {
      notify(err.message);
    } finally {
      setExporting(false);
    }
  }

  if (types.status === 'loading') return <section className="sheet"><p className="muted">Loading…</p></section>;
  if (types.status === 'error') return <section className="sheet"><p className="error">{types.error}</p></section>;
  if (types.list.length === 0) {
    return (
      <section className="sheet">
        <h2>Who paid</h2>
        <p>Add a contribution such as ADA on the Contribution types tab, and who paid will show here.</p>
      </section>
    );
  }

  const data = state.data;
  const current = types.list.find((t) => t.id === typeId) || {};
  const typeName = current.name || '';
  const monthly = current.name ? isMonthly(current) : true;

  return (
    <>
      <section className="sheet no-print" aria-labelledby="grid-title">
        <h2 id="grid-title">Who paid</h2>
        <p className="hint">Each member's contributions. It fills itself from the payments you record on Add payment.</p>
        <div className="type-tabs" role="tablist" aria-label="Contribution">
          {types.list.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={t.id === typeId}
              className={t.id === typeId ? 'type-tab is-on' : 'type-tab'}
              onClick={() => choose(t.id)}
            >
              {t.name}
            </button>
          ))}
        </div>
        <div className="month-nav">
          <button type="button" className="btn btn-quiet" onClick={() => setYear(String(Number(year) - 1))} aria-label="Previous year">
            Previous
          </button>
          <div className="month-label" aria-live="polite">{year}</div>
          <button
            type="button"
            className="btn btn-quiet"
            onClick={() => setYear(String(Number(year) + 1))}
            disabled={year >= thisYear}
            aria-label="Next year"
          >
            Next
          </button>
        </div>
        <div className="row-edit-actions">
          <button type="button" className="btn btn-quiet" onClick={() => window.print()} disabled={!data}>
            Print or save as PDF
          </button>
          {canDownload && (
            <button type="button" className="btn btn-primary" onClick={download} disabled={!data || exporting}>
              {exporting ? 'Preparing…' : `Download all for ${year}`}
            </button>
          )}
        </div>
        {canDownload && (
          <p className="hint">The download is one Excel file with a sheet for each contribution, ADA first, ready to share.</p>
        )}
      </section>

      <section className="ledger member-grid-sheet" aria-labelledby="grid-print-title">
        <div className="print-only">
          <h2>{organisation ? organisation.name : ''}</h2>
        </div>
        <h2 id="grid-print-title">
          {typeName}, {year}
        </h2>
        <p className="hint">
          {monthly
            ? 'Amounts in shillings. A green box means a payment came in that month.'
            : 'Amount each member gave, in shillings. Blank means nothing yet.'}
        </p>
        {state.status === 'loading' && !data && <p className="muted">Loading…</p>}
        {state.status === 'error' && <p className="error">{state.error}</p>}
        {data && data.members.length === 0 && <p className="muted">There are no members yet.</p>}
        {data && data.members.length > 0 && !monthly && (
          <table className="month-grid member-grid member-list">
            <thead>
              <tr>
                <th scope="col">Member</th>
                <th scope="col">Amount</th>
              </tr>
            </thead>
            <tbody>
              {data.members.map((m) => (
                <tr key={m.memberId}>
                  <th scope="row">
                    {m.memberNumber ? <span className="member-no">{m.memberNumber}</span> : null}
                    {m.name}
                  </th>
                  <td className={m.total > 0 ? 'cell-paid' : 'cell-empty'}>{m.total > 0 ? formatNumber(m.total) : ''}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Total</th>
                <td>{formatNumber(data.total)}</td>
              </tr>
              <tr>
                <th scope="row">Members who gave</th>
                <td>{data.members.filter((m) => m.total > 0).length}</td>
              </tr>
            </tfoot>
          </table>
        )}
        {data && data.members.length > 0 && monthly && (
          <div className="grid-wrap" role="region" aria-label={`${typeName} ${year}, member by month`} tabIndex={0}>
            <table className="month-grid member-grid">
              <thead>
                <tr>
                  <th scope="col">Member</th>
                  {data.months.map((m) => (
                    <th scope="col" key={m}>{monthLabel(m).slice(0, 3)}</th>
                  ))}
                  <th scope="col">Total</th>
                </tr>
              </thead>
              <tbody>
                {data.members.map((m) => (
                  <tr key={m.memberId}>
                    <th scope="row">
                      {m.memberNumber ? <span className="member-no">{m.memberNumber}</span> : null}
                      {m.name}
                    </th>
                    {m.amounts.map((a, i) => (
                      <td
                        key={data.months[i]}
                        className={a > 0 ? 'cell-paid' : 'cell-empty'}
                        aria-label={a > 0 ? `${monthLabel(data.months[i])}: paid ${formatTZS(a)}` : `${monthLabel(data.months[i])}: nothing`}
                      >
                        {a > 0 ? formatNumber(a) : ''}
                      </td>
                    ))}
                    <td className="grid-total">{m.total ? formatNumber(m.total) : '–'}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">Total</th>
                  {data.monthTotals.map((t, i) => (
                    <td key={data.months[i]}>{t ? formatNumber(t) : '–'}</td>
                  ))}
                  <td className="grid-total">{formatNumber(data.total)}</td>
                </tr>
                <tr>
                  <th scope="row">Paid</th>
                  {data.monthPayers.map((n, i) => (
                    <td key={data.months[i]}>{n}</td>
                  ))}
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
