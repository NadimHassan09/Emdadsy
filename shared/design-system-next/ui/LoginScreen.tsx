/**
 * LoginScreen — Emdad v5 split sign-in (forest brand panel + form).
 * Logistics-tinted backdrop, remembered-account picker, remember-me toggle,
 * and language switcher slot. Never collects or displays a stored password.
 */

import { type FormEvent, type ReactNode, useState } from 'react';
import { cn } from './cn';
import { Icon } from '../../ds5/components';
import type { IconName } from '../../ds5/icons';

export type LoginRememberedAccount = {
  email: string;
  displayName: string;
  avatarUrl?: string | null;
};

export type LoginScreenProps = {
  title: string;
  subtitle: string;
  logoSrc?: string;
  logoAlt?: string;
  /** @deprecated Kept for call-site compatibility; brand mark is the logo. */
  brandName?: string;
  /** @deprecated Split-hero layout removed. */
  heroTitle?: string;
  /** @deprecated Split-hero layout removed. */
  heroDescription?: string;
  submitLabel?: string;
  submittingLabel?: string;
  emailLabel?: string;
  passwordLabel?: string;
  emailPlaceholder?: string;
  rememberLabel?: string;
  accountSectionLabel?: string;
  orLabel?: string;
  loading?: boolean;
  error?: string | null;
  email: string;
  password: string;
  onEmailChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onSubmit: (e: FormEvent) => void;
  bootSlot?: ReactNode;
  showRemember?: boolean;
  remember?: boolean;
  onRememberChange?: (value: boolean) => void;
  /** Fixed top-end control (language switcher). */
  cornerSlot?: ReactNode;
  /** Saved account chip (no password — profile hint only). */
  rememberedAccount?: LoginRememberedAccount | null;
  onSelectRememberedAccount?: () => void;
  /** Remove the remembered account from this device. */
  onClearRememberedAccount?: () => void;
  /** @deprecated Use onClearRememberedAccount. */
  onUseDifferentAccount?: () => void;
  clearRememberedAccountLabel?: string;
  /** Primary continue CTA under the remembered account (one-click resume). */
  continueLabel?: string;
  /** Hide email/password when Continue can restore a remember-me session. */
  hideCredentialForm?: boolean;
  /** Reveal the password form (e.g. after Continue fails or user opts in). */
  onShowCredentialForm?: () => void;
  showCredentialFormLabel?: string;
  /** Optional background image URL (defaults to `/login-bg.jpg`). */
  backgroundSrc?: string;
  /** Optional OAuth / alternate auth controls (e.g. Google Sign-In). */
  oauthSlot?: ReactNode;
};

function LoginField({
  id,
  type,
  icon,
  placeholder,
  value,
  onChange,
  autoComplete,
  endAdornment,
  readOnly,
}: {
  id: string;
  type: string;
  icon: IconName;
  placeholder: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete?: string;
  endAdornment?: ReactNode;
  readOnly?: boolean;
}) {
  return (
    <span className="ed-input-icon ed-login-field">
      <Icon name={icon} />
      <input
        id={id}
        type={type}
        autoComplete={autoComplete}
        required
        readOnly={readOnly}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cn('ed-input', endAdornment ? 'ed-login-input-end' : null)}
      />
      {endAdornment ? <span className="ed-login-end">{endAdornment}</span> : null}
    </span>
  );
}

function DividerLabel({ children }: { children: ReactNode }) {
  return (
    <div className="ed-login-divider" aria-hidden="true">
      <span>{children}</span>
    </div>
  );
}

function Avatar({ account }: { account: LoginRememberedAccount }) {
  const initials = account.displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('') || account.email.slice(0, 2).toUpperCase();

  if (account.avatarUrl) {
    return <img src={account.avatarUrl} alt="" className="ed-avatar ed-avatar-lg" />;
  }
  return <span className="ed-avatar ed-avatar-lg">{initials}</span>;
}

/**
 * Sign-in screen (Emdad v5, split layout): a forest brand panel on the start side and the form on a
 * calm page on the other; one emerald primary. Phones show the form only.
 */
