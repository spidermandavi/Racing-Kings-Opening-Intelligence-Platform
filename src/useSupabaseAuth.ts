import { useEffect, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { supabase } from './supabaseClient';

export type SupabaseAuthState = {
  configured: boolean;
  loading: boolean;
  user: User | null;
  signIn: (email: string, password: string) => Promise<string | null>;
  signUp: (email: string, password: string) => Promise<{ error: string | null; confirmationRequired: boolean }>;
  signOut: () => Promise<string | null>;
};

async function ensureProfile(user: User): Promise<void> {
  if (!supabase) return;
  const displayName = user.email?.split('@')[0]?.slice(0, 40) || 'Racing Kings player';
  const { error } = await supabase
    .from('profiles')
    .upsert(
      { id: user.id, display_name: displayName },
      { onConflict: 'id', ignoreDuplicates: true },
    );
  if (error) console.warn('Could not create the optional public profile:', error.message);
}

export function useSupabaseAuth(): SupabaseAuthState {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(Boolean(supabase));

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }

    let active = true;
    const client = supabase;

    client.auth.getSession()
      .then(async ({ data, error }) => {
        if (!active) return;
        if (error) console.warn('Unable to restore the Supabase session:', error.message);
        const nextUser = data.session?.user ?? null;
        setUser(nextUser);
        setLoading(false);
        if (nextUser) await ensureProfile(nextUser);
      })
      .catch((error: unknown) => {
        if (!active) return;
        console.warn('Unable to restore the Supabase session:', error);
        setLoading(false);
      });

    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      setUser(session?.user ?? null);
      setLoading(false);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  async function signIn(email: string, password: string): Promise<string | null> {
    if (!supabase) return 'Supabase is not configured for this deployment.';
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) return error.message;
    if (data.user) await ensureProfile(data.user);
    return null;
  }

  async function signUp(email: string, password: string): Promise<{ error: string | null; confirmationRequired: boolean }> {
    if (!supabase) return { error: 'Supabase is not configured for this deployment.', confirmationRequired: false };
    const { data, error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: window.location.origin + window.location.pathname } });
    if (error) return { error: error.message, confirmationRequired: false };
    if (data.user && data.session) await ensureProfile(data.user);
    return { error: null, confirmationRequired: !data.session };
  }

  async function signOut(): Promise<string | null> {
    if (!supabase) return 'Supabase is not configured for this deployment.';
    const { error } = await supabase.auth.signOut();
    return error?.message ?? null;
  }

  return {
    configured: Boolean(supabase),
    loading,
    user,
    signIn,
    signUp,
    signOut,
  };
}
