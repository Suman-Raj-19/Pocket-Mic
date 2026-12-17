const { createClient } = require('@supabase/supabase-js');
const { env } = require('./env');

let supabaseAdmin = null;
let supabasePublic = null;

if (env.isSupabaseConfigured) {
  supabaseAdmin = createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  supabasePublic = createClient(env.supabaseUrl, env.supabaseAnonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

/**
 * Verifies a Supabase JWT access token and returns the user + profile.
 */
async function verifyAccessToken(token) {
  if (!supabaseAdmin || !token) return null;

  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data?.user) {
    return null;
  }

  const user = data.user;
  const { data: profile } = await supabaseAdmin
    .from('profiles')
    .select('id, email, full_name, organization_name, plan_tier, role, is_approved, access_expires_at, notes')
    .eq('id', user.id)
    .maybeSingle();

  const email = (profile?.email || user.email || '').toLowerCase();
  const isAdmin =
    profile?.role === 'admin' || env.adminEmails.includes(email);
  const accessExpiresAt = profile?.access_expires_at || null;
  const isExpired =
    !isAdmin && Boolean(accessExpiresAt && new Date(accessExpiresAt).getTime() < Date.now());
  const isApproved = isAdmin || (Boolean(profile?.is_approved) && !isExpired);

  return {
    id: user.id,
    email,
    fullName:
      profile?.full_name ||
      user.user_metadata?.full_name ||
      (email ? email.split('@')[0] : 'Organizer'),
    organizationName: profile?.organization_name || '',
    planTier: isAdmin ? (profile?.plan_tier || 'pro') : (profile?.plan_tier || 'free'),
    role: isAdmin ? 'admin' : 'organizer',
    isAdmin,
    isApproved,
    isExpired,
    accessExpiresAt,
    notes: profile?.notes || '',
  };
}

module.exports = {
  supabaseAdmin,
  supabasePublic,
  verifyAccessToken,
};
