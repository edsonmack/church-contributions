import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { formatTZS } from '../format.js';

const PAGE_LABELS = {
  money: 'Balance and expenses',
  whoPaid: 'Every-member Excel file',
  reports: 'Reports',
  downloads: 'Excel downloads',
};
const TYPES = [
  ['CHURCH', 'Church'],
  ['OTHER', 'Kikoba or other group'],
  ['WEDDING', 'Wedding'],
  ['FUNERAL', 'Funeral'],
  ['SENDOFF', 'Send-off'],
];

function AddSpace({ onDone, notify }) {
  const [name, setName] = useState('');
  const [type, setType] = useState('CHURCH');
  const [treasurerName, setTreasurerName] = useState('');
  const [treasurerEmail, setTreasurerEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(e) {
    e.preventDefault();
    setError('');
    if (!name.trim()) return setError("Enter the group's name.");
    if (!treasurerName.trim()) return setError("Enter the treasurer's name.");
    if (password.length < 8) return setError('The password needs at least 8 characters.');
    setBusy(true);
    try {
      const { space } = await api.addSpace({
        name: name.trim(),
        type,
        treasurerName: treasurerName.trim(),
        treasurerEmail: treasurerEmail.trim(),
        password,
      });
      notify(`Added ${space.name}. Give ${space.treasurer.name} the email and password to sign in.`);
      setName('');
      setTreasurerName('');
      setTreasurerEmail('');
      setPassword('');
      onDone();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} noValidate>
      <div className="field">
        <label htmlFor="sp-name">Group name</label>
        <input id="sp-name" type="text" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="sp-type">Kind of group</label>
        <select id="sp-type" value={type} onChange={(e) => setType(e.target.value)}>
          {TYPES.map(([v, l]) => (
            <option key={v} value={v}>{l}</option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="sp-tname">Treasurer's name</label>
        <input id="sp-tname" type="text" value={treasurerName} onChange={(e) => setTreasurerName(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="sp-temail">Treasurer's email (their login)</label>
        <input id="sp-temail" type="email" autoComplete="off" value={treasurerEmail} onChange={(e) => setTreasurerEmail(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="sp-pass">Password for them to start with</label>
        <input
          id="sp-pass"
          type={show ? 'text' : 'password'}
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <label className="switch-row">
          <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />
          Show password
        </label>
        <p className="hint">They can change it after signing in, under Password at the top.</p>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
        {busy ? 'Adding…' : 'Add group'}
      </button>
    </form>
  );
}

function SpaceRow({ space, pages, onChanged, notify }) {
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  async function toggle(page, on) {
    const next = on ? space.disabledPages.filter((p) => p !== page) : [...space.disabledPages, page];
    setBusy(true);
    try {
      await api.updateSpace(space.id, { disabledPages: next });
      notify(`${PAGE_LABELS[page]} ${on ? 'switched on' : 'switched off'} for ${space.name}`);
      onChanged();
    } catch (err) {
      notify(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="row">
      <div className="row-body">
        <div className="row-name">
          {space.name}
          {space.isMine && <span className="chip chip-paid">Your group</span>}
        </div>
        <div className="row-line">
          {space.activeMembers} members · collected {formatTZS(space.collected)} · spent {formatTZS(space.spent)}
        </div>
        <div className="row-line">
          Balance <strong>{formatTZS(space.balance)}</strong>
          {space.treasurers.length ? ` · treasurer ${space.treasurers.join(', ')}` : ''}
        </div>
        {open && (
          <>
            {space.contributions.length > 0 && (
              <ul className="share-legend">
                {space.contributions.map((c) => (
                  <li key={c.name}>
                    <span className="share-name">{c.name}</span>
                    <span className="share-value">{formatTZS(c.collected)}</span>
                  </li>
                ))}
              </ul>
            )}
            <h3 className="group-title">Pages</h3>
            {pages.map((p) => (
              <label key={p} className="switch-row">
                <input
                  type="checkbox"
                  checked={!space.disabledPages.includes(p)}
                  disabled={busy}
                  onChange={(e) => toggle(p, e.target.checked)}
                />
                {PAGE_LABELS[p] || p}
              </label>
            ))}
          </>
        )}
      </div>
      <div className="row-actions">
        <button type="button" className="btn btn-link" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Hide' : 'Details'}
        </button>
      </div>
    </li>
  );
}

// The main admin's page: every group's totals, adding a group, and switching its pages on or off.
export default function Admin({ notify, onChanged }) {
  const [state, setState] = useState({ status: 'loading', spaces: [], pages: [], error: '' });

  const load = useCallback(async () => {
    try {
      const { spaces, pages } = await api.adminSpaces();
      setState({ status: 'ready', spaces, pages, error: '' });
    } catch (err) {
      setState((s) => ({ ...s, status: 'error', error: err.message }));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const reload = () => {
    load();
    if (onChanged) onChanged();
  };

  return (
    <>
      <section className="ledger" aria-labelledby="spaces-title">
        <h2 id="spaces-title">Groups</h2>
        <p className="hint">Totals only. Each group's members and payments are seen by its own treasurer and assistants.</p>
        {state.status === 'loading' && <p className="muted">Loading…</p>}
        {state.status === 'error' && <p className="error">{state.error}</p>}
        {state.spaces.length > 0 && (
          <ul className="rows">
            {state.spaces.map((s) => (
              <SpaceRow key={s.id} space={s} pages={state.pages} onChanged={reload} notify={notify} />
            ))}
          </ul>
        )}
      </section>
      <section className="sheet" aria-labelledby="add-space-title">
        <h2 id="add-space-title">Add a group</h2>
        <AddSpace onDone={reload} notify={notify} />
      </section>
    </>
  );
}
