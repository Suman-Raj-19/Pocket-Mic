const crypto = require('crypto');
const { getRedisClient } = require('../config/redis');

const ROOM_TTL_SECONDS = 60 * 60 * 24; // 24h
const ROOM_KEY_PREFIX = 'pm:room:';
const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_BACKSTAGE_LISTENERS = 10;

// Local process map (used directly when Redis is disabled, and as fast local cache for active sockets)
const localRooms = new Map();

function generateRoomCode(length = 6) {
  let code = '';
  for (let i = 0; i < length; i += 1) {
    code += ROOM_CODE_CHARS.charAt(Math.floor(Math.random() * ROOM_CODE_CHARS.length));
  }
  return localRooms.has(code) ? generateRoomCode(length) : code;
}

function generateToken() {
  return crypto.randomBytes(24).toString('hex');
}

function generateListenerKey() {
  return crypto.randomBytes(5).toString('hex').toUpperCase();
}

function generateModeratorKey() {
  return crypto.randomBytes(5).toString('hex').toUpperCase();
}

function serializeRoom(room) {
  return JSON.stringify({
    roomCode: room.roomCode,
    eventId: room.eventId || null,
    sessionId: room.sessionId || null,
    ownerId: room.ownerId || null,
    title: room.title || 'Live Stage Room',
    hostSocketId: room.hostSocketId,
    hostToken: room.hostToken,
    listenerKey: room.listenerKey,
    moderatorKey: room.moderatorKey,
    maxBackstageListeners: room.maxBackstageListeners || MAX_BACKSTAGE_LISTENERS,
    hostDisconnectedAt: room.hostDisconnectedAt || null,
    maxAudience: room.maxAudience || 200,
    speakerTimeLimitSec: room.speakerTimeLimitSec || 0,
    hasPasscode: Boolean(room.passcodeHash),
    passcodeHash: room.passcodeHash || null,
    connectedAudience: Array.from(room.connectedAudience.entries()),
    backstageListeners: Array.from((room.backstageListeners || new Map()).entries()),
    moderators: Array.from((room.moderators || new Map()).entries()),
    queue: room.queue || [],
    activeSpeaker: room.activeSpeaker || null,
    bannedClientIds: Array.from(room.bannedClientIds || []),
    metrics: room.metrics || { peakAudience: 0, totalJoins: 0, totalQuestions: 0 },
    createdAt: room.createdAt || Date.now(),
  });
}

function deserializeRoom(raw) {
  const data = JSON.parse(raw);
  return {
    ...data,
    connectedAudience: new Map(data.connectedAudience || []),
    backstageListeners: new Map(data.backstageListeners || []),
    moderators: new Map(data.moderators || []),
    queue: Array.isArray(data.queue) ? data.queue : [],
    bannedClientIds: new Set(data.bannedClientIds || []),
    metrics: data.metrics || { peakAudience: 0, totalJoins: 0, totalQuestions: 0 },
  };
}

function createRoomObject({
  roomCode,
  hostSocketId,
  eventId = null,
  sessionId = null,
  ownerId = null,
  title = 'Live Stage Room',
  maxAudience = 200,
  speakerTimeLimitSec = 0,
  passcodeHash = null,
  hostToken = generateToken(),
  listenerKey = generateListenerKey(),
  moderatorKey = generateModeratorKey(),
}) {
  return {
    roomCode,
    eventId,
    sessionId,
    ownerId,
    title,
    hostSocketId,
    hostToken,
    listenerKey,
    moderatorKey,
    maxBackstageListeners: MAX_BACKSTAGE_LISTENERS,
    hostDisconnectedAt: null,
    maxAudience,
    speakerTimeLimitSec,
    hasPasscode: Boolean(passcodeHash),
    passcodeHash,
    connectedAudience: new Map(),
    backstageListeners: new Map(),
    moderators: new Map(),
    queue: [],
    activeSpeaker: null,
    bannedClientIds: new Set(),
    metrics: { peakAudience: 0, totalJoins: 0, totalQuestions: 0 },
    createdAt: Date.now(),
  };
}

async function getRoom(roomCode) {
  if (!roomCode) return null;
  if (localRooms.has(roomCode)) {
    return localRooms.get(roomCode);
  }

  const redis = getRedisClient();
  if (redis) {
    try {
      const raw = await redis.get(`${ROOM_KEY_PREFIX}${roomCode}`);
      if (raw) {
        const room = deserializeRoom(raw);
        localRooms.set(roomCode, room);
        return room;
      }
    } catch (err) {
      console.warn('[RoomStore] Redis get failed:', err.message);
    }
  }
  return null;
}

async function saveRoom(room) {
  if (!room?.roomCode) return;
  localRooms.set(room.roomCode, room);

  const redis = getRedisClient();
  if (redis) {
    try {
      await redis.set(
        `${ROOM_KEY_PREFIX}${room.roomCode}`,
        serializeRoom(room),
        'EX',
        ROOM_TTL_SECONDS
      );
    } catch (err) {
      console.warn('[RoomStore] Redis set failed:', err.message);
    }
  }
}

async function deleteRoom(roomCode) {
  if (!roomCode) return;
  localRooms.delete(roomCode);

  const redis = getRedisClient();
  if (redis) {
    try {
      await redis.del(`${ROOM_KEY_PREFIX}${roomCode}`);
    } catch (err) {
      console.warn('[RoomStore] Redis del failed:', err.message);
    }
  }
}

async function hasRoom(roomCode) {
  return Boolean(await getRoom(roomCode));
}

function getLocalRoomCount() {
  return localRooms.size;
}

module.exports = {
  MAX_BACKSTAGE_LISTENERS,
  generateRoomCode,
  generateToken,
  generateListenerKey,
  generateModeratorKey,
  createRoomObject,
  getRoom,
  saveRoom,
  deleteRoom,
  hasRoom,
  getLocalRoomCount,
};
