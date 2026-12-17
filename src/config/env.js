const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const cliArgs = new Set(process.argv.slice(2));
const isOfflineMode =
  cliArgs.has('--offline') || process.env.OFFLINE_MODE === 'true';
const localHttps =
  cliArgs.has('--https') || process.env.LOCAL_HTTPS === 'true' || isOfflineMode;

const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  isProduction: process.env.NODE_ENV === 'production',
  port: Number(process.env.PORT) || 3000,
  httpsPort: Number(process.env.HTTPS_PORT) || 3443,
  appUrl: (process.env.APP_URL || '').trim(),
  isOfflineMode,
  localHttps,

  supabaseUrl: (process.env.SUPABASE_URL || '').trim(),
  supabaseAnonKey: (process.env.SUPABASE_ANON_KEY || '').trim(),
  supabaseServiceRoleKey: (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim(),

  redisUrl: (process.env.REDIS_URL || '').trim(),

  turnUrls: (process.env.TURN_URLS || '')
    .split(',')
    .map((u) => u.trim())
    .filter(Boolean),
  turnUsername: (process.env.TURN_USERNAME || '').trim(),
  turnCredential: (process.env.TURN_CREDENTIAL || '').trim(),

  cloudflareTurnTokenId: (process.env.CLOUDFLARE_TURN_TOKEN_ID || '').trim(),
  cloudflareTurnApiToken: (process.env.CLOUDFLARE_TURN_API_TOKEN || '').trim(),

  meteredAppName: (process.env.METERED_APP_NAME || '').trim(),
  meteredSecretKey: (process.env.METERED_SECRET_KEY || '').trim(),

  adminEmails: (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean),
};

env.isSupabaseConfigured =
  !env.isOfflineMode &&
  Boolean(env.supabaseUrl && env.supabaseAnonKey && env.supabaseServiceRoleKey);
env.isRedisConfigured = !env.isOfflineMode && Boolean(env.redisUrl);

const PLAN_LIMITS = {
  free: { maxAudience: 200, maxEvents: 5, label: 'Free' },
  pro: { maxAudience: 2000, maxEvents: 50, label: 'Pro' },
  enterprise: { maxAudience: 10000, maxEvents: 500, label: 'Enterprise' },
};

module.exports = { env, PLAN_LIMITS };
