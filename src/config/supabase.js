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
    .select('id, email, full_name, organization_name, plan_tier')
    .eq('id', user.id)
    .maybeSingle();

  return {
    id: user.id,
    email: profile?.email || user.email || '',
    fullName:
      profile?.full_name ||
      user.user_metadata?.full_name ||
      (user.email ? user.email.split('@')[0] : 'Organizer'),
    organizationName: profile?.organization_name || '',
    planTier: profile?.plan_tier || 'free',
  };
}

module.exports = {
  supabaseAdmin,
  supabasePublic,
  verifyAccessToken,
};
