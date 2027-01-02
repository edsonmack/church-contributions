import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { api } from '../api.js';
import QuickAdd from './QuickAdd.jsx';
import RecentPayments from './RecentPayments.jsx';
import VoidDialog from './VoidDialog.jsx';
import ChangeMethodDialog from './ChangeMethodDialog.jsx';
import Dashboard from './Dashboard.jsx';
import Members from './Members.jsx';
import Reports from './Reports.jsx';
import Team from './Team.jsx';
import ContributionTypes from './ContributionTypes.jsx';
import Money from './Money.jsx';
import Incoming from './Incoming.jsx';
import Admin from './Admin.jsx';
import Account from './Account.jsx';
import CreditSales from './CreditSales.jsx';

const ROLE_LABELS = { OWNER: 'Treasurer', ASSISTANT: 'Assistant', MEMBER: 'Member' };

// place: 'tab' shows in the row of tabs, 'menu' in the menu under your name, 'button' is the round
// Add payment button at the bottom.
const PAGES = [
  { id: 'add', label: 'Add payment', place: 'button' },
  { id: 'dashboard', label: 'Dashboard', place: 'tab' },
  { id: 'money', label: 'Balance', feature: 'money', place: 'tab' },
  { id: 'reports', label: 'Reports', feature: 'reports', place: 'tab' },
  { id: 'credit', label: 'Sold on credit', place: 'menu' },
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
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className="h-auto min-w-0 max-w-[60%] gap-2 px-3 py-1.5 text-left">
          <span className="flex min-w-0 flex-col items-end leading-tight">
            <span className="max-w-full truncate text-base font-bold text-fg">{user.name}</span>
            <span className="text-xs font-normal text-muted">{ROLE_LABELS[user.role] || user.role}</span>
          </span>
          <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {items.map((p) => (
          <DropdownMenuItem
            key={p.id}
            onSelect={() => onPick(p.id)}
            className={current === p.id ? 'font-bold text-ink' : undefined}
            aria-current={current === p.id ? 'page' : undefined}
          >
            {p.label}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onSignOut} className="text-void">
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ChevronDown() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 shrink-0 text-muted" fill="currentColor">
      <path d="M5.3 7.3a1 1 0 0 1 1.4 0L10 10.6l3.3-3.3a1 1 0 1 1 1.4 1.4l-4 4a1 1 0 0 1-1.4 0l-4-4a1 1 0 0 1 0-1.4z" />
    </svg>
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
  const [changing, setChanging] = useState(null);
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

  async function confirmChange(body) {
    await api.changePaymentMethod(changing.id, body);
    setChanging(null);
    notify('Saved how it was paid');
    refresh();
  }

  return (
    <div className="app">
      <header className="flex items-center justify-between gap-3 pb-3 pt-[calc(12px+env(safe-area-inset-top,0px))]">
        <div className="min-w-0">
          <div className="text-2xl font-bold leading-tight text-ink">Contributions</div>
          <div className="truncate text-xs font-semibold uppercase tracking-wider text-muted">
            {organisation ? organisation.name : ''}
          </div>
        </div>
        <UserMenu
          user={user}
          items={PAGES.filter((p) => p.place === 'menu' && allowed(p, user, off))}
          current={page}
          onPick={goTo}
          onSignOut={onSignOut}
        />
      </header>

      <nav
        className="sticky top-0 z-20 -mx-4 mb-4 bg-desk/95 px-4 py-2 backdrop-blur print:hidden"
        aria-label="Sections"
      >
        <div className="flex gap-1 rounded-2xl border border-rule-soft bg-paper p-1">
          {PAGES.filter((p) => p.place === 'tab' && allowed(p, user, off)).map((p) => (
            <button
              key={p.id}
              type="button"
              aria-current={page === p.id ? 'page' : undefined}
              onClick={() => goTo(p.id)}
              className={cn(
                'min-h-10 flex-1 cursor-pointer whitespace-nowrap rounded-xl border-0 px-1 text-[0.95rem] font-semibold transition-colors',
                page === p.id ? 'bg-ink text-on-ink shadow-sm' : 'bg-transparent text-muted hover:text-fg'
              )}
            >
              {p.label}
            </button>
          ))}
        </div>
      </nav>

      {page !== 'add' && (
        <Button
          size="lg"
          onClick={() => goTo('add')}
          className="fixed bottom-[calc(18px+env(safe-area-inset-bottom,0px))] right-4 z-30 h-14 rounded-full px-6 text-lg shadow-xl print:hidden"
        >
          <span aria-hidden="true" className="text-2xl leading-none">+</span> Add payment
        </Button>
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
            <RecentPayments refreshKey={refreshKey} onVoid={setVoiding} onChange={setChanging} />
          </>
        )}
        {page === 'dashboard' && (
          <>
            <Incoming refreshKey={refreshKey} />
            <Dashboard
              notify={notify}
              onRecord={recordFor}
              onVoid={setVoiding}
              onChangeMethod={setChanging}
              refreshKey={refreshKey}
              orgId={organisation ? organisation.id : null}
              savedCollectorLine={organisation ? organisation.adaCollectorLine || '' : ''}
            />
          </>
        )}
        {page === 'money' && !off.includes('money') && <Money role={user.role} notify={notify} refreshKey={refreshKey} />}
        {page === 'admin' && user.isAdmin && <Admin notify={notify} />}
        {page === 'account' && <Account user={user} notify={notify} />}
        {page === 'reports' && !off.includes('reports') && (
          <Reports
            notify={notify}
            canDownload={!off.includes('downloads')}
            canWorkbook={!off.includes('whoPaid')}
            showExpenses={!off.includes('money')}
          />
        )}
        {page === 'credit' && <CreditSales role={user.role} notify={notify} onSaved={refresh} />}
        {page === 'members' && <Members notify={notify} />}
        {page === 'team' && user.role === 'OWNER' && <Team me={user} notify={notify} />}
        {page === 'types' && <ContributionTypes role={user.role} notify={notify} />}
      </main>

      <VoidDialog payment={voiding} onCancel={() => setVoiding(null)} onConfirm={confirmVoid} />
      <ChangeMethodDialog payment={changing} onCancel={() => setChanging(null)} onConfirm={confirmChange} />

      <div className="toast-region" role="status" aria-live="polite">
        {toast && <div className="toast" key={toast.id}>{toast.message}</div>}
      </div>
    </div>
  );
}
