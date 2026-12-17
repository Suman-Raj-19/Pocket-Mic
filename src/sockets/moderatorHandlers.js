const roomStore = require('../services/roomStore');
const {
  normalizeRoomCode,
  sanitizeText,
  emitModerators,
} = require('./roomHelpers');

function registerModeratorHandlers(io, socket) {
  // Co-Host / Moderator joins queue management console
  socket.on('join-moderator', async ({ roomCode: rawCode, moderatorKey: rawKey, name: rawName } = {}) => {
    const roomCode = normalizeRoomCode(rawCode);
    const moderatorKey = typeof rawKey === 'string' ? rawKey.trim().toUpperCase() : '';
    const name = sanitizeText(rawName, 40) || 'Co-Host Moderator';

    if (!roomCode) {
      socket.emit('moderator-error', { message: 'Room code is required.' });
      return;
    }

    const room = await roomStore.getRoom(roomCode);
    if (!room) {
      socket.emit('moderator-error', { message: 'Room is not live right now. Ask the host to start the console.' });
      return;
    }

    if (!moderatorKey || moderatorKey !== room.moderatorKey) {
      socket.emit('moderator-error', { message: 'Invalid Moderator Key.' });
      return;
    }

    if (!room.moderators) {
      room.moderators = new Map();
    }

    socket.join(roomCode);
    socket.join(`${roomCode}:moderator`);
    socket.data = { roomCode, role: 'moderator', name };

    room.moderators.set(socket.id, {
      socketId: socket.id,
      name,
      joinedAt: Date.now(),
    });
    await roomStore.saveRoom(room);

    socket.emit('joined-moderator', {
      roomCode,
      eventTitle: room.title,
      name,
      activeSpeaker: room.activeSpeaker ? { ...room.activeSpeaker } : null,
      queue: room.queue || [],
      audienceCount: room.connectedAudience.size,
      speakerTimeLimitSec: room.speakerTimeLimitSec || 0,
    });

    emitModerators(io, room);
  });

  // Public Projector Stage Display joins read-only stage feed
  socket.on('join-stage', async ({ roomCode: rawCode } = {}) => {
    const roomCode = normalizeRoomCode(rawCode);
    if (!roomCode) {
      socket.emit('stage-error', { message: 'Room code is required.' });
      return;
    }

    const room = await roomStore.getRoom(roomCode);
    if (!room) {
      socket.emit('stage-error', { message: 'Room is not live right now.' });
      return;
    }

    socket.join(roomCode);
    socket.join(`${roomCode}:stage`);
    socket.data = { roomCode, role: 'stage' };

    socket.emit('joined-stage', {
      roomCode,
      eventTitle: room.title,
      hasPasscode: Boolean(room.hasPasscode),
      audienceCount: room.connectedAudience.size,
      speakerTimeLimitSec: room.speakerTimeLimitSec || 0,
      activeSpeaker: room.activeSpeaker
        ? {
            name: room.activeSpeaker.name,
            topic: room.activeSpeaker.topic,
            isTalking: room.activeSpeaker.isTalking,
            approvedAt: room.activeSpeaker.approvedAt || null,
          }
        : null,
      queuePreview: (room.queue || []).slice(0, 3).map((item) => ({
        name: item.name,
        topic: item.topic,
      })),
      totalWaiting: (room.queue || []).length,
    });
  });
}

module.exports = { registerModeratorHandlers };
