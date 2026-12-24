import { useState, type FormEvent } from 'react';
import type { User } from '@supabase/supabase-js';
import type { SupabaseAuthState } from './useSupabaseAuth';

type Props = { auth: SupabaseAuthState };

export function AuthPanel({ auth }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (mode === 'signin') {
        const problem = await auth.signIn(email.trim(), password);
        if (problem) setError(problem);
        else {
          setMessage('Signed in. Your saved research can now sync to the cloud.');
          setPassword('');
        }
      } else {
        const result = await auth.signUp(email.trim(), password);
        if (result.error) setError(result.error);
        else {
          setMessage(result.confirmationRequired
            ? 'Account created. Check your email to confirm the address, then sign in.'
            : 'Account created and signed in.');
          setPassword('');
        }
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    setError('');
    const problem = await auth.signOut();
    if (problem) setError(problem);
    else setMessage('Signed out.');
    setBusy(false);
  }

  return (
    <section className="panel auth-panel">
      <button className="auth-toggle" onClick={() => setExpanded((value) => !value)} aria-expanded={expanded}>
        <span className="auth-icon">⌁</span>
        <span className="auth-toggle-copy">
          <strong>{auth.user ? 'Cloud account connected' : 'Account & cloud sync'}</strong>
          <small>{!auth.configured ? 'Supabase setup required' : auth.loading ? 'Checking session…' : auth.user?.email ?? 'Sign in to sync your research'}</small>
        </span>
        <span className={auth.user ? 'cloud-indicator connected' : 'cloud-indicator'} />
        <span className="auth-chevron">{expanded ? '−' : '+'}</span>
      </button>

      {expanded && (
        <div className="auth-content">
          {!auth.configured ? (
            <div className="auth-setup">
              <strong>Cloud sync is not configured yet.</strong>
              <p>The Opening Explorer and local Fairy-Stockfish continue to work. Add the Supabase project URL and publishable key as deployment environment variables, then rebuild the site.</p>
              <code>VITE_SUPABASE_URL</code>
              <code>VITE_SUPABASE_PUBLISHABLE_KEY</code>
              <span>No service-role or secret key belongs in this browser app.</span>
            </div>
          ) : auth.loading ? (
            <p className="auth-muted">Checking your Supabase session…</p>
          ) : auth.user ? (
            <div className="auth-signed-in">
              <strong>Signed in</strong>
              <span>{auth.user.email}</span>
              <p>Your saved positions and engine analyses can be stored in your account.</p>
              <button className="button secondary" onClick={() => void signOut()} disabled={busy}>{busy ? 'Signing out…' : 'Sign out'}</button>
            </div>
          ) : (
            <>
              <div className="auth-tabs">
                <button className={mode === 'signin' ? 'auth-tab active' : 'auth-tab'} onClick={() => { setMode('signin'); setError(''); setMessage(''); }}>Sign in</button>
                <button className={mode === 'signup' ? 'auth-tab active' : 'auth-tab'} onClick={() => { setMode('signup'); setError(''); setMessage(''); }}>Create account</button>
              </div>
              <form className="auth-form" onSubmit={(event) => void submit(event)}>
                <label>Email address<input type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" /></label>
                <label>Password<input type="password" autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} minLength={8} required value={password} onChange={(event) => setPassword(event.target.value)} placeholder="At least 8 characters" /></label>
                <button className="button primary" type="submit" disabled={busy || auth.loading}>{busy ? 'Please wait…' : mode === 'signin' ? 'Sign in' : 'Create account'}</button>
              </form>
              <p className="auth-privacy">Passwords are handled by Supabase Auth and are never stored by this application.</p>
            </>
          )}
          {error && <p className="auth-message error-message" role="alert">{error}</p>}
          {message && <p className="auth-message success-message" role="status">{message}</p>}
        </div>
      )}
    </section>
  );
}
