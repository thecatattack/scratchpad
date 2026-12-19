import React, { useState } from 'react';
import {
  ArrowRight,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  ShieldCheck,
  User as UserIcon,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { initialOAuthUrlError, type OAuthProviderId } from '../supabase';
import { ScratchpadLogo } from './ui/ScratchpadLogo';

interface TeamGateProps {
  onUnlocked: () => void;
}

type AuthTabMode = 'signin' | 'signup' | 'reset';

const DiscordIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg
    viewBox="0 0 24 24"
    fill="currentColor"
    aria-hidden="true"
    className={className}
  >
    <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994.021-.041.001-.09-.041-.106a13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.061 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
  </svg>
);

const GitHubIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg
    viewBox="0 0 24 24"
    fill="currentColor"
    aria-hidden="true"
    className={className}
  >
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0 0 22 12.017C22 6.484 17.522 2 12 2z"
    />
  </svg>
);

export const TeamGate: React.FC<TeamGateProps> = ({ onUnlocked }) => {
  const {
    user,
    authReady,
    passwordRecoveryMode,
    emailCallbackNotice,
    signInWithProvider,
    signInWithEmail,
    signUpWithEmail,
    resendEmailConfirmation,
    sendPasswordReset,
    updatePassword,
    signOutUser,
    unlockTeam,
    teamUnlocked,
    passkeysLoading,
    passkeysNeedBootstrap,
    passkeyScopeStatus,
    bootstrapModePasskeys,
  } = useApp();

  const [authTab, setAuthTab] = useState<AuthTabMode>('signin');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState(() => initialOAuthUrlError || '');
  const [authNotice, setAuthNotice] = useState('');
  const [needsConfirmationEmail, setNeedsConfirmationEmail] = useState('');

  const [passkey, setPasskey] = useState('');
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [passkeyError, setPasskeyError] = useState('');

  const [setupTeamPasskey, setSetupTeamPasskey] = useState('');
  const [setupSpendingPasskey, setSetupSpendingPasskey] = useState('');
  const [setupAdminPasskey, setSetupAdminPasskey] = useState('');
  const [setupBusy, setSetupBusy] = useState(false);
  const [setupError, setSetupError] = useState('');

  const handleBootstrapSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (setupBusy) return;
    setSetupError('');
    if (
      setupTeamPasskey.trim().length < 6 ||
      setupSpendingPasskey.trim().length < 6 ||
      setupAdminPasskey.trim().length < 6
    ) {
      setSetupError('All three passkeys must be at least 6 characters.');
      return;
    }
    setSetupBusy(true);
    try {
      await bootstrapModePasskeys({
        teamPasskey: setupTeamPasskey,
        spendingPasskey: setupSpendingPasskey,
        adminPasskey: setupAdminPasskey,
      });
      setSetupTeamPasskey('');
      setSetupSpendingPasskey('');
      setSetupAdminPasskey('');
      if (user && user.emailVerified && !passwordRecoveryMode) {
        onUnlocked();
      }
    } catch (err) {
      setSetupError(
        err instanceof Error ? err.message : 'Failed to initialize passkeys.'
      );
    } finally {
      setSetupBusy(false);
    }
  };

  const handlePasskeySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passkeyBusy) return;
    setPasskeyError('');
    setPasskeyBusy(true);
    try {
      const ok = await unlockTeam(passkey);
      if (!ok) {
        setPasskeyError('Incorrect team passkey. Please verify with your team lead.');
        return;
      }
      setPasskey('');
      if (user && user.emailVerified && !passwordRecoveryMode) {
        onUnlocked();
      }
    } finally {
      setPasskeyBusy(false);
    }
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!teamUnlocked) return;
    setAuthError('');
    setAuthNotice('');
    setNeedsConfirmationEmail('');

    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setAuthError('Please enter your email address.');
      return;
    }

    if (authTab === 'reset') {
      setAuthBusy(true);
      try {
        await sendPasswordReset(cleanEmail);
        setAuthNotice(
          'If an account exists for that email, a password reset link has been sent.'
        );
      } catch (err) {
        setAuthError(
          err instanceof Error ? err.message : 'Failed to send reset email.'
        );
      } finally {
        setAuthBusy(false);
      }
      return;
    }

    if (password.length < 6) {
      setAuthError('Password must be at least 6 characters.');
      return;
    }

    setAuthBusy(true);
    try {
      if (authTab === 'signin') {
        await signInWithEmail(cleanEmail, password);
        onUnlocked();
      } else {
        if (!displayName.trim()) {
          setAuthError('Please enter your name so teammates recognize your edits.');
          setAuthBusy(false);
          return;
        }
        const res = await signUpWithEmail(cleanEmail, password, displayName);
        if (res.needsEmailConfirmation) {
          setNeedsConfirmationEmail(cleanEmail);
          setAuthNotice(
            `Account created! Check ${cleanEmail} and click the confirmation link, then sign in.`
          );
          setAuthTab('signin');
          setPassword('');
        } else {
          onUnlocked();
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Authentication failed.';
      if (msg.toLowerCase().includes('email not confirmed')) {
        setNeedsConfirmationEmail(cleanEmail);
        setAuthError(
          'Your email is not confirmed yet. Check your inbox or click Resend Confirmation below.'
        );
      } else {
        setAuthError(msg);
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleResendConfirmation = async (explicitEmail?: string) => {
    const targetEmail = (explicitEmail || needsConfirmationEmail || email).trim();
    if (!targetEmail || !teamUnlocked) return;
    setAuthBusy(true);
    setAuthError('');
    try {
      await resendEmailConfirmation(targetEmail);
      setAuthNotice(`Confirmation email resent to ${targetEmail}.`);
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Failed to resend confirmation email.'
      );
    } finally {
      setAuthBusy(false);
    }
  };

  const handlePasswordUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!teamUnlocked) return;
    setAuthError('');
    if (newPassword.length < 6) {
      setAuthError('New password must be at least 6 characters.');
      return;
    }
    setAuthBusy(true);
    try {
      await updatePassword(newPassword);
      setNewPassword('');
      onUnlocked();
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Failed to update password.'
      );
    } finally {
      setAuthBusy(false);
    }
  };

  const handleOAuthSignIn = async (provider: OAuthProviderId) => {
    if (!teamUnlocked) return;
    setAuthError('');
    setAuthNotice('');
    setNeedsConfirmationEmail('');
    setAuthBusy(true);
    try {
      await signInWithProvider(provider);
      onUnlocked();
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Sign-in failed. Please try again.'
      );
    } finally {
      setAuthBusy(false);
    }
  };

  return (
    <div className="min-h-[calc(100vh-3.5rem)] flex items-center justify-center p-4 sm:p-8">
      <div className="w-full max-w-md rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] p-6 sm:p-8 shadow-xl space-y-6">
        <div className="flex items-center gap-3.5">
          <ScratchpadLogo className="w-12 h-12 shrink-0" />
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-zinc-900 dark:text-white leading-none">
              Scratchpad
            </h1>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
              FRC #451 Cat Attack • Parts, BOM &amp; Shop Portal
            </p>
          </div>
        </div>

        {/* Step 1: Team Passkey (must be completed before login or account creation) */}
        <div className="space-y-3 pt-2 border-t border-zinc-200 dark:border-zinc-800">
          <div className="flex items-center justify-between text-xs font-semibold text-zinc-700 dark:text-zinc-300">
            <label htmlFor="team-passkey-input">1. Team Passkey</label>
            {teamUnlocked ? (
              <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                <ShieldCheck className="w-3.5 h-3.5" />
                Verified
              </span>
            ) : null}
          </div>

          {teamUnlocked ? (
            <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/5 text-xs text-emerald-700 dark:text-emerald-300">
              <ShieldCheck className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>Team access verified. Sign in or create your account below.</span>
            </div>
          ) : passkeysLoading ? (
            <div className="h-14 rounded-lg bg-zinc-100 dark:bg-zinc-800/60 animate-pulse" />
          ) : passkeysNeedBootstrap ? (
            <form onSubmit={handleBootstrapSubmit} className="space-y-2.5">
              <p className="text-xs text-zinc-600 dark:text-zinc-300">
                First-time server setup: choose your workspace passkeys below
                (minimum 6 characters each). They are verified strictly on the
                server and cannot be viewed later in the UI. For permanent
                deploys, configure{' '}
                <code className="font-mono-tabular text-[11px]">
                  TEAM_PASSKEY
                </code>
                ,{' '}
                <code className="font-mono-tabular text-[11px]">
                  SPENDING_PASSKEY
                </code>
                , and{' '}
                <code className="font-mono-tabular text-[11px]">
                  ADMIN_PASSKEY
                </code>{' '}
                in Secrets.
              </p>
              <input
                type="password"
                required
                minLength={6}
                autoFocus
                autoComplete="new-password"
                value={setupTeamPasskey}
                onChange={(e) => {
                  setSetupTeamPasskey(e.target.value);
                  setSetupError('');
                }}
                placeholder="Set Team Gate passkey (min 6 chars)"
                className="w-full px-3.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#09090B] text-sm text-zinc-900 dark:text-white placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-red-600 focus:border-transparent"
              />
              <input
                type="password"
                required
                minLength={6}
                autoComplete="new-password"
                value={setupSpendingPasskey}
                onChange={(e) => {
                  setSetupSpendingPasskey(e.target.value);
                  setSetupError('');
                }}
                placeholder="Set Spending Manager passkey (min 6 chars)"
                className="w-full px-3.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#09090B] text-sm text-zinc-900 dark:text-white placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-red-600 focus:border-transparent"
              />
              <input
                type="password"
                required
                minLength={6}
                autoComplete="new-password"
                value={setupAdminPasskey}
                onChange={(e) => {
                  setSetupAdminPasskey(e.target.value);
                  setSetupError('');
                }}
                placeholder="Set Admin Console passkey (min 6 chars)"
                className="w-full px-3.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#09090B] text-sm text-zinc-900 dark:text-white placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-red-600 focus:border-transparent"
              />
              {setupError ? (
                <p className="text-xs font-medium text-red-600 dark:text-red-400">
                  {setupError}
                </p>
              ) : null}
              <button
                type="submit"
                disabled={setupBusy}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-45 text-white text-sm font-semibold transition-all active:scale-[0.98]"
              >
                <span>{setupBusy ? 'Saving...' : 'Save Passkeys & Continue'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          ) : !passkeyScopeStatus.teamConfigured ? (
            <div className="p-3 rounded-lg border border-amber-500/40 bg-amber-500/10 text-xs text-amber-800 dark:text-amber-300">
              Team passkey is not configured on the server yet. Set{' '}
              <code className="font-mono-tabular">TEAM_PASSKEY</code> in server
              Secrets and restart.
            </div>
          ) : (
            <form onSubmit={handlePasskeySubmit} className="space-y-3">
              {emailCallbackNotice ? (
                <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                  Email link opened! Enter the team passkey below to unlock sign-in.
                </p>
              ) : null}

              {authReady && user && user.emailVerified ? (
                <p className="text-xs text-zinc-600 dark:text-zinc-400">
                  Signed in as{' '}
                  <strong className="text-zinc-900 dark:text-zinc-100">
                    {user.displayName || user.email}
                  </strong>
                  . Enter the team passkey to continue.
                </p>
              ) : (
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Enter the FRC #451 team passkey before signing in or creating an account.
                </p>
              )}

              <div className="relative">
                <KeyRound className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="team-passkey-input"
                  type="password"
                  required
                  autoFocus
                  value={passkey}
                  onChange={(e) => {
                    setPasskey(e.target.value);
                    setPasskeyError('');
                  }}
                  placeholder="Enter team passkey"
                  autoComplete="off"
                  className="w-full pl-10 pr-4 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#09090B] text-sm text-zinc-900 dark:text-white placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-red-600 focus:border-transparent"
                />
              </div>

              {passkeyError ? (
                <p className="text-xs font-medium text-red-600 dark:text-red-400">
                  {passkeyError}
                </p>
              ) : null}

              <button
                type="submit"
                disabled={passkeyBusy || !passkey.trim()}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-45 disabled:pointer-events-none text-white text-sm font-semibold transition-all active:scale-[0.98]"
              >
                <span>
                  {passkeyBusy
                    ? 'Verifying...'
                    : authReady && user && user.emailVerified && !passwordRecoveryMode
                    ? 'Enter Scratchpad'
                    : 'Continue'}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          )}
        </div>

        {/* Step 2: Team Member Account (only unlocked after Team Passkey is verified) */}
        <div className="space-y-3 pt-2 border-t border-zinc-200 dark:border-zinc-800">
          <div className="flex items-center justify-between text-xs font-semibold text-zinc-700 dark:text-zinc-300">
            <span>2. Team Member Account</span>
            {!teamUnlocked ? (
              <span className="inline-flex items-center gap-1 text-zinc-400 dark:text-zinc-500">
                <Lock className="w-3.5 h-3.5" />
                Locked
              </span>
            ) : user && user.emailVerified ? (
              <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                <ShieldCheck className="w-3.5 h-3.5" />
                Signed In
              </span>
            ) : null}
          </div>

          {!teamUnlocked ? (
            <div className="flex items-center gap-2.5 px-3.5 py-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] text-xs text-zinc-500 dark:text-zinc-400">
              <Lock className="w-4 h-4 shrink-0 text-zinc-400" />
              <span>
                {authReady && user && user.emailVerified
                  ? 'Enter the team passkey above to unlock Scratchpad.'
                  : 'Enter the team passkey above to unlock Sign In and Create Account.'}
              </span>
            </div>
          ) : !authReady ? (
            <div className="h-12 rounded-lg bg-zinc-100 dark:bg-zinc-800/60 animate-pulse" />
          ) : passwordRecoveryMode && user ? (
            <form onSubmit={handlePasswordUpdate} className="space-y-3">
              <p className="text-xs text-zinc-600 dark:text-zinc-300">
                Choose a new password for <strong>{user.email}</strong>:
              </p>
              <input
                type="password"
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => {
                  setNewPassword(e.target.value);
                  setAuthError('');
                }}
                placeholder="New password (min 6 characters)"
                autoComplete="new-password"
                className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#09090B] text-sm text-zinc-900 dark:text-white placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-red-600 focus:border-transparent"
              />
              {authError ? (
                <p className="text-xs font-medium text-red-600 dark:text-red-400">
                  {authError}
                </p>
              ) : null}
              <button
                type="submit"
                disabled={authBusy}
                className="w-full py-2.5 rounded-lg bg-red-600 hover:bg-red-500 text-white disabled:opacity-50 text-xs font-semibold transition-all"
              >
                {authBusy ? 'Updating Password...' : 'Save New Password'}
              </button>
            </form>
          ) : user ? (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                    {user.displayName || 'Cat Attack Member'}
                  </div>
                  <div className="text-zinc-500 dark:text-zinc-400 truncate">
                    {user.email || 'Authenticated Account'}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {!user.emailVerified ? (
                    <span className="text-red-500 font-medium">Unverified</span>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => void signOutUser({ keepTeamUnlocked: true })}
                    title="Switch account"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 text-[11px] font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200/60 dark:hover:bg-zinc-800 transition-colors"
                  >
                    <LogOut className="w-3 h-3" />
                    <span>Switch</span>
                  </button>
                </div>
              </div>

              {!user.emailVerified && user.email ? (
                <div className="space-y-2 text-xs">
                  <p className="text-zinc-500 dark:text-zinc-400">
                    Confirm your email address from the link sent to{' '}
                    <strong className="text-zinc-800 dark:text-zinc-200">
                      {user.email}
                    </strong>{' '}
                    before continuing.
                  </p>
                  {authError ? (
                    <p className="font-medium text-red-600 dark:text-red-400">
                      {authError}
                    </p>
                  ) : null}
                  {authNotice ? (
                    <p className="font-medium text-emerald-600 dark:text-emerald-400">
                      {authNotice}
                    </p>
                  ) : null}
                  <button
                    type="button"
                    disabled={authBusy}
                    onClick={() => void handleResendConfirmation(user.email || undefined)}
                    className="font-semibold text-red-600 dark:text-red-400 hover:underline disabled:opacity-50"
                  >
                    Resend confirmation email
                  </button>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="space-y-3.5">
              {/* Sign In / Create Account switcher */}
              <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-zinc-100 dark:bg-[#09090B] border border-zinc-200 dark:border-zinc-800 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('signin');
                    setAuthError('');
                    setAuthNotice('');
                  }}
                  className={`py-1.5 rounded-md transition-colors ${
                    authTab === 'signin' || authTab === 'reset'
                      ? 'bg-white dark:bg-[#1C1C22] text-zinc-900 dark:text-white shadow-sm'
                      : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('signup');
                    setAuthError('');
                    setAuthNotice('');
                  }}
                  className={`py-1.5 rounded-md transition-colors ${
                    authTab === 'signup'
                      ? 'bg-white dark:bg-[#1C1C22] text-zinc-900 dark:text-white shadow-sm'
                      : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
                  }`}
                >
                  Create Account
                </button>
              </div>

              <form onSubmit={handleAuthSubmit} className="space-y-2.5">
                {authTab === 'signup' ? (
                  <div className="relative">
                    <UserIcon className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      maxLength={80}
                      value={displayName}
                      onChange={(e) => {
                        setDisplayName(e.target.value);
                        setAuthError('');
                      }}
                      placeholder="Your name (e.g., Alex Rivera)"
                      autoComplete="name"
                      className="w-full pl-10 pr-3.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#09090B] text-sm text-zinc-900 dark:text-white placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-red-600 focus:border-transparent"
                    />
                  </div>
                ) : null}

                <div className="relative">
                  <Mail className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      setAuthError('');
                    }}
                    placeholder="Email address"
                    autoComplete="email"
                    className="w-full pl-10 pr-3.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#09090B] text-sm text-zinc-900 dark:text-white placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-red-600 focus:border-transparent"
                  />
                </div>

                {authTab !== 'reset' ? (
                  <div className="space-y-1">
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        setAuthError('');
                      }}
                      placeholder="Password (min 6 characters)"
                      autoComplete={
                        authTab === 'signup' ? 'new-password' : 'current-password'
                      }
                      className="w-full px-3.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#09090B] text-sm text-zinc-900 dark:text-white placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-red-600 focus:border-transparent"
                    />
                    {authTab === 'signin' ? (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => {
                            setAuthTab('reset');
                            setAuthError('');
                            setAuthNotice('');
                          }}
                          className="text-[11px] font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
                        >
                          Forgot password?
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        setAuthTab('signin');
                        setAuthError('');
                        setAuthNotice('');
                      }}
                      className="text-[11px] font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
                    >
                      Back to sign in
                    </button>
                  </div>
                )}

                {authError ? (
                  <p className="text-xs font-medium text-red-600 dark:text-red-400">
                    {authError}
                  </p>
                ) : null}

                {authNotice || emailCallbackNotice ? (
                  <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                    {authNotice || emailCallbackNotice}
                  </p>
                ) : null}

                {needsConfirmationEmail ? (
                  <button
                    type="button"
                    disabled={authBusy}
                    onClick={() => void handleResendConfirmation()}
                    className="text-xs font-semibold text-red-600 dark:text-red-400 hover:underline disabled:opacity-50"
                  >
                    Resend confirmation email
                  </button>
                ) : null}

                <button
                  type="submit"
                  disabled={authBusy}
                  className="w-full py-2.5 rounded-lg bg-red-600 hover:bg-red-500 text-white disabled:opacity-50 text-xs font-semibold transition-all active:scale-[0.98]"
                >
                  {authBusy
                    ? 'Please wait...'
                    : authTab === 'signup'
                    ? 'Create Account'
                    : authTab === 'reset'
                    ? 'Send Reset Link'
                    : 'Sign In with Email'}
                </button>
              </form>

              <div className="relative flex items-center py-0.5">
                <div className="flex-grow border-t border-zinc-200 dark:border-zinc-800" />
                <span className="shrink mx-3 text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                  or continue with
                </span>
                <div className="flex-grow border-t border-zinc-200 dark:border-zinc-800" />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={() => void handleOAuthSignIn('discord')}
                  className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#1C1C22] hover:bg-zinc-50 dark:hover:bg-zinc-800 text-xs font-semibold text-zinc-900 dark:text-white transition-all active:scale-[0.98] disabled:opacity-50"
                >
                  <DiscordIcon className="w-4 h-4 text-[#5865F2] shrink-0" />
                  <span>Discord</span>
                </button>

                <button
                  type="button"
                  disabled={authBusy}
                  onClick={() => void handleOAuthSignIn('github')}
                  className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#1C1C22] hover:bg-zinc-50 dark:hover:bg-zinc-800 text-xs font-semibold text-zinc-900 dark:text-white transition-all active:scale-[0.98] disabled:opacity-50"
                >
                  <GitHubIcon className="w-4 h-4 shrink-0" />
                  <span>GitHub</span>
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="pt-3 border-t border-zinc-200 dark:border-zinc-800 flex items-center justify-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
          <img
            src="./assets/aistudio/Cat_Attack_Cathead_color_raster__1__ac07ef9a.png"
            alt="FRC Team #451 Cat Attack logo"
            className="w-5 h-5 object-contain shrink-0"
          />
          <span>Built for FRC Team #451 Cat Attack</span>
        </div>
      </div>
    </div>
  );
};
