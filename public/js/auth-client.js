(() => {
  'use strict';

  const LOCAL_TOKEN_KEY = 'pocketmic_local_token';
  let cachedConfig = null;
  let supabaseClient = null;

  async function getAuthConfig() {
    if (cachedConfig) return cachedConfig;
    const res = await fetch('/api/auth/config');
    if (!res.ok) {
      throw new Error('Failed to load authentication configuration.');
    }
    cachedConfig = await res.json();
    return cachedConfig;
  }

  async function getSupabaseClient() {
    const cfg = await getAuthConfig();
    if (cfg.authMode !== 'supabase') return null;

    if (!supabaseClient) {
      if (!window.supabase || typeof window.supabase.createClient !== 'function') {
        throw new Error('Supabase browser SDK failed to load.');
      }
      supabaseClient = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
    }
    return supabaseClient;
  }

  async function getAccessToken() {
    const cfg = await getAuthConfig();
    if (cfg.authMode === 'local-dev') {
      return localStorage.getItem(LOCAL_TOKEN_KEY) || '';
    }
    const client = await getSupabaseClient();
    const { data } = await client.auth.getSession();
    return data?.session?.access_token || '';
  }

  async function signInLocalDev() {
    const cfg = await getAuthConfig();
    if (cfg.authMode !== 'local-dev') {
      throw new Error('Local dev login is only available when Supabase is unconfigured.');
    }
    localStorage.setItem(LOCAL_TOKEN_KEY, 'local-dev-token');
    return 'local-dev-token';
  }

  async function signOut() {
    const cfg = await getAuthConfig();
    if (cfg.authMode === 'local-dev') {
      localStorage.removeItem(LOCAL_TOKEN_KEY);
      return;
    }
    const client = await getSupabaseClient();
    if (client) {
      await client.auth.signOut();
    }
  }

  async function apiFetch(url, options = {}) {
    const token = await getAccessToken();
    const headers = {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const res = await fetch(url, {
      ...options,
      headers,
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  async function requireSessionOrRedirect(nextUrl = window.location.pathname + window.location.search) {
    const token = await getAccessToken();
    if (!token) {
      window.location.href = `/login.html?next=${encodeURIComponent(nextUrl)}`;
      return null;
    }
    try {
      const me = await apiFetch('/api/auth/me');
      return { token, ...me };
    } catch (_err) {
      await signOut();
      window.location.href = `/login.html?next=${encodeURIComponent(nextUrl)}`;
      return null;
    }
  }

  window.PocketMicAuth = {
    getAuthConfig,
    getSupabaseClient,
    getAccessToken,
    signInLocalDev,
    signOut,
    apiFetch,
    requireSessionOrRedirect,
  };
})();
