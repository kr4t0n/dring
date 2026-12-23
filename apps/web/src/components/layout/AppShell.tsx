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
          <div className="flex items-baseline gap-6">
            <NavLink to="/" className="flex items-baseline gap-2.5">
              <span className="text-[19px] font-extrabold tracking-[-0.03em] text-ink">dring</span>
              <span className="text-[9.5px] font-medium uppercase tracking-[0.08em] text-muted">
                {t('app.subtitle')}
              </span>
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
