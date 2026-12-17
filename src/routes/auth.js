const express = require('express');
const { env, PLAN_LIMITS } = require('../config/env');
const { requireAuth } = require('../middleware/auth');
const { listEvents } = require('../services/eventService');

const router = express.Router();

router.get('/config', (_req, res) => {
  res.json({
    authMode: env.isSupabaseConfigured ? 'supabase' : 'local-dev',
    supabaseUrl: env.isSupabaseConfigured ? env.supabaseUrl : null,
    supabaseAnonKey: env.isSupabaseConfigured ? env.supabaseAnonKey : null,
  });
});

router.get('/me', requireAuth, async (req, res) => {
  try {
    const events = await listEvents(req.user.id);
    const limits = PLAN_LIMITS[req.user.planTier] || PLAN_LIMITS.free;
    res.json({
      user: req.user,
      planLimits: limits,
      usage: {
        eventsCount: events.length,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
