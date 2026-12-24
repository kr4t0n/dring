import type { InviteRole, UserRole } from '@dring/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Link2, ShieldAlert, UserPlus, X } from 'lucide-react';
import { useState } from 'react';
import { Alert } from '../../components/nodex/alert/component';
import { Badge } from '../../components/nodex/badge/component';
import { Button } from '../../components/nodex/button/component';
import { Card, CardBody, CardTitle } from '../../components/nodex/card/component';
import { Checkbox, CheckboxGroup } from '../../components/nodex/checkbox/component';
import { Code } from '../../components/nodex/code/component';
import { Input } from '../../components/nodex/input/component';
import { Rule } from '../../components/nodex/rule/component';
import { Select } from '../../components/nodex/select/component';
import { Status } from '../../components/nodex/status/component';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../components/nodex/table/component';
import { Textarea } from '../../components/nodex/textarea/component';
import {
  apiRequest,
  type AdminInviteDto,
  type AdminUserDto,
  type DuplicateSignalDto,
  type InviteMode,
} from '../../lib/api';
import { useI18n } from '../../lib/i18n';

const ALL_ROLES: UserRole[] = ['annotator', 'reviewer', 'viewer', 'admin'];
const INVITE_ROLES: InviteRole[] = ['annotator', 'reviewer', 'viewer'];

type ExpiryOption = '24' | '168' | '720' | 'never';

