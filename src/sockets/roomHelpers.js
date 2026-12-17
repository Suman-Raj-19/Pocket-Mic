const roomStore = require('../services/roomStore');
const eventService = require('../services/eventService');

// In-memory timers per process for host reconnect grace period & speaker time limits
const hostDisconnectTimers = new Map();
const speakerTimers = new Map();
const speakerReconnectTimers = new Map();

function normalizeRoomCode(code) {
  return typeof code === 'string' ? code.trim().toUpperCase() : '';
}

function sanitizeText(value, maxLen = 80) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function sanitizeEmail(value) {
  if (typeof value !== 'string') return '';
  return value.trim().toLowerCase().slice(0, 120);
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function clearHostDisconnectTimer(roomCode) {
  const timer = hostDisconnectTimers.get(roomCode);
  if (timer) {
    clearTimeout(timer);
    hostDisconnectTimers.delete(roomCode);
  }
}

function clearSpeakerTimer(roomCode) {
  const timer = speakerTimers.get(roomCode);
  if (timer) {
    clearTimeout(timer);
    speakerTimers.delete(roomCode);
  }
}

function clearSpeakerReconnectTimer(roomCode) {
  const timer = speakerReconnectTimers.get(roomCode);
  if (timer) {
    clearTimeout(timer);
    speakerReconnectTimers.delete(roomCode);
  }
}

function emitQueueUpdates(io, room) {
  io.to(room.hostSocketId).emit('queue-updated', {
    queue: room.queue,
  });

  io.to(`${room.roomCode}:backstage`).emit('queue-updated', {
    queue: room.queue,
  });

  io.to(`${room.roomCode}:moderator`).emit('queue-updated', {
    queue: room.queue,
  });

  io.to(`${room.roomCode}:stage`).emit('stage-queue-updated', {
    queuePreview: room.queue.slice(0, 3).map((item) => ({
      name: item.name,
      topic: item.topic,
      upvotes: item.upvotes || 0,
    })),
    totalWaiting: room.queue.length,
  });

  // Public privacy-safe queue for audience upvoting (no emails exposed)
  io.to(room.roomCode).emit('audience-queue-updated', {
    queue: room.queue.map((item) => ({
      socketId: item.socketId,
      name: item.name,
      topic: item.topic,
      upvotes: item.upvotes || 0,
      requestedAt: item.requestedAt,
    })),
  });

  room.queue.forEach((item, index) => {
    io.to(item.socketId).emit('queue-position', {
      position: index + 1,
      total: room.queue.length,
    });
  });
}

function emitBackstageListeners(io, room) {
  const listeners = Array.from((room.backstageListeners || new Map()).values());
  io.to(room.hostSocketId).emit('backstage-updated', {
    count: listeners.length,
    max: room.maxBackstageListeners || 10,
    listeners,
  });
}

function emitModerators(io, room) {
  const moderators = Array.from((room.moderators || new Map()).values());
  io.to(room.hostSocketId).emit('moderator-updated', {
    count: moderators.length,
    moderators,
  });
}

function emitAudienceCount(io, room) {
  const payload = { count: room.connectedAudience.size };
  io.to(room.hostSocketId).emit('audience-updated', payload);
  io.to(`${room.roomCode}:moderator`).emit('audience-updated', payload);
  io.to(`${room.roomCode}:stage`).emit('audience-updated', payload);
}

function broadcastActiveSpeaker(io, room) {
  const hostPayload = room.activeSpeaker ? { ...room.activeSpeaker } : null;
  const publicPayload = room.activeSpeaker
    ? {
        name: room.activeSpeaker.name,
        topic: room.activeSpeaker.topic,
        isTalking: room.activeSpeaker.isTalking,
        approvedAt: room.activeSpeaker.approvedAt || null,
      }
    : null;

  io.to(room.hostSocketId).emit('active-speaker-changed', {
    activeSpeaker: hostPayload,
  });

  io.to(`${room.roomCode}:moderator`).emit('active-speaker-changed', {
    activeSpeaker: hostPayload,
  });

  io.to(room.roomCode).emit('speaker-changed', {
    activeSpeaker: publicPayload,
  });
}

async function clearActiveSpeaker(io, room, reason = 'Microphone session ended.', logStatus = 'completed') {
  if (!room.activeSpeaker) return;
  const previous = room.activeSpeaker;
  clearSpeakerTimer(room.roomCode);

  const talkSeconds = previous.approvedAt
    ? Math.max(0, Math.round((Date.now() - previous.approvedAt) / 1000))
    : 0;

  room.activeSpeaker = null;
  await roomStore.saveRoom(room);

  io.to(previous.socketId).emit('mic-revoked', { reason });
  broadcastActiveSpeaker(io, room);

  if (room.sessionId && room.eventId) {
    const speakerLabel = previous.email
      ? `${previous.name} (${previous.email})`
      : previous.name;
    eventService.logQuestion({
      sessionId: room.sessionId,
      eventId: room.eventId,
      speakerName: speakerLabel,
      topic: previous.topic,
      status: logStatus,
      waitSeconds: previous.waitSeconds || 0,
      talkSeconds,
    });
  }
}

async function terminateRoom(io, roomCode, message = 'The host ended the session.') {
  clearHostDisconnectTimer(roomCode);
  clearSpeakerTimer(roomCode);
  clearSpeakerReconnectTimer(roomCode);

  const room = await roomStore.getRoom(roomCode);
  if (!room) return;

  io.to(roomCode).emit('room-ended', { message });

  if (room.sessionId || room.eventId) {
    await eventService.endSession(room.sessionId, room.eventId, room.metrics);
  }
  await roomStore.deleteRoom(roomCode);
}

module.exports = {
  hostDisconnectTimers,
  speakerTimers,
  speakerReconnectTimers,
  normalizeRoomCode,
  sanitizeText,
  sanitizeEmail,
  isValidEmail,
  clearHostDisconnectTimer,
  clearSpeakerTimer,
  clearSpeakerReconnectTimer,
  emitQueueUpdates,
  emitBackstageListeners,
  emitModerators,
  emitAudienceCount,
  broadcastActiveSpeaker,
  clearActiveSpeaker,
  terminateRoom,
};
