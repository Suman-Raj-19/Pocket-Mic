const { env, PLAN_LIMITS } = require('../config/env');
const { verifyAccessToken } = require('../config/supabase');

const LOCAL_DEV_USER = {
  id: '00000000-0000-0000-0000-000000000001',
  email: 'organizer@pocketmic.local',
  fullName: 'Local Organizer',
  organizationName: 'Local Dev Workspace',
  planTier: 'pro',
  role: 'admin',
  isAdmin: true,
  isApproved: true,
  isExpired: false,
  accessExpiresAt: null,
  isLocalDev: true,
};

function extractBearerToken(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }
  return '';
}

async function resolveUserFromToken(token) {
  if (env.isSupabaseConfigured) {
    if (!token) return null;
    return verifyAccessToken(token);
  }

  if (!env.isProduction && token === 'local-dev-token') {
    return { ...LOCAL_DEV_USER };
  }

  return null;
}

async function requireAuth(req, res, next) {
  try {
    const token = extractBearerToken(req);
    const user = await resolveUserFromToken(token);
    if (!user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    req.user = user;
    req.planLimits = PLAN_LIMITS[user.planTier] || PLAN_LIMITS.free;
    return next();
  } catch (err) {
    console.error('[Auth] Middleware error:', err);
    return res.status(500).json({ error: 'Authentication failed.' });
  }
}

async function optionalAuth(req, _res, next) {
  try {
    const token = extractBearerToken(req);
    req.user = await resolveUserFromToken(token);
    req.planLimits = req.user ? (PLAN_LIMITS[req.user.planTier] || PLAN_LIMITS.free) : null;
  } catch (_err) {
    req.user = null;
  }
  return next();
}

function requireApprovedOrganizer(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  if (!req.user.isApproved) {
    return res.status(403).json({
      error: req.user.isExpired
        ? 'Your organizer access pass has expired. Contact the PocketMic admin to renew.'
        : 'Your account is pending founder approval before you can create or host events.',
      code: req.user.isExpired ? 'ACCESS_EXPIRED' : 'APPROVAL_REQUIRED',
    });
  }
  return next();
}

function requireAdmin(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  if (!req.user.isAdmin) {
    return res.status(403).json({ error: 'Admin access required.' });
  }
  return next();
}

module.exports = {
  LOCAL_DEV_USER,
  resolveUserFromToken,
  requireAuth,
  optionalAuth,
  requireApprovedOrganizer,
  requireAdmin,
};