export function AdminUsersTab() {
  const queryClient = useQueryClient();
  const { t, tRole, formatDateTime } = useI18n();

  // Direct create-user state
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newBackground, setNewBackground] = useState('');
  const [newRoles, setNewRoles] = useState<UserRole[]>(['annotator']);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [editingBackground, setEditingBackground] = useState('');

  // Invite generator state
  const [inviteMode, setInviteMode] = useState<InviteMode>('cohort');
  const [inviteLabel, setInviteLabel] = useState('');
  const [inviteMaxUses, setInviteMaxUses] = useState('20');
  const [inviteCount, setInviteCount] = useState('1');
  const [inviteExpiry, setInviteExpiry] = useState<ExpiryOption>('168');
  const [inviteRequireApproval, setInviteRequireApproval] = useState(true);
  const [inviteDomains, setInviteDomains] = useState('');
  const [inviteRoles, setInviteRoles] = useState<InviteRole[]>(['annotator']);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const [feedback, setFeedback] = useState<{ kind: 'note' | 'important'; text: string } | null>(
    null,
  );

  const usersQuery = useQuery({
    queryKey: ['admin-users'],
    queryFn: () => apiRequest<{ users: AdminUserDto[] }>('/api/admin/users'),
  });

  const invitesQuery = useQuery({
    queryKey: ['admin-invites'],
    queryFn: () => apiRequest<{ invites: AdminInviteDto[] }>('/api/admin/invites'),
  });

  const createUserMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ user: AdminUserDto }>('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          name: newName.trim(),
          email: newEmail.trim(),
          password: newPassword,
          background: newBackground.trim(),
          roles: newRoles,
        }),
      }),
    onSuccess: (res) => {
      setFeedback({
        kind: 'note',
        text: t('adminUsers.createdUser', { email: res.user.email }),
      });
      setNewName('');
      setNewEmail('');
      setNewPassword('');
      setNewBackground('');
      setNewRoles(['annotator']);
      void queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (err) => {
      setFeedback({
        kind: 'important',
        text: err instanceof Error ? err.message : t('adminUsers.createFailed'),
      });
    },
  });

  const updateUserMutation = useMutation({
    mutationFn: ({
      id,
      roles,
      isActive,
      background,
    }: {
      id: string;
      roles?: UserRole[];
      isActive?: boolean;
      background?: string;
    }) =>
      apiRequest<{ user: AdminUserDto }>(`/api/admin/users/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ roles, isActive, background }),
      }),
    onSuccess: () => {
      setFeedback({ kind: 'note', text: t('adminUsers.updatedUser') });
      setEditingUserId(null);
      setEditingBackground('');
      void queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (err) => {
      setFeedback({
        kind: 'important',
        text: err instanceof Error ? err.message : t('adminUsers.updateFailed'),
      });
    },
  });

  const approveUserMutation = useMutation({
    mutationFn: (user: AdminUserDto) =>
      apiRequest<{ user: AdminUserDto }>(`/api/admin/users/${user.id}/approve`, {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    onSuccess: (res) => {
      setFeedback({
        kind: 'note',
        text: t('adminUsers.approvedUser', { email: res.user.email }),
      });
      void queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (err) => {
      setFeedback({
        kind: 'important',
        text: err instanceof Error ? err.message : t('adminUsers.updateFailed'),
      });
    },
  });

  const rejectUserMutation = useMutation({
    mutationFn: (user: AdminUserDto) =>
      apiRequest<{ user: AdminUserDto }>(`/api/admin/users/${user.id}/reject`, {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    onSuccess: (res) => {
      setFeedback({
        kind: 'note',
        text: t('adminUsers.rejectedUser', { email: res.user.email }),
      });
      void queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (err) => {
      setFeedback({
        kind: 'important',
        text: err instanceof Error ? err.message : t('adminUsers.updateFailed'),
      });
    },
  });

  const createInviteMutation = useMutation({
    mutationFn: () => {
      const parsedMaxUses =
        inviteMode === 'single_use'
          ? 1
          : Math.max(2, Math.min(1000, Number.parseInt(inviteMaxUses, 10) || 20));
      const parsedCount =
        inviteMode === 'single_use'
          ? Math.max(1, Math.min(50, Number.parseInt(inviteCount, 10) || 1))
          : 1;
      const allowedEmailDomains = inviteDomains
        .split(',')
        .map((d) => d.trim().toLowerCase())
        .filter(Boolean);
      const expiresInHours = inviteExpiry === 'never' ? null : Number.parseInt(inviteExpiry, 10);

      return apiRequest<{ invites: AdminInviteDto[] }>('/api/admin/invites', {
        method: 'POST',
        body: JSON.stringify({
          label: inviteLabel.trim(),
          roles: inviteRoles,
          maxUses: parsedMaxUses,
          count: parsedCount,
          requireApproval: inviteRequireApproval,
          allowedEmailDomains,
          expiresInHours,
        }),
      });
    },
    onSuccess: (res) => {
      setFeedback({
        kind: 'note',
        text: t('adminUsers.inviteCreatedSingle', {
          count: res.invites.length,
          label: inviteLabel.trim(),
        }),
      });
      setInviteLabel('');
      setInviteDomains('');
      if (inviteMode === 'single_use') {
        setInviteCount('1');
      }
      void queryClient.invalidateQueries({ queryKey: ['admin-invites'] });
    },
    onError: (err) => {
      setFeedback({
        kind: 'important',
        text: err instanceof Error ? err.message : t('adminUsers.inviteCreateFailed'),
      });
    },
  });

  const revokeInviteMutation = useMutation({
    mutationFn: (inv: AdminInviteDto) =>
      apiRequest<{ invite: AdminInviteDto }>(`/api/admin/invites/${inv.id}/revoke`, {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    onSuccess: (res) => {
      setFeedback({
        kind: 'note',
        text: t('adminUsers.inviteRevoked', { code: res.invite.code }),
      });
      void queryClient.invalidateQueries({ queryKey: ['admin-invites'] });
    },
    onError: (err) => {
      setFeedback({
        kind: 'important',
        text: err instanceof Error ? err.message : t('adminUsers.inviteRevokeFailed'),
      });
    },
  });

  function switchInviteMode(mode: InviteMode) {
    setInviteMode(mode);
    // Smart defaults: cohort links require approval; personal single-use links auto-approve
    setInviteRequireApproval(mode === 'cohort');
  }

  function toggleInviteRole(role: InviteRole) {
    setInviteRoles((prev) =>
      prev.includes(role)
        ? prev.length > 1
          ? prev.filter((r) => r !== role)
          : prev
        : [...prev, role],
    );
  }

  function toggleNewRole(role: UserRole) {
    setNewRoles((prev) =>
      prev.includes(role)
        ? prev.length > 1
          ? prev.filter((r) => r !== role)
          : prev
        : [...prev, role],
    );
  }

  function toggleExistingRole(user: AdminUserDto, role: UserRole) {
    const has = user.roles.includes(role);
    const next = has ? user.roles.filter((r) => r !== role) : [...user.roles, role];
    if (next.length === 0) return;
    updateUserMutation.mutate({ id: user.id, roles: next });
  }

  function startEditingBackground(user: AdminUserDto) {
    setEditingUserId(user.id);
    setEditingBackground(user.background);
  }

  function cancelEditingBackground() {
    setEditingUserId(null);
    setEditingBackground('');
  }

  function copyInviteLink(code: string) {
    const url = `${window.location.origin}/register?invite=${encodeURIComponent(code)}`;
    void navigator.clipboard.writeText(url).then(() => {
      setCopiedCode(code);
      window.setTimeout(() => {
        setCopiedCode((curr) => (curr === code ? null : curr));
      }, 1800);
    });
  }

  function formatDuplicateSignal(sig: DuplicateSignalDto): string {
    return sig.kind === 'same_device'
      ? t('adminUsers.duplicateSameDevice', { name: sig.matchedName, email: sig.matchedEmail })
      : t('adminUsers.duplicateSameIp', { name: sig.matchedName, email: sig.matchedEmail });
  }

  function renderUserStatus(u: AdminUserDto) {
    if (u.approvalStatus === 'pending') {
      return <Status state="working">{t('adminUsers.statusPending')}</Status>;
    }
    if (u.approvalStatus === 'rejected') {
      return <Status state="failed">{t('adminUsers.statusRejected')}</Status>;
    }
    return (
      <Status state={u.isActive ? 'done' : 'idle'}>
        {u.isActive ? t('adminUsers.statusActive') : t('adminUsers.statusDisabled')}
      </Status>
    );
  }

  function renderInviteStatus(inv: AdminInviteDto) {
    switch (inv.status) {
      case 'active':
        return <Status state="done">{t('adminUsers.inviteStatusActive')}</Status>;
      case 'exhausted':
        return <Status state="idle">{t('adminUsers.inviteStatusExhausted')}</Status>;
      case 'expired':
        return <Status state="idle">{t('adminUsers.inviteStatusExpired')}</Status>;
      case 'revoked':
        return <Status state="failed">{t('adminUsers.inviteStatusRevoked')}</Status>;
    }
  }

  const allUsers = usersQuery.data?.users ?? [];
  const pendingUsers = allUsers.filter((u) => u.approvalStatus === 'pending');
  const invites = invitesQuery.data?.invites ?? [];
  const busyApproving = approveUserMutation.isPending || rejectUserMutation.isPending;

  return (
    <div className="space-y-8">
      {feedback && (
        <Alert
          severity={feedback.kind}
          title={
            feedback.kind === 'important'
              ? t('adminUsers.updateErrorTitle')
              : t('adminUsers.updateSuccessTitle')
          }
        >
          {feedback.text}
        </Alert>
      )}

      {/* 1. Pending Self-Registration Approvals */}
      {pendingUsers.length > 0 && (
        <>
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle>{t('adminUsers.pendingTitle')}</CardTitle>
                <p className="mt-1 text-[11px] text-muted">{t('adminUsers.pendingHelp')}</p>
              </div>
              <Badge variant="solid">
                {t('adminUsers.pendingCount', { count: pendingUsers.length })}
              </Badge>
            </div>

            <CardBody className="mt-4 space-y-3">
              {pendingUsers.map((u) => (
                <div
                  key={u.id}
                  className="flex flex-col justify-between gap-4 rounded-[12px] border border-grid p-4 md:flex-row md:items-start"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[13px] font-bold text-ink">{u.name}</span>
                      <span className="font-mono text-[10.5px] text-muted">{u.email}</span>
                      {u.roles.map((role) => (
                        <Badge key={role} variant="outline">
                          {tRole(role)}
                        </Badge>
                      ))}
                      {u.inviteLabel && (
                        <Badge variant="quiet">
                          {t('adminUsers.inviteSource', { label: u.inviteLabel })}
                        </Badge>
                      )}
                    </div>

                    <p className="text-[11.5px] leading-[1.6] text-ink">
                      {u.background || t('adminUsers.backgroundEmpty')}
                    </p>

                    {u.duplicateSignals.length > 0 && (
                      <div className="mt-2 rounded-[10px] border border-ink px-3 py-2 text-[10.5px]">
                        <div className="flex items-center gap-1.5 font-semibold text-ink">
                          <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                          <span>{t('adminUsers.duplicateFlagTitle')}</span>
                        </div>
                        <ul className="mt-1 space-y-0.5 text-muted">
                          {u.duplicateSignals.slice(0, 4).map((sig, idx) => (
                            <li key={`${sig.kind}-${sig.matchedUserId}-${idx}`}>
                              · {formatDuplicateSignal(sig)}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <Button
                      variant="solid"
                      disabled={busyApproving}
                      onClick={() => approveUserMutation.mutate(u)}
                    >
                      <Check className="h-3.5 w-3.5" />
                      {t('adminUsers.approveBtn')}
                    </Button>
                    <Button
                      variant="outline"
                      disabled={busyApproving}
                      onClick={() => rejectUserMutation.mutate(u)}
                    >
                      <X className="h-3.5 w-3.5" />
                      {t('adminUsers.rejectBtn')}
                    </Button>
                  </div>
                </div>
              ))}
            </CardBody>
          </Card>

          <Rule />
        </>
      )}

      {/* 2. Registration Invites (Single-Use & Cohort Links) */}
      <Card>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <CardTitle>{t('adminUsers.invitesTitle')}</CardTitle>
            <p className="mt-1 text-[11px] text-muted">{t('adminUsers.invitesHelp')}</p>
          </div>
        </div>

        <CardBody className="mt-4 space-y-5">
          {/* Mode selector pill */}
          <div className="space-y-1.5">
            <p className="text-[9.5px] font-medium uppercase tracking-[0.08em] text-muted">
              {t('adminUsers.inviteModeLabel')}
            </p>
            <div
              role="group"
              aria-label={t('adminUsers.inviteModeLabel')}
              className="inline-flex flex-wrap items-center rounded-pill border border-grid p-0.5"
            >
              <button
                type="button"
                onClick={() => switchInviteMode('single_use')}
                className={[
                  'rounded-pill px-3.5 py-1.5 text-[11.5px] font-semibold transition-colors duration-control focus:outline-none focus-visible:outline focus-visible:outline-[1.5px] focus-visible:outline-offset-2 focus-visible:outline-ink',
                  inviteMode === 'single_use'
                    ? 'bg-ink text-paper'
                    : 'text-muted hover:text-ink',
                ].join(' ')}
              >
                {t('adminUsers.inviteModeSingleUse')}
              </button>
              <button
                type="button"
                onClick={() => switchInviteMode('cohort')}
                className={[
                  'rounded-pill px-3.5 py-1.5 text-[11.5px] font-semibold transition-colors duration-control focus:outline-none focus-visible:outline focus-visible:outline-[1.5px] focus-visible:outline-offset-2 focus-visible:outline-ink',
                  inviteMode === 'cohort'
                    ? 'bg-ink text-paper'
                    : 'text-muted hover:text-ink',
                ].join(' ')}
              >
                {t('adminUsers.inviteModeCohort')}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <Input
              label={t('adminUsers.inviteLabelInput')}
              placeholder={t('adminUsers.inviteLabelPlaceholder')}
              value={inviteLabel}
              onChange={(e) => setInviteLabel(e.target.value)}
            />

            {inviteMode === 'single_use' ? (
              <Input
                label={t('adminUsers.inviteCountLabel')}
                type="number"
                min={1}
                max={50}
                value={inviteCount}
                onChange={(e) => setInviteCount(e.target.value)}
              />
            ) : (
              <Input
                label={t('adminUsers.inviteMaxUsesLabel')}
                type="number"
                min={2}
                max={1000}
                value={inviteMaxUses}
                onChange={(e) => setInviteMaxUses(e.target.value)}
              />
            )}

            <Select
              label={t('adminUsers.inviteExpiryLabel')}
              value={inviteExpiry}
              onChange={(e) => setInviteExpiry(e.target.value as ExpiryOption)}
            >
              <option value="24">{t('adminUsers.expiry24h')}</option>
              <option value="168">{t('adminUsers.expiry7d')}</option>
              <option value="720">{t('adminUsers.expiry30d')}</option>
              <option value="never">{t('adminUsers.expiryNever')}</option>
            </Select>
          </div>

          <Input
            label={t('adminUsers.inviteDomainsLabel')}
            placeholder={t('adminUsers.inviteDomainsPlaceholder')}
            value={inviteDomains}
            onChange={(e) => setInviteDomains(e.target.value)}
          />

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-5">
              <CheckboxGroup className="flex flex-wrap gap-4">
                {INVITE_ROLES.map((role) => (
                  <Checkbox
                    key={role}
                    label={tRole(role)}
                    checked={inviteRoles.includes(role)}
                    onChange={() => toggleInviteRole(role)}
                  />
                ))}
              </CheckboxGroup>

              <Checkbox
                label={t('adminUsers.inviteRequireApprovalLabel')}
                checked={inviteRequireApproval}
                onChange={(e) => setInviteRequireApproval(e.target.checked)}
              />
            </div>

            <Button
              variant="solid"
              disabled={!inviteLabel.trim() || createInviteMutation.isPending}
              onClick={() => createInviteMutation.mutate()}
            >
              <Link2 className="h-3.5 w-3.5" />
              {createInviteMutation.isPending
                ? t('adminUsers.inviteCreating')
                : t('adminUsers.inviteCreateBtn')}
            </Button>
          </div>

          <Rule dashed />

          {invites.length === 0 ? (
            <p className="text-[11.5px] text-muted">{t('adminUsers.inviteEmpty')}</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('adminUsers.inviteColCode')}</TableHead>
                    <TableHead>{t('adminUsers.inviteColMode')}</TableHead>
                    <TableHead>{t('adminUsers.inviteColUsage')}</TableHead>
                    <TableHead>{t('adminUsers.inviteColPolicy')}</TableHead>
                    <TableHead>{t('adminUsers.inviteColStatus')}</TableHead>
                    <TableHead numeric>{t('adminUsers.inviteColActions')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {invites.map((inv) => (
                    <TableRow key={inv.id}>
                      <TableCell>
                        <div className="space-y-0.5">
                          <Code>{inv.code}</Code>
                          <p className="text-[11px] font-medium text-ink">{inv.label}</p>
                          {inv.allowedEmailDomains.length > 0 && (
                            <p className="font-mono text-[9.5px] text-muted">
                              {inv.allowedEmailDomains.join(', ')}
                            </p>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-1">
                          <Badge variant="outline">
                            {inv.mode === 'single_use'
                              ? t('register.inviteModeSingle')
                              : t('register.inviteModeCohort')}
                          </Badge>
                          {inv.roles.map((r) => (
                            <Badge key={r} variant="quiet">
                              {tRole(r)}
                            </Badge>
                          ))}
                        </div>
                      </TableCell>
                      <TableCell>
                        <span className="font-mono text-[11.5px] tabular-nums text-ink">
                          {inv.usedCount} / {inv.maxUses}
                        </span>
                      </TableCell>
                      <TableCell>
                        <div className="space-y-0.5 text-[11px]">
                          <p className="text-ink">
                            {inv.requireApproval
                              ? t('adminUsers.invitePolicyApproval')
                              : t('adminUsers.invitePolicyInstant')}
                          </p>
                          {inv.expiresAt && (
                            <p className="text-[10px] text-muted">
                              {formatDateTime(inv.expiresAt)}
                            </p>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>{renderInviteStatus(inv)}</TableCell>
                      <TableCell numeric>
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {inv.status === 'active' && (
                            <>
                              <Button
                                variant="outline"
                                onClick={() => copyInviteLink(inv.code)}
                              >
                                {copiedCode === inv.code ? (
                                  <Check className="h-3.5 w-3.5" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                                {copiedCode === inv.code
                                  ? t('adminUsers.copiedLinkBtn')
                                  : t('adminUsers.copyLinkBtn')}
                              </Button>
                              <Button
                                variant="quiet"
                                disabled={revokeInviteMutation.isPending}
                                onClick={() => revokeInviteMutation.mutate(inv)}
                              >
                                {t('adminUsers.revokeBtn')}
                              </Button>
                            </>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardBody>
      </Card>

      <Rule />

      {/* 3. Direct Create Account */}
      <Card>
        <CardTitle>{t('adminUsers.createAccountTitle')}</CardTitle>

        <CardBody className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <Input
              label={t('adminUsers.fullNameLabel')}
              placeholder={t('adminUsers.fullNamePlaceholder')}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            <Input
              label={t('adminUsers.emailLabel')}
              type="email"
              placeholder={t('adminUsers.emailPlaceholder')}
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
            />
            <Input
              label={t('adminUsers.passwordLabel')}
              type="password"
              placeholder="••••••••"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
          </div>

          <Textarea
            label={t('adminUsers.backgroundLabel')}
            placeholder={t('adminUsers.backgroundPlaceholder')}
            help={t('adminUsers.backgroundHelp')}
            count={`${newBackground.length}/1000`}
            maxLength={1000}
            rows={2}
            value={newBackground}
            onChange={(e) => setNewBackground(e.target.value)}
          />

          <div className="flex flex-wrap items-center justify-between gap-4">
            <CheckboxGroup className="flex flex-wrap gap-4">
              {ALL_ROLES.map((role) => (
                <Checkbox
                  key={role}
                  label={tRole(role)}
                  checked={newRoles.includes(role)}
                  onChange={() => toggleNewRole(role)}
                />
              ))}
            </CheckboxGroup>

            <Button
              variant="solid"
              disabled={
                !newName.trim() ||
                !newEmail.trim() ||
                newPassword.length < 8 ||
                createUserMutation.isPending
              }
              onClick={() => createUserMutation.mutate()}
            >
              <UserPlus className="h-3.5 w-3.5" />
              {createUserMutation.isPending
                ? t('adminUsers.creating')
                : t('adminUsers.createUserBtn')}
            </Button>
          </div>
        </CardBody>
      </Card>

      <Rule />

      {/* 4. Users & Role Matrix */}
      <Card>
        <CardTitle>{t('adminUsers.matrixTitle')}</CardTitle>

        <CardBody className="mt-4 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('adminUsers.colUser')}</TableHead>
                <TableHead>{t('adminUsers.colBackground')}</TableHead>
                <TableHead>{t('adminUsers.colStatus')}</TableHead>
                <TableHead>{t('adminUsers.colRoles')}</TableHead>
                <TableHead numeric>{t('adminUsers.colAccount')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {allUsers.map((u) => {
                const isEditing = editingUserId === u.id;
                return (
                  <TableRow key={u.id}>
                    <TableCell>
                      <div className="space-y-0.5">
                        <p className="font-medium text-ink">{u.name}</p>
                        <p className="font-mono text-[10px] text-muted">{u.email}</p>
                        {u.inviteLabel && (
                          <p className="text-[9.5px] text-muted">
                            {t('adminUsers.inviteSource', { label: u.inviteLabel })}
                          </p>
                        )}
                        {u.duplicateSignals.length > 0 && (
                          <div className="pt-0.5">
                            <Badge variant="outline">
                              <ShieldAlert className="mr-1 inline h-3 w-3" />
                              {t('adminUsers.duplicateFlagTitle')}
                            </Badge>
                          </div>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      {isEditing ? (
                        <div className="min-w-[240px] max-w-sm space-y-2">
                          <Textarea
                            aria-label={t('adminUsers.editBackgroundAria', { name: u.name })}
                            placeholder={t('adminUsers.backgroundPlaceholder')}
                            maxLength={1000}
                            rows={2}
                            value={editingBackground}
                            onChange={(e) => setEditingBackground(e.target.value)}
                          />
                          <div className="flex items-center gap-2">
                            <Button
                              variant="solid"
                              disabled={updateUserMutation.isPending}
                              onClick={() =>
                                updateUserMutation.mutate({
                                  id: u.id,
                                  background: editingBackground.trim(),
                                })
                              }
                            >
                              {updateUserMutation.isPending
                                ? t('adminUsers.saving')
                                : t('adminUsers.saveBackgroundBtn')}
                            </Button>
                            <Button
                              variant="outline"
                              disabled={updateUserMutation.isPending}
                              onClick={cancelEditingBackground}
                            >
                              {t('adminUsers.cancelBtn')}
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex max-w-xs items-start justify-between gap-3">
                          <p
                            className={`text-[11.5px] leading-snug ${
                              u.background ? 'text-ink' : 'italic text-muted'
                            }`}
                          >
                            {u.background || t('adminUsers.backgroundEmpty')}
                          </p>
                          <Button
                            variant="quiet"
                            aria-label={t('adminUsers.editBackgroundAria', { name: u.name })}
                            disabled={updateUserMutation.isPending}
                            onClick={() => startEditingBackground(u)}
                          >
                            {t('adminUsers.editBackgroundBtn')}
                          </Button>
                        </div>
                      )}
                    </TableCell>
                    <TableCell>{renderUserStatus(u)}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1.5">
                        {ALL_ROLES.map((role) => {
                          const active = u.roles.includes(role);
                          return (
                            <button
                              key={role}
                              type="button"
                              disabled={updateUserMutation.isPending}
                              onClick={() => toggleExistingRole(u, role)}
                              className="cursor-pointer border-0 bg-transparent p-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink"
                            >
                              <Badge variant={active ? 'solid' : 'outline'}>{tRole(role)}</Badge>
                            </button>
                          );
                        })}
                      </div>
                    </TableCell>
                    <TableCell numeric>
                      {u.approvalStatus === 'pending' ? (
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <Button
                            variant="solid"
                            disabled={busyApproving}
                            onClick={() => approveUserMutation.mutate(u)}
                          >
                            {t('adminUsers.approveBtn')}
                          </Button>
                          <Button
                            variant="outline"
                            disabled={busyApproving}
                            onClick={() => rejectUserMutation.mutate(u)}
                          >
                            {t('adminUsers.rejectBtn')}
                          </Button>
                        </div>
                      ) : u.approvalStatus === 'rejected' ? (
                        <Button
                          variant="outline"
                          disabled={busyApproving}
                          onClick={() => approveUserMutation.mutate(u)}
                        >
                          {t('adminUsers.approveBtn')}
                        </Button>
                      ) : (
                        <Button
                          variant="outline"
                          disabled={updateUserMutation.isPending}
                          onClick={() =>
                            updateUserMutation.mutate({
                              id: u.id,
                              roles: u.roles,
                              isActive: !u.isActive,
                            })
                          }
                        >
                          {u.isActive ? t('adminUsers.disableBtn') : t('adminUsers.reactivateBtn')}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardBody>
      </Card>
    </div>
  );
}
