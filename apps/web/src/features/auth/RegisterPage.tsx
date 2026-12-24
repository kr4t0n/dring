import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { LanguageSwitcher } from '../../components/layout/LanguageSwitcher';
import { Alert } from '../../components/nodex/alert/component';
import { Badge } from '../../components/nodex/badge/component';
import { Button } from '../../components/nodex/button/component';
import { Card, CardBody, CardTitle } from '../../components/nodex/card/component';
import { Input } from '../../components/nodex/input/component';
import { Rule } from '../../components/nodex/rule/component';
import { Select } from '../../components/nodex/select/component';
import { Textarea } from '../../components/nodex/textarea/component';
import {
  ApiError,
  apiRequest,
  type AuthDomainsResponse,
  type InviteCheckResponse,
  type RegisterResponse,
} from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { getOrCreateBrowserDeviceId } from '../../lib/device-id';
import { useI18n } from '../../lib/i18n';

const OTHER_DOMAIN_VALUE = '__other__';

export function RegisterPage() {
  const { setSessionUser } = useAuth();
  const { t, tRole } = useI18n();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const initialInvite = (searchParams.get('invite') ?? '').trim().toUpperCase();
  const [inviteCode, setInviteCode] = useState(initialInvite);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [availableDomains, setAvailableDomains] = useState<string[]>([]);
  const [loadingDomains, setLoadingDomains] = useState(true);
  const [selectedDomain, setSelectedDomain] = useState('');
  const [customBackground, setCustomBackground] = useState('');
  const [website, setWebsite] = useState(''); // Honeypot field — stays empty for human users

  const [inviteCheck, setInviteCheck] = useState<InviteCheckResponse | null>(null);
  const [checkingInvite, setCheckingInvite] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [pendingEmail, setPendingEmail] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void apiRequest<AuthDomainsResponse>('/api/auth/domains')
      .then((res) => {
        if (!cancelled) {
          setAvailableDomains(res.domains);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAvailableDomains([]);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingDomains(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const normalized = inviteCode.trim().replace(/\s+/g, '').toUpperCase();
    if (normalized.length < 4) {
      setInviteCheck(null);
      setCheckingInvite(false);
      return;
    }

    let cancelled = false;
    setCheckingInvite(true);
    const timer = window.setTimeout(() => {
      void apiRequest<InviteCheckResponse>(
        `/api/auth/invites/${encodeURIComponent(normalized)}`,
      )
        .then((res) => {
          if (!cancelled) {
            setInviteCheck(res);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setInviteCheck(null);
          }
        })
        .finally(() => {
          if (!cancelled) {
            setCheckingInvite(false);
          }
        });
    }, 260);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [inviteCode]);

  function inviteErrorText(reason?: InviteCheckResponse['reason']): string {
    switch (reason) {
      case 'revoked':
        return t('register.inviteRevoked');
      case 'expired':
        return t('register.inviteExpired');
      case 'exhausted':
        return t('register.inviteExhausted');
      default:
        return t('register.inviteInvalid');
    }
  }

  const hasDomainOptions = loadingDomains || availableDomains.length > 0;
  const showCustomBackground = !hasDomainOptions || selectedDomain === OTHER_DOMAIN_VALUE;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);

    if (password !== confirmPassword) {
      setError(t('register.passwordMismatch'));
      return;
    }

    const effectiveBackground = showCustomBackground
      ? customBackground.trim()
      : selectedDomain.trim();
    if (!showCustomBackground && !effectiveBackground) {
      setError(t('register.backgroundSelectRequired'));
      return;
    }
    if (effectiveBackground.length < 2) {
      setError(t('register.backgroundTooShort'));
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiRequest<RegisterResponse>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          inviteCode: inviteCode.trim(),
          name: name.trim(),
          email: email.trim(),
          password,
          background: effectiveBackground,
          deviceId: getOrCreateBrowserDeviceId(),
          website,
        }),
      });

      if (res.status === 'pending') {
        setPendingEmail(res.user.email);
        return;
      }

      setSessionUser(res.user);
      if (res.user.roles.includes('annotator')) navigate('/annotate');
      else if (res.user.roles.includes('reviewer')) navigate('/review');
      else if (res.user.roles.includes('admin')) navigate('/admin');
      else navigate('/benchmark');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('register.failed'));
    } finally {
      setSubmitting(false);
    }
  }

  const inviteBlocked = inviteCheck !== null && !inviteCheck.valid;

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-paper px-6 py-12 text-ink">
      <div className="absolute right-6 top-6">
        <LanguageSwitcher />
      </div>

      <div className="w-full max-w-[500px]">
        <div className="mb-8">
          <p className="text-[9.5px] font-medium uppercase tracking-[0.08em] text-muted">
            {t('auth.kicker')}
          </p>
          <h1 className="mt-2 text-[22px] font-extrabold tracking-[-0.02em] text-ink">
            {t('register.heading')}
          </h1>
        </div>

        {pendingEmail ? (
          <Card>
            <CardTitle>{t('register.pendingTitle')}</CardTitle>
            <CardBody className="mt-4 space-y-5">
              <div>
                <Badge variant="solid">{t('register.pendingSubtitle')}</Badge>
                <p className="mt-3 text-[12px] leading-[1.7] text-ink">
                  {t('register.pendingBody', { email: pendingEmail })}
                </p>
              </div>
              <Rule />
              <div className="flex justify-end">
                <Button variant="solid" onClick={() => navigate('/login')}>
                  {t('register.backToSignIn')}
                </Button>
              </div>
            </CardBody>
          </Card>
        ) : (
          <Card>
            <CardTitle>{t('register.cardTitle')}</CardTitle>
            <CardBody className="mt-4">
              {error && (
                <Alert severity="critical" role="alert" className="mb-4">
                  {error}
                </Alert>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <Input
                    label={t('register.inviteCodeLabel')}
                    type="text"
                    required
                    autoComplete="off"
                    placeholder={t('register.inviteCodePlaceholder')}
                    className="font-mono uppercase tracking-[0.04em]"
                    value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value)}
                  />

                  {checkingInvite && (
                    <p className="mt-1.5 text-[10.5px] text-muted">{t('register.checkingInvite')}</p>
                  )}

                  {!checkingInvite && inviteCheck?.valid && inviteCheck.invite && (
                    <div className="mt-2.5 rounded-[12px] border border-grid px-3.5 py-2.5 text-[11px]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-ink">
                          {t('register.inviteValidBatch', { label: inviteCheck.invite.label })}
                        </span>
                        <Badge variant="outline">
                          {inviteCheck.invite.mode === 'single_use'
                            ? t('register.inviteModeSingle')
                            : t('register.inviteModeCohort')}
                        </Badge>
                        {inviteCheck.invite.roles.map((r) => (
                          <Badge key={r} variant="quiet">
                            {tRole(r)}
                          </Badge>
                        ))}
                      </div>
                      <p className="mt-1 text-[10.5px] text-muted">
                        {inviteCheck.invite.requireApproval
                          ? t('register.inviteApprovalRequired')
                          : t('register.inviteInstantAccess')}
                      </p>
                      {inviteCheck.invite.allowedEmailDomains.length > 0 && (
                        <p className="mt-0.5 font-mono text-[10px] text-muted">
                          {t('register.inviteAllowedDomains', {
                            domains: inviteCheck.invite.allowedEmailDomains.join(', '),
                          })}
                        </p>
                      )}
                    </div>
                  )}

                  {!checkingInvite && inviteBlocked && (
                    <Alert severity="important" className="mt-2.5">
                      {inviteErrorText(inviteCheck.reason)}
                    </Alert>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Input
                    label={t('register.fullNameLabel')}
                    type="text"
                    required
                    autoComplete="name"
                    placeholder={t('register.fullNamePlaceholder')}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                  <Input
                    label={t('register.emailLabel')}
                    type="email"
                    required
                    autoComplete="email"
                    placeholder={t('register.emailPlaceholder')}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Input
                    label={t('register.passwordLabel')}
                    type="password"
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <Input
                    label={t('register.confirmPasswordLabel')}
                    type="password"
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                  />
                </div>

                {hasDomainOptions ? (
                  <div className="space-y-3">
                    <Select
                      label={t('register.backgroundLabel')}
                      required
                      value={selectedDomain}
                      onChange={(e) => setSelectedDomain(e.target.value)}
                    >
                      <option value="" disabled>
                        {t('register.backgroundSelectPlaceholder')}
                      </option>
                      {availableDomains.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                      <option value={OTHER_DOMAIN_VALUE}>
                        {t('register.backgroundOtherOption')}
                      </option>
                    </Select>

                    {selectedDomain === OTHER_DOMAIN_VALUE ? (
                      <Textarea
                        label={t('register.backgroundCustomLabel')}
                        required
                        autoFocus
                        minLength={2}
                        maxLength={1000}
                        rows={3}
                        placeholder={t('register.backgroundPlaceholder')}
                        help={t('register.backgroundHelp')}
                        count={`${customBackground.length}/1000`}
                        value={customBackground}
                        onChange={(e) => setCustomBackground(e.target.value)}
                      />
                    ) : (
                      <p className="text-[10.5px] leading-[1.5] text-muted">
                        {t('register.backgroundHelp')}
                      </p>
                    )}
                  </div>
                ) : (
                  <Textarea
                    label={t('register.backgroundLabel')}
                    required
                    minLength={2}
                    maxLength={1000}
                    rows={3}
                    placeholder={t('register.backgroundPlaceholder')}
                    help={t('register.backgroundHelp')}
                    count={`${customBackground.length}/1000`}
                    value={customBackground}
                    onChange={(e) => setCustomBackground(e.target.value)}
                  />
                )}

                {/* Hidden honeypot field for bot deterrence */}
                <div className="sr-only" aria-hidden="true">
                  <label htmlFor="dring-website-field">Website</label>
                  <input
                    id="dring-website-field"
                    name="website"
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    value={website}
                    onChange={(e) => setWebsite(e.target.value)}
                  />
                </div>

                <div className="pt-2">
                  <Button
                    type="submit"
                    disabled={submitting || inviteBlocked}
                    className="w-full justify-center"
                  >
                    {submitting ? t('register.submitting') : t('register.submitBtn')}
                  </Button>
                </div>
              </form>

              <Rule className="my-5" dashed />
              <p className="text-center text-[11px] text-muted">
                {t('register.alreadyHaveAccount')}{' '}
                <Link
                  to="/login"
                  className="font-semibold text-ink underline underline-offset-4 hover:text-muted"
                >
                  {t('register.signInLink')}
                </Link>
              </p>
            </CardBody>
          </Card>
        )}
      </div>
    </div>
  );
}
