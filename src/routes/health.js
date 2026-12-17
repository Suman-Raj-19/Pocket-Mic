const express = require('express');
const { env } = require('../config/env');
const { isRedisReady } = require('../config/redis');
const { getPrimaryLanIp } = require('../config/ssl');
const { getLocalRoomCount } = require('../services/roomStore');

const router = express.Router();

router.get('/', (_req, res) => {
  const lanIp = getPrimaryLanIp();
  const lanUrl = env.localHttps
    ? `https://${lanIp}:${env.httpsPort}`
    : env.isOfflineMode
      ? `http://${lanIp}:${env.port}`
      : null;

  res.json({
    status: 'ok',
    mode: env.isOfflineMode
      ? 'offline-local'
      : env.isSupabaseConfigured
        ? 'cloud'
        : 'local-dev',
    offlineMode: env.isOfflineMode,
    httpsEnabled: env.localHttps,
    lanIp,
    lanUrl,
    redis: isRedisReady() ? 'connected' : 'in-memory',
    activeRooms: getLocalRoomCount(),
    uptimeSec: Math.round(process.uptime()),
  });
});

module.exports = router;
