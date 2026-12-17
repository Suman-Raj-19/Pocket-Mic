const express = require('express');
const { env } = require('../config/env');
const { isRedisReady } = require('../config/redis');
const { getLocalRoomCount } = require('../services/roomStore');

const router = express.Router();

router.get('/', (_req, res) => {
  res.json({
    status: 'ok',
    mode: env.isSupabaseConfigured ? 'cloud' : 'local-dev',
    redis: isRedisReady() ? 'connected' : 'in-memory',
    activeRooms: getLocalRoomCount(),
    uptimeSec: Math.round(process.uptime()),
  });
});

module.exports = router;