export function LoginScreen({
  title,
  subtitle,
  logoSrc = '/emdad-logo.png',
  logoAlt = 'EMDAD',
  brandName = 'EMDAD',
  heroTitle,
  heroDescription,
  submitLabel = 'Sign in',
  submittingLabel = 'Signing in…',
  emailLabel = 'Email',
  passwordLabel = 'Password',
  emailPlaceholder = 'you@company.com',
  rememberLabel = 'Remember me for 30 days',
  accountSectionLabel = 'Sign in to your account',
  orLabel = 'OR',
  loading = false,
  error,
  email,
  password,
  onEmailChange,
  onPasswordChange,
  onSubmit,
  bootSlot,
  showRemember = true,
  remember: remoteRemember,
  onRememberChange,
  cornerSlot,
  rememberedAccount = null,
  onSelectRememberedAccount,
  onClearRememberedAccount,
  onUseDifferentAccount,
  clearRememberedAccountLabel = 'Remove remembered account',
  continueLabel = 'Continue',
  hideCredentialForm = false,
  onShowCredentialForm,
  showCredentialFormLabel = 'Not you ?',
  backgroundSrc = '/login-bg.jpg',
  oauthSlot,
}: LoginScreenProps) {
  const [showPassword, setShowPassword] = useState(false);
  const [internalRemember, setInternalRemember] = useState(false);
  const remember = remoteRemember ?? internalRemember;
  const setRemember = (next: boolean) => {
    if (onRememberChange) onRememberChange(next);
    else setInternalRemember(next);
  };

  const clearRemembered = onClearRememberedAccount ?? onUseDifferentAccount;
  const hasRemembered = Boolean(rememberedAccount?.email);
  const isArabic = typeof document !== 'undefined' && document.documentElement.dir === 'rtl';
  const heroHeading = heroTitle ?? (isArabic ? 'تخزين وشحن وتحصيل — في مكان واحد' : 'Storage, delivery and cash on delivery — in one place');
  const heroText =
    heroDescription ??
    (isArabic
      ? 'تابع مخزونك وطلباتك ومبالغ الدفع عند الاستلام لحظة بلحظة.'
      : 'Follow your stock, orders and COD money as they move, from one calm workspace.');

  if (bootSlot) {
    return <div className="ed-scope ed-login-boot">{bootSlot}</div>;
  }

  const errorBox = error ? (
    <div className="ed-alert" data-tone="danger" role="alert">
      <div className="ed-alert-body">{error}</div>
    </div>
  ) : null;

  return (
    <div className="ed-scope ed-login">
      <aside
        className="ed-login-hero"
        style={{ backgroundImage: `linear-gradient(160deg, rgba(6,78,59,0.94), rgba(4,120,87,0.88) 55%, rgba(6,95,70,0.95)), url(${backgroundSrc})` }}
        aria-hidden="true"
      >
        <div className="ed-login-brand">
          <img src={logoSrc} alt="" className="ed-logo-img" />
          <span className="ed-logo-word">{brandName}</span>
        </div>
        <div className="ed-login-hero-copy">
          <h2>{heroHeading}</h2>
          <p>{heroText}</p>
        </div>
        <p className="ed-login-hero-foot">© {new Date().getFullYear()} {brandName}</p>
      </aside>

      <main className="ed-login-main">
        {cornerSlot ? <div className="ed-login-corner">{cornerSlot}</div> : null}

        <div className="ed-login-card">
          <div className="ed-login-head">
            <img src={logoSrc} alt={logoAlt} className="ed-login-logo" />
            <h1>{title}</h1>
            <p>{subtitle}</p>
          </div>

          {hasRemembered && rememberedAccount ? (
            <div className="ed-stack-sm">
              <DividerLabel>{accountSectionLabel}</DividerLabel>
              <div className="ed-login-account">
                <button type="button" onClick={onSelectRememberedAccount} className="ed-login-account-pick">
                  <Avatar account={rememberedAccount} />
                  <span className="ed-login-account-text">
                    <b>{rememberedAccount.displayName}</b>
                    <span>{rememberedAccount.email}</span>
                  </span>
                </button>
                {clearRemembered ? (
                  <button
                    type="button"
                    onClick={clearRemembered}
                    aria-label={clearRememberedAccountLabel}
                    title={clearRememberedAccountLabel}
                    className="ed-iconbtn"
                  >
                    <Icon name="x" />
                  </button>
                ) : null}
              </div>
              {onSelectRememberedAccount ? (
                <button
                  type="button"
                  onClick={onSelectRememberedAccount}
                  disabled={loading}
                  className="ed-btn ed-btn-primary ed-btn-lg w-full"
                >
                  {loading ? submittingLabel : continueLabel}
                  {!loading ? <Icon name="arrow-right" /> : null}
                </button>
              ) : null}
              {hideCredentialForm ? (
                onShowCredentialForm ? (
                  <button type="button" onClick={onShowCredentialForm} className="ed-btn ed-btn-ghost w-full">
                    {showCredentialFormLabel}
                  </button>
                ) : null
              ) : (
                <DividerLabel>{orLabel}</DividerLabel>
              )}
            </div>
          ) : null}

          {!hideCredentialForm ? (
            <form className="ed-login-form" onSubmit={onSubmit}>
              <div className="ed-field">
                <label htmlFor="login-email" className="ed-label">
                  {emailLabel}
                </label>
                <LoginField
                  id="login-email"
                  type="email"
                  icon="mail"
                  placeholder={emailPlaceholder}
                  value={email}
                  onChange={onEmailChange}
                  autoComplete="username"
                  readOnly={hasRemembered && email === rememberedAccount?.email}
                />
              </div>

              <div className="ed-field">
                <label htmlFor="login-password" className="ed-label">
                  {passwordLabel}
                </label>
                <LoginField
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  icon="lock"
                  placeholder="••••••••"
                  value={password}
                  onChange={onPasswordChange}
                  autoComplete="current-password"
                  endAdornment={
                    <button
                      type="button"
                      className="ed-iconbtn ed-iconbtn-sm"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      <Icon name={showPassword ? 'eye-off' : 'eye'} />
                    </button>
                  }
                />
              </div>

              {showRemember ? (
                <label className="ed-switch-row">
                  <input
                    type="checkbox"
                    className="ed-switch"
                    role="switch"
                    checked={remember}
                    onChange={(e) => setRemember(e.target.checked)}
                  />
                  {rememberLabel}
                </label>
              ) : null}

              {errorBox}

              <button type="submit" disabled={loading} className="ed-btn ed-btn-primary ed-btn-lg w-full">
                {loading ? submittingLabel : submitLabel}
              </button>
              {oauthSlot ? <div className="ed-login-oauth">{oauthSlot}</div> : null}
            </form>
          ) : (
            errorBox
          )}
        </div>
      </main>
    </div>
  );
}
