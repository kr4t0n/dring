import type { UserRole } from '@dring/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UserPlus } from 'lucide-react';
import { useState } from 'react';
import { Alert } from '../../components/nodex/alert/component';
import { Badge } from '../../components/nodex/badge/component';
import { Button } from '../../components/nodex/button/component';
import { Card, CardBody, CardSubtitle, CardTitle } from '../../components/nodex/card/component';
import { Checkbox, CheckboxGroup } from '../../components/nodex/checkbox/component';
import { Input } from '../../components/nodex/input/component';
import { Rule } from '../../components/nodex/rule/component';
import { Status } from '../../components/nodex/status/component';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../components/nodex/table/component';
import { apiRequest, type AdminUserDto } from '../../lib/api';

const ALL_ROLES: UserRole[] = ['annotator', 'reviewer', 'viewer', 'admin'];

export function AdminUsersTab() {
  const queryClient = useQueryClient();

  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRoles, setNewRoles] = useState<UserRole[]>(['annotator']);
  const [feedback, setFeedback] = useState<{ kind: 'note' | 'important'; text: string } | null>(
    null,
  );

  const usersQuery = useQuery({
    queryKey: ['admin-users'],
    queryFn: () => apiRequest<{ users: AdminUserDto[] }>('/api/admin/users'),
  });

  const createUserMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ user: AdminUserDto }>('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          name: newName.trim(),
          email: newEmail.trim(),
          password: newPassword,
          roles: newRoles,
        }),
      }),
    onSuccess: (res) => {
      setFeedback({ kind: 'note', text: `Created user ${res.user.email}.` });
      setNewName('');
      setNewEmail('');
      setNewPassword('');
      setNewRoles(['annotator']);
      void queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (err) => {
      setFeedback({
        kind: 'important',
        text: err instanceof Error ? err.message : 'Failed to create user.',
      });
    },
  });

  const updateRolesMutation = useMutation({
    mutationFn: ({
      id,
      roles,
      isActive,
    }: {
      id: string;
      roles: UserRole[];
      isActive?: boolean;
    }) =>
      apiRequest(`/api/admin/users/${id}/roles`, {
        method: 'PATCH',
        body: JSON.stringify({ roles, isActive }),
      }),
    onSuccess: () => {
      setFeedback({ kind: 'note', text: 'Updated user roles and account status.' });
      void queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (err) => {
      setFeedback({
        kind: 'important',
        text: err instanceof Error ? err.message : 'Failed to update user roles.',
      });
    },
  });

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
    updateRolesMutation.mutate({ id: user.id, roles: next });
  }

  return (
    <div className="space-y-8">
      {feedback && (
        <Alert
          severity={feedback.kind}
          title={feedback.kind === 'important' ? 'User update failed' : 'User directory updated'}
        >
          {feedback.text}
        </Alert>
      )}

      <Card>
        <CardTitle>Create Account</CardTitle>
        <CardSubtitle>
          Users can hold multiple roles simultaneously (e.g., annotator + viewer). Conflict-of-interest checks prevent self-review.
        </CardSubtitle>

        <CardBody className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <Input
              label="Full Name"
              placeholder="e.g. Jordan Kim"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            <Input
              label="Email"
              type="email"
              placeholder="jordan@dring.local"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
            />
            <Input
              label="Initial Password (min 8 chars)"
              type="password"
              placeholder="••••••••"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <CheckboxGroup className="flex flex-wrap gap-4">
              {ALL_ROLES.map((role) => (
                <Checkbox
                  key={role}
                  label={role}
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
              {createUserMutation.isPending ? 'Creating...' : 'Create User'}
            </Button>
          </div>
        </CardBody>
      </Card>

      <Rule />

      <Card>
        <CardTitle>Users &amp; Role Matrix</CardTitle>
        <CardSubtitle>
          Click any role badge to toggle membership (at least one role required).
        </CardSubtitle>

        <CardBody className="mt-4 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>User</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Roles (Click to Toggle)</TableHead>
                <TableHead numeric>Account</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(usersQuery.data?.users ?? []).map((u) => (
                <TableRow key={u.id}>
                  <TableCell>
                    <div>
                      <p className="font-medium text-ink">{u.name}</p>
                      <p className="font-mono text-[10px] text-muted">{u.email}</p>
                    </div>
                  </TableCell>
                  <TableCell>
                    <Status state={u.isActive ? 'done' : 'idle'}>
                      {u.isActive ? 'active' : 'disabled'}
                    </Status>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1.5">
                      {ALL_ROLES.map((role) => {
                        const active = u.roles.includes(role);
                        return (
                          <button
                            key={role}
                            type="button"
                            disabled={updateRolesMutation.isPending}
                            onClick={() => toggleExistingRole(u, role)}
                            className="cursor-pointer border-0 bg-transparent p-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink"
                          >
                            <Badge variant={active ? 'solid' : 'outline'}>{role}</Badge>
                          </button>
                        );
                      })}
                    </div>
                  </TableCell>
                  <TableCell numeric>
                    <Button
                      variant="outline"
                      disabled={updateRolesMutation.isPending}
                      onClick={() =>
                        updateRolesMutation.mutate({
                          id: u.id,
                          roles: u.roles,
                          isActive: !u.isActive,
                        })
                      }
                    >
                      {u.isActive ? 'Disable' : 'Reactivate'}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardBody>
      </Card>
    </div>
  );
}
