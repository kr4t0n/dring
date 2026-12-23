import { useState } from 'react';
import { Button } from '../../components/nodex/button/component';
import { useI18n, type TranslationKey } from '../../lib/i18n';
import { AdminAnalyticsTab } from './AdminAnalyticsTab';
import { AdminIngestTab } from './AdminIngestTab';
import { AdminMatchesTab } from './AdminMatchesTab';
import { AdminUsersTab } from './AdminUsersTab';

type AdminTab = 'analytics' | 'matches' | 'users' | 'ingest';

const TABS: ReadonlyArray<{ id: AdminTab; labelKey: TranslationKey }> = [
  { id: 'analytics', labelKey: 'admin.tab.analytics' },
  { id: 'matches', labelKey: 'admin.tab.matches' },
  { id: 'users', labelKey: 'admin.tab.users' },
  { id: 'ingest', labelKey: 'admin.tab.ingest' },
];

export function AdminPage() {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<AdminTab>('analytics');

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-grid pb-5">
        <div>
          <p className="text-[9.5px] font-medium uppercase tracking-[0.14em] text-muted">
            {t('admin.kicker')}
          </p>
          <h1 className="mt-1 text-[28px] font-bold tracking-[-0.025em] text-ink">
            {t('admin.heading')}
          </h1>
        </div>

        <nav aria-label={t('admin.sectionsAria')} className="flex flex-wrap items-center gap-1.5">
          {TABS.map((tab) => (
            <Button
              key={tab.id}
              variant={activeTab === tab.id ? 'solid' : 'outline'}
              onClick={() => setActiveTab(tab.id)}
            >
              {t(tab.labelKey)}
            </Button>
          ))}
        </nav>
      </header>

      {activeTab === 'analytics' && <AdminAnalyticsTab />}
      {activeTab === 'matches' && <AdminMatchesTab />}
      {activeTab === 'users' && <AdminUsersTab />}
      {activeTab === 'ingest' && <AdminIngestTab />}
    </div>
  );
}
