import type { UserRole } from '@dring/shared';
import type { ReactNode } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../../lib/auth-context';
import { useI18n, type TranslationKey } from '../../lib/i18n';
import { Button } from '../nodex/button/component';
import { LanguageSwitcher } from './LanguageSwitcher';

interface NavItem {
  to: string;
  labelKey: TranslationKey;
  roles: UserRole[];
}

const NAV_ITEMS: NavItem[] = [
  { to: '/annotate', labelKey: 'nav.annotate', roles: ['annotator', 'admin'] },
  { to: '/review', labelKey: 'nav.review', roles: ['reviewer', 'admin'] },
  { to: '/manager', labelKey: 'nav.manager', roles: ['manager', 'admin'] },
  { to: '/benchmark', labelKey: 'nav.benchmark', roles: ['viewer', 'admin'] },
  { to: '/gallery', labelKey: 'nav.gallery', roles: ['viewer', 'admin'] },
  { to: '/admin', labelKey: 'nav.admin', roles: ['admin'] },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { user, logout, hasRole } = useAuth();
  const { t } = useI18n();
  const navigate = useNavigate();

  const visibleNav = NAV_ITEMS.filter((item) => hasRole(...item.roles));

  async function handleLogout() {
    await logout();
    navigate('/login');
  }

  return (
    <div className="min-h-screen bg-paper text-ink">
      <header className="border-b border-grid">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 px-page py-5">
          <div className="flex items-center gap-6">
            <NavLink
              to="/"
              aria-label="dring"
              title="dring"
              className="inline-flex items-center rounded-[8px] transition-opacity duration-control hover:opacity-80 focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-ink"
            >
              <svg
                viewBox="0 0 64 64"
                fill="none"
                aria-hidden="true"
                className="h-[30px] w-[30px] shrink-0"
              >
                <rect width="64" height="64" rx="14" fill="var(--nx-ink)" />
                <circle
                  cx="38.5"
                  cy="32"
                  r="13.5"
                  stroke="var(--nx-muted)"
                  strokeWidth="5.6"
                />
                <circle
                  cx="25.5"
                  cy="32"
                  r="13.5"
                  stroke="var(--nx-ink)"
                  strokeWidth="9.4"
                />
                <circle
                  cx="25.5"
                  cy="32"
                  r="13.5"
                  stroke="var(--nx-paper)"
                  strokeWidth="5.6"
                />
              </svg>
            </NavLink>

            <nav aria-label={t('app.primaryNavAria')} className="flex items-center gap-1">
              {visibleNav.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) =>
                    [
                      'rounded-pill px-3.5 py-1.5 text-[11.5px] font-semibold tracking-[0.01em] transition-colors duration-control',
                      isActive ? 'bg-ink text-paper' : 'text-muted hover:text-ink',
                    ].join(' ')
                  }
                >
                  {t(item.labelKey)}
                </NavLink>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-3">
            <LanguageSwitcher />
            {user && (
              <>
                <span className="hidden text-[11.5px] font-medium text-ink sm:inline">
                  {user.name}
                </span>
                <Button variant="quiet" onClick={handleLogout}>
                  {t('app.signOut')}
                </Button>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] px-page py-8">{children}</main>
    </div>
  );
}
