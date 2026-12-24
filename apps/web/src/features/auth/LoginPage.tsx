import type { UserRole } from '@dring/shared';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { LanguageSwitcher } from '../../components/layout/LanguageSwitcher';
import { Alert } from '../../components/nodex/alert/component';
import { Badge } from '../../components/nodex/badge/component';
import { Button } from '../../components/nodex/button/component';
import { Card, CardBody, CardTitle } from '../../components/nodex/card/component';
import { Input } from '../../components/nodex/input/component';
import { Rule } from '../../components/nodex/rule/component';
import { ApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { useI18n } from '../../lib/i18n';

const DEV_ACCOUNTS: ReadonlyArray<{ email: string; role: UserRole }> = [
  { email: 'annotator1@dring.local', role: 'annotator' },
  { email: 'annotator2@dring.local', role: 'annotator' },
  { email: 'reviewer1@dring.local', role: 'reviewer' },
  { email: 'viewer1@dring.local', role: 'viewer' },
  { email: 'admin@dring.local', role: 'admin' },
];

export function LoginPage() {
  const { login } = useAuth();
  const { t, tRole } = useI18n();
  const navigate = useNavigate();
  const [email, setEmail] = useState(import.meta.env.DEV ? 'annotator1@dring.local' : '');
  const [password, setPassword] = useState(import.meta.env.DEV ? 'dring-dev-pass' : '');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const user = await login(email, password);
      if (user.roles.includes('annotator')) navigate('/annotate');
      else if (user.roles.includes('reviewer')) navigate('/review');
      else if (user.roles.includes('admin')) navigate('/admin');
      else navigate('/benchmark');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('auth.unableToSignIn'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-paper px-6 py-12 text-ink">
      <div className="absolute right-6 top-6">
        <LanguageSwitcher />
      </div>

      <div className="w-full max-w-[440px]">
        <div className="mb-8">
          <p className="text-[9.5px] font-medium uppercase tracking-[0.08em] text-muted">
            {t('auth.kicker')}
          </p>
          <h1 className="mt-2 text-[22px] font-extrabold tracking-[-0.02em] text-ink">
            {t('auth.heading')}
          </h1>
        </div>

        <Card>
          <CardTitle>{t('auth.credentials')}</CardTitle>
          <CardBody className="mt-4">
            {error && (
              <Alert severity="critical" role="alert" className="mb-4">
                {error}
              </Alert>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <Input
                label={t('auth.email')}
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              <Input
                label={t('auth.password')}
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <div className="pt-2">
                <Button type="submit" disabled={submitting} className="w-full justify-center">
                  {submitting ? t('auth.signingIn') : t('auth.enterArena')}
                </Button>
              </div>
            </form>

            <Rule className="my-5" dashed />
            <p className="text-center text-[11px] text-muted">
              {t('auth.haveInvitePrompt')}{' '}
              <Link
                to="/register"
                className="font-semibold text-ink underline underline-offset-4 hover:text-muted"
              >
                {t('auth.registerLink')}
              </Link>
            </p>

            {import.meta.env.DEV && (
              <>
                <Rule className="my-5" dashed />
                <div>
                  <p className="mb-2.5 text-[9.5px] font-medium uppercase tracking-[0.08em] text-muted">
                    {t('auth.seededAccounts')}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {DEV_ACCOUNTS.map((acct) => (
                      <button
                        key={acct.email}
                        type="button"
                        onClick={() => {
                          setEmail(acct.email);
                          setPassword('dring-dev-pass');
                        }}
                        className="rounded-pill border border-grid px-2.5 py-1 text-[10.5px] text-ink transition-colors duration-control hover:border-ink"
                      >
                        {acct.email.split('@')[0]}{' '}
                        <Badge variant="quiet" className="ml-1">
                          {tRole(acct.role)}
                        </Badge>
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
