const { env } = require('../config/env');

const DEFAULT_STUN_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

let cachedTurn = {
  servers: null,
  expiresAt: 0,
};

async function fetchCloudflareTurn() {
  const url = `https://rtc.live.cloudflare.com/v1/turn/keys/${env.cloudflareTurnTokenId}/credentials/generate-ice-servers`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.cloudflareTurnApiToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ ttl: 3600 }),
  });

  if (!res.ok) {
    throw new Error(`Cloudflare TURN error: ${res.status}`);
  }
  const data = await res.json();
  return Array.isArray(data?.iceServers) ? data.iceServers : [data.iceServers].filter(Boolean);
}

async function fetchMeteredTurn() {
  const url = `https://${env.meteredAppName}.metered.live/api/v1/turn/credentials?apiKey=${encodeURIComponent(env.meteredSecretKey)}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Metered TURN error: ${res.status}`);
  }
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

async function getIceConfig() {
  if (env.isOfflineMode) {
    return {
      iceServers: [],
      hasTurn: false,
      offline: true,
    };
  }

  const now = Date.now();
  if (cachedTurn.servers && cachedTurn.expiresAt > now) {
    return {
      iceServers: [...DEFAULT_STUN_SERVERS, ...cachedTurn.servers],
      hasTurn: cachedTurn.servers.length > 0,
    };
  }

  let turnServers = [];

  try {
    if (env.cloudflareTurnTokenId && env.cloudflareTurnApiToken) {
      turnServers = await fetchCloudflareTurn();
    } else if (env.meteredAppName && env.meteredSecretKey) {
      turnServers = await fetchMeteredTurn();
    } else if (env.turnUrls.length > 0) {
      turnServers = [
        {
          urls: env.turnUrls,
          ...(env.turnUsername ? { username: env.turnUsername } : {}),
          ...(env.turnCredential ? { credential: env.turnCredential } : {}),
        },
      ];
    }
  } catch (err) {
    console.warn('[TURN] Failed to fetch dynamic TURN credentials, falling back to STUN:', err.message);
    turnServers = [];
  }

  cachedTurn = {
    servers: turnServers,
    expiresAt: now + 10 * 60 * 1000, // 10 minutes
  };

  return {
    iceServers: [...DEFAULT_STUN_SERVERS, ...turnServers],
    hasTurn: turnServers.length > 0,
  };
}

module.exports = { getIceConfig };
