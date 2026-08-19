'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import type { AuthTokens, User } from '@alora/shared';
import { request, setAccessToken, toApiError } from '@/lib/api-client';

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [needs2fa, setNeeds2fa] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const expired = params.get('reason') === 'expired';

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);

    try {
      const result = await request<
        { requires2fa: true } | { user: User; tokens: AuthTokens }
      >('post', '/auth/login', {
        email,
        password,
        surface: 'web',
        ...(totpCode ? { totpCode } : {}),
      });

      if ('requires2fa' in result) {
        // Credentials were right; ask for the code without re-entering them.
        setNeeds2fa(true);
        return;
      }

      setAccessToken(result.tokens.accessToken);
      router.push('/dashboard');
    } catch (err) {
      // Whatever the cause, the message stays uniform - it must not reveal
      // whether the account exists, is locked, or simply had a wrong password.
      setError(toApiError(err).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <form onSubmit={onSubmit} className="w-full max-w-sm space-y-4">
        <div>
          <h1 className="text-2xl font-semibold">Alora Health</h1>
          <p className="text-sm text-status-muted">Sign in to your agency</p>
        </div>

        {expired && (
          <p className="rounded border border-status-warning/40 bg-status-warning/5 p-3 text-sm text-status-warning">
            Your session timed out. Please sign in again.
          </p>
        )}

        <label className="block">
          <span className="text-sm">Email</span>
          <input
            type="email"
            required
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="mt-1 w-full rounded border border-slate-300 px-3 py-2 dark:border-slate-600 dark:bg-slate-800"
          />
        </label>

        <label className="block">
          <span className="text-sm">Password</span>
          <input
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1 w-full rounded border border-slate-300 px-3 py-2 dark:border-slate-600 dark:bg-slate-800"
          />
        </label>

        {needs2fa && (
          <label className="block">
            <span className="text-sm">Authentication code</span>
            <input
              inputMode="numeric"
              pattern="[0-9]{6}"
              maxLength={6}
              required
              autoFocus
              autoComplete="one-time-code"
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value)}
              className="mt-1 w-full rounded border border-slate-300 px-3 py-2 font-mono tracking-widest dark:border-slate-600 dark:bg-slate-800"
            />
          </label>
        )}

        {error && <p className="text-sm text-status-critical">{error}</p>}

        <button
          type="submit"
          disabled={busy}
          className="w-full rounded bg-slate-900 px-4 py-2 text-white disabled:opacity-60 dark:bg-slate-100 dark:text-slate-900"
        >
          {busy ? 'Signing in...' : needs2fa ? 'Verify' : 'Sign in'}
        </button>

        <p className="text-xs text-status-muted">
          This system contains protected health information. Access is logged.
        </p>
      </form>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
