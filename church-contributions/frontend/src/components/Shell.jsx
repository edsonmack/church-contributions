import { useCallback, useEffect, useRef, useState } from 'react';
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

// place: 'tab' shows in the row of tabs, 'menu' in the menu under your name, 'button' is the round
// Add payment button at the bottom.
const PAGES = [
  { id: 'add', label: 'Add payment', place: 'button' },
  { id: 'dashboard', label: 'Dashboard', place: 'tab' },
  { id: 'money', label: 'Balance', feature: 'money', place: 'tab' },
  { id: 'grid', label: 'Who paid', feature: 'whoPaid', place: 'tab' },
  { id: 'reports', label: 'Reports', feature: 'reports', place: 'tab' },
  { id: 'members', label: 'Members', place: 'menu' },
  { id: 'types', label: 'Contribution types', place: 'menu' },
  { id: 'team', label: 'Team', ownerOnly: true, place: 'menu' },
  { id: 'admin', label: 'Groups', adminOnly: true, place: 'menu' },
  { id: 'account', label: 'Change password', place: 'menu' },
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

// Your name at the top right. Opens a short menu with the less used pages and Sign out.
function UserMenu({ user, items, current, onPick, onSignOut }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    const esc = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  return (
    <div className="user-menu" ref={ref}>
      <button
        type="button"
        className="user-menu-button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className="user-menu-name">{user.name}</span>
        <span className="user-menu-role">{ROLE_LABELS[user.role] || user.role}</span>
        <span className="user-menu-caret" aria-hidden="true">▾</span>
      </button>
      {open && (
        <div className="user-menu-list" role="menu">
          {items.map((p) => (
            <button
              key={p.id}
              type="button"
              role="menuitem"
              className="user-menu-item"
              aria-current={current === p.id ? 'page' : undefined}
              onClick={() => {
                setOpen(false);
                onPick(p.id);
              }}
            >
              {p.label}
            </button>
          ))}
          <button type="button" role="menuitem" className="user-menu-item is-signout" onClick={onSignOut}>
            Sign out
          </button>
        </div>
      )}
    </div>
  );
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
        <UserMenu
          user={user}
          items={PAGES.filter((p) => p.place === 'menu' && allowed(p, user, off))}
          current={page}
          onPick={goTo}
          onSignOut={onSignOut}
        />
      </header>

      <nav className="tabs" aria-label="Sections">
        {PAGES.filter((p) => p.place === 'tab' && allowed(p, user, off)).map((p) => (
          <button
            key={p.id}
            type="button"
            className="tab"
            aria-current={page === p.id ? 'page' : undefined}
            onClick={() => goTo(p.id)}
          >
            {p.label}
          </button>
        ))}
      </nav>

      {page !== 'add' && (
        <button type="button" className="fab" onClick={() => goTo('add')}>
          <span aria-hidden="true">+</span> Add payment
        </button>
      )}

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
