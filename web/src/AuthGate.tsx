import { useEffect, useState } from 'react';
import { supabase } from './supabase';

export function AuthGate({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<any>(null); const [ready, setReady] = useState(!supabase); const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setReady(true); });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => listener.subscription.unsubscribe();
  }, []);
  // Keep the app usable in local mode. Supabase adds shared sign-in and durable
  // storage; it is optional when running the local Express server.
  if (!supabase) return <>{children}</>;
  if (!ready) return <main className="auth-screen"><p>Loading account…</p></main>;
  if (!session) return <main className="auth-screen"><form className="panel auth-card" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(''); const { error: err } = await supabase!.auth.signInWithPassword({ email, password }); if (err) setError(err.message); setBusy(false); }}><h1>Planner Copilot</h1><p className="sub">Sign in to view shared planning inventory.</p>{error && <p role="alert" className="error">{error}</p>}<label className="field">Email<input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)}/></label><label className="field">Password<input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)}/></label><button className="primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button><p className="sub">Create or invite users in Supabase Authentication before they sign in.</p></form></main>;
  return <>{children}</>;
}
