import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import QuickAdd from './QuickAdd.jsx';
import RecentPayments from './RecentPayments.jsx';
import VoidDialog from './VoidDialog.jsx';
import Dashboard from './Dashboard.jsx';
import Members from './Members.jsx';
import Reports from './Reports.jsx';
import Team from './Team.jsx';
import ContributionTypes from './ContributionTypes.jsx';
import Money, { BalanceSummary } from './Money.jsx';
import MemberGrid from './MemberGrid.jsx';
import Admin from './Admin.jsx';
import Account from './Account.jsx';

const ROLE_LABELS = { OWNER: 'Treasurer', ASSISTANT: 'Assistant', MEMBER: 'Member' };

const PAGES = [
  { id: 'add', label: 'Add payment', short: 'Add' },
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'money', label: 'Balance', feature: 'money' },
  { id: 'grid', label: 'Who paid', feature: 'whoPaid' },
  { id: 'reports', label: 'Reports', feature: 'reports' },
  { id: 'members', label: 'Members' },
  { id: 'types', label: 'Contribution types', short: 'Types' },
  // Reached from the header, and only for the treasurer, so the tab row stays short on a phone.
  { id: 'team', label: 'Team', ownerOnly: true, hidden: true },
  { id: 'admin', label: 'Groups', adminOnly: true, hidden: true },
  { id: 'account', label: 'Password', hidden: true },
];

// A page is shown unless the main admin switched its feature off for this group.
function allowed(p, user, off) {
  if (p.ownerOnly && user.role !== 'OWNER') return false;
  if (p.adminOnly && !user.isAdmin) return false;
  if (p.feature && off.includes(p.feature)) return false;
  return true;
}

// The address ends in #members or #types, so a refresh keeps you on the same screen.
function readPage(user, off) {
  const id = window.location.hash.replace('#', '');
  return PAGES.some((p) => p.id === id && allowed(p, user, off)) ? id : 'add';
}

export default function Shell({ user, organisation, onSignOut }) {
  const off = (organisation && organisation.disabledPages) || [];
  const [page, setPage] = useState(() => readPage(user, off));
  const [prefill, setPrefill] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);

  function goTo(id) {
    setPage(id);
    try {
      window.history.replaceState(null, '', `#${id}`);
    } catch {
      /* the address bar just will not update */
    }
  }
  const [voiding, setVoiding] = useState(null);
  const [toast, setToast] = useState(null);

  const refresh = useCallback(() => setRefreshKey((n) => n + 1), []);
  const notify = useCallback((message) => setToast({ message, id: Date.now() }), []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(timer);
  }, [toast]);

  // From the dashboard: open Add payment already filled in for someone who still owes.
  function recordFor(details) {
    setPrefill(details);
    goTo('add');
  }

  async function confirmVoid(reason) {
    await api.voidPayment(voiding.id, reason);
    setVoiding(null);
    notify('Payment voided');
    refresh();
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-name">Contributions</span>
          <span className="brand-org">{organisation ? organisation.name : ''}</span>
        </div>
        <div className="who">
          <span className="who-name">{user.name}</span>
          <span className="who-role">{ROLE_LABELS[user.role] || user.role}</span>
          {user.isAdmin && (
            <button
              type="button"
              className="btn btn-quiet"
              aria-current={page === 'admin' ? 'page' : undefined}
              onClick={() => goTo('admin')}
            >
              Groups
            </button>
          )}
          {user.role === 'OWNER' && (
            <button
              type="button"
              className="btn btn-quiet"
              aria-current={page === 'team' ? 'page' : undefined}
              onClick={() => goTo('team')}
            >
              Team
            </button>
          )}
          <button
            type="button"
            className="btn btn-quiet"
            aria-current={page === 'account' ? 'page' : undefined}
            onClick={() => goTo('account')}
          >
            Password
          </button>
          <button type="button" className="btn btn-quiet" onClick={onSignOut}>Sign out</button>
        </div>
      </header>

      <nav className="tabs" aria-label="Sections">
        {PAGES.filter((p) => !p.hidden && allowed(p, user, off)).map((p) => (
          <button
            key={p.id}
            type="button"
            className="tab"
            aria-current={page === p.id ? 'page' : undefined}
            aria-label={p.short ? p.label : undefined}
            onClick={() => goTo(p.id)}
          >
            {p.short ? (
              <>
                <span className="tab-full">{p.label}</span>
                <span className="tab-short" aria-hidden="true">{p.short}</span>
              </>
            ) : (
              p.label
            )}
          </button>
        ))}
      </nav>

      <main className="workspace">
        {page === 'add' && (
          <>
            <QuickAdd
              refreshKey={refreshKey}
              onSaved={refresh}
              notify={notify}
              prefill={prefill}
              onPrefillUsed={() => setPrefill(null)}
            />
            <RecentPayments refreshKey={refreshKey} onVoid={setVoiding} />
          </>
        )}
        {page === 'dashboard' && (
          <>
            {!off.includes('money') && <BalanceSummary onOpen={() => goTo('money')} refreshKey={refreshKey} />}
            <Dashboard notify={notify} onRecord={recordFor} onVoid={setVoiding} refreshKey={refreshKey} />
          </>
        )}
        {page === 'money' && !off.includes('money') && <Money role={user.role} notify={notify} refreshKey={refreshKey} />}
        {page === 'grid' && !off.includes('whoPaid') && (
          <MemberGrid notify={notify} organisation={organisation} canDownload={!off.includes('downloads')} />
        )}
        {page === 'admin' && user.isAdmin && <Admin notify={notify} />}
        {page === 'account' && <Account user={user} notify={notify} />}
        {page === 'reports' && !off.includes('reports') && (
          <Reports notify={notify} canDownload={!off.includes('downloads')} showExpenses={!off.includes('money')} />
        )}
        {page === 'members' && <Members notify={notify} />}
        {page === 'team' && user.role === 'OWNER' && <Team me={user} notify={notify} />}
        {page === 'types' && <ContributionTypes role={user.role} notify={notify} />}
      </main>

      <VoidDialog payment={voiding} onCancel={() => setVoiding(null)} onConfirm={confirmVoid} />

      <div className="toast-region" role="status" aria-live="polite">
        {toast && <div className="toast" key={toast.id}>{toast.message}</div>}
      </div>
    </div>
  );
}
