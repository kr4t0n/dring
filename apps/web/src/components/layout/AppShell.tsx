import type { UserRole } from '@dring/shared';
import type { ReactNode } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../../lib/auth-context';
import { Badge } from '../nodex/badge/component';
import { Button } from '../nodex/button/component';

interface NavItem {
  to: string;
  label: string;
  roles: UserRole[];
}

const NAV_ITEMS: NavItem[] = [
  { to: '/annotate', label: 'Annotate', roles: ['annotator', 'admin'] },
  { to: '/review', label: 'Review', roles: ['reviewer', 'admin'] },
  { to: '/benchmark', label: 'Benchmark', roles: ['viewer', 'admin'] },
  { to: '/gallery', label: 'Gallery', roles: ['viewer', 'admin'] },
  { to: '/admin', label: 'Admin', roles: ['admin'] },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { user, logout, hasRole } = useAuth();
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
                Design Arena · Slides
              </span>
            </NavLink>

            <nav aria-label="Primary" className="flex items-center gap-1">
              {visibleNav.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) =>
                    [
                      'rounded-pill px-3.5 py-1.5 text-[11.5px] font-semibold tracking-[0.01em] transition-colors duration-control',
                      isActive
                        ? 'bg-ink text-paper'
                        : 'text-muted hover:text-ink',
                    ].join(' ')
                  }
                >
                  {item.label}
                </NavLink>
              ))}
            </nav>
          </div>

          {user && (
            <div className="flex items-center gap-3">
              <div className="hidden items-center gap-2 sm:flex">
                <span className="text-[11.5px] font-medium text-ink">{user.name}</span>
                <div className="flex items-center gap-1">
                  {user.roles.map((role) => (
                    <Badge key={role} variant="outline">
                      {role}
                    </Badge>
                  ))}
                </div>
              </div>
              <Button variant="quiet" onClick={handleLogout}>
                Sign out
              </Button>
            </div>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] px-page py-8">{children}</main>
    </div>
  );
}
