import { useState } from 'react';
import { Button } from '../../components/nodex/button/component';
import { AdminAnalyticsTab } from './AdminAnalyticsTab';
import { AdminIngestTab } from './AdminIngestTab';
import { AdminMatchesTab } from './AdminMatchesTab';
import { AdminUsersTab } from './AdminUsersTab';

type AdminTab = 'analytics' | 'matches' | 'users' | 'ingest';

const TABS: Array<{ id: AdminTab; label: string }> = [
  { id: 'analytics', label: 'Consistency & Quality' },
  { id: 'matches', label: 'Matches & Tickets' },
  { id: 'users', label: 'Users & Roles' },
  { id: 'ingest', label: 'Data Ingestion' },
];

export function AdminPage() {
  const [activeTab, setActiveTab] = useState<AdminTab>('analytics');

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-grid pb-5">
        <div>
          <p className="text-[9.5px] font-medium uppercase tracking-[0.14em] text-muted">
            Admin · Operations & Diagnostics
          </p>
          <h1 className="mt-1 text-[28px] font-bold tracking-[-0.025em] text-ink">
            Arena Control Console
          </h1>
          <p className="mt-1 text-[12px] text-muted">
            Audit rater reliability and position bias, split matches into overlapped blind tickets, manage RBAC accounts, and ingest S3 artifact manifests.
          </p>
        </div>

        <nav aria-label="Admin sections" className="flex flex-wrap items-center gap-1.5">
          {TABS.map((tab) => (
            <Button
              key={tab.id}
              variant={activeTab === tab.id ? 'solid' : 'outline'}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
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
