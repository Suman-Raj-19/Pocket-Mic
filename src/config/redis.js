const Redis = require('ioredis');
const { createAdapter } = require('@socket.io/redis-adapter');
const { env } = require('./env');

let redisClient = null;
let pubClient = null;
let subClient = null;
let redisReady = false;

async function initRedis(io) {
  if (!env.isRedisConfigured) {
    console.log('[Redis] REDIS_URL not set; using in-memory room store.');
    return { enabled: false };
  }

  try {
    const options = {
      maxRetriesPerRequest: 3,
      enableReadyCheck: true,
      lazyConnect: true,
    };

    redisClient = new Redis(env.redisUrl, options);
    pubClient = new Redis(env.redisUrl, options);
    subClient = pubClient.duplicate();

    await Promise.all([redisClient.connect(), pubClient.connect(), subClient.connect()]);

    if (io) {
      io.adapter(createAdapter(pubClient, subClient));
    }

    redisReady = true;
    console.log('[Redis] Connected and Socket.IO Redis adapter attached.');
    return { enabled: true };
  } catch (err) {
    console.warn('[Redis] Connection failed, falling back to in-memory room store:', err.message);
    redisReady = false;
    return { enabled: false, error: err.message };
  }
}

function getRedisClient() {
  return redisReady ? redisClient : null;
}

function isRedisReady() {
  return redisReady;
}

async function closeRedis() {
  const clients = [redisClient, pubClient, subClient].filter(Boolean);
  await Promise.all(
    clients.map((c) => c.quit().catch(() => {}))
  );
  redisReady = false;
}

module.exports = {
  initRedis,
  getRedisClient,
  isRedisReady,
  closeRedis,
};
