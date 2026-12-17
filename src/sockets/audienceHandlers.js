const roomStore = require('../services/roomStore');
const eventService = require('../services/eventService');
const {
  normalizeRoomCode,
  sanitizeText,
  sanitizeEmail,
  isValidEmail,
  emitQueueUpdates,
  emitAudienceCount,
  broadcastActiveSpeaker,
  clearActiveSpeaker,
  clearSpeakerReconnectTimer,
} = require('./roomHelpers');

const RAISE_HAND_COOLDOWN_MS = 2000;

function registerAudienceHandlers(io, socket) {
  // Audience member joins an existing room (supports optional PIN + capacity + ban checks)
  socket.on('join-room', async ({ roomCode: rawCode, name: rawName, email: rawEmail, passcode, clientId: rawClientId } = {}) => {
    const roomCode = normalizeRoomCode(rawCode);
    const name = sanitizeText(rawName, 40);
    const email = sanitizeEmail(rawEmail);
    const clientId = sanitizeText(rawClientId, 64) || socket.id;

    if (!roomCode) {
      socket.emit('join-error', { message: 'Room code is required.' });
      return;
    }

    const room = await roomStore.getRoom(roomCode);
    if (!room) {
      socket.emit('join-error', { message: 'Room is not live right now. Ask the host to open the stage.' });
      return;
    }

    if (!name) {
      socket.emit('join-error', { message: 'Please enter your name before joining.' });
      return;
    }

    if (!email || !isValidEmail(email)) {
      socket.emit('join-error', { message: 'Please enter a valid email address.' });
      return;
    }

    if (room.bannedClientIds.has(clientId)) {
      socket.emit('join-error', { message: 'You have been removed from this room by the host.' });
      return;
    }

    if (room.connectedAudience.size >= room.maxAudience && !room.connectedAudience.has(socket.id)) {
      socket.emit('join-error', {
        message: `This room has reached its capacity limit (${room.maxAudience} attendees).`,
      });
      return;
    }

    if (room.hasPasscode) {
      const ok = await eventService.verifyEventPasscode(
        { has_passcode: true, passcode_hash: room.passcodeHash },
        passcode
      );
      if (!ok) {
        socket.emit('join-error', {
          message: passcode ? 'Incorrect room PIN. Please try again.' : 'This room requires a PIN to join.',
          requiresPasscode: true,
        });
        return;
      }
    }

    socket.join(roomCode);
    socket.data = { roomCode, role: 'audience', name, email, clientId };

    room.connectedAudience.set(socket.id, {
      socketId: socket.id,
      clientId,
      name,
      email,
      joinedAt: Date.now(),
    });

    room.metrics.totalJoins = (room.metrics.totalJoins || 0) + 1;
    room.metrics.peakAudience = Math.max(
      room.metrics.peakAudience || 0,
      room.connectedAudience.size
    );

    await roomStore.saveRoom(room);

    socket.emit('joined-room', {
      roomCode,
      eventTitle: room.title,
      name,
      email,
      activeSpeaker: room.activeSpeaker
        ? {
            name: room.activeSpeaker.name,
            topic: room.activeSpeaker.topic,
            isTalking: room.activeSpeaker.isTalking,
          }
        : null,
      queue: room.queue.map((item) => ({
        socketId: item.socketId,
        name: item.name,
        topic: item.topic,
        upvotes: item.upvotes || 0,
        requestedAt: item.requestedAt,
      })),
    });

    emitAudienceCount(io, room);

    // Auto-restore speaker floor if they reconnected within 20s grace window
    const pending = room.pendingSpeakerReconnect;
    if (
      pending &&
      pending.clientId === clientId &&
      pending.expiresAt > Date.now() &&
      !room.activeSpeaker
    ) {
      clearSpeakerReconnectTimer(roomCode);
      room.pendingSpeakerReconnect = null;
      const elapsedSec = Math.floor((Date.now() - (pending.approvedAt || Date.now())) / 1000);
      const remainingLimit =
        room.speakerTimeLimitSec > 0
          ? Math.max(5, room.speakerTimeLimitSec - elapsedSec)
          : 0;

      room.activeSpeaker = {
        socketId: socket.id,
        clientId,
        name,
        email,
        topic: pending.topic,
        isTalking: false,
        approvedAt: pending.approvedAt || Date.now(),
        waitSeconds: pending.waitSeconds || 0,
      };
      await roomStore.saveRoom(room);

      socket.emit('mic-approved', {
        roomCode,
        hostSocketId: room.hostSocketId,
        name,
        topic: pending.topic,
        timeLimitSec: remainingLimit,
        reconnected: true,
      });
      broadcastActiveSpeaker(io, room);
    }
  });

  socket.on('raise-hand', async ({ roomCode: rawCode, name: rawName, topic: rawTopic } = {}) => {
    const now = Date.now();
    if (socket.data?.lastRaiseAt && now - socket.data.lastRaiseAt < RAISE_HAND_COOLDOWN_MS) {
      socket.emit('action-error', { message: 'Please wait a moment before raising your hand again.' });
      return;
    }

    const roomCode = normalizeRoomCode(rawCode || socket.data?.roomCode);
    const room = await roomStore.getRoom(roomCode);
    if (!room) {
      socket.emit('action-error', { message: 'This room is no longer active.' });
      return;
    }

    if (room.activeSpeaker && room.activeSpeaker.socketId === socket.id) {
      return;
    }

    const existingIdx = room.queue.findIndex((item) => item.socketId === socket.id);
    if (existingIdx !== -1) {
      socket.emit('queue-position', {
        position: existingIdx + 1,
        total: room.queue.length,
      });
      return;
    }

    socket.data.lastRaiseAt = now;
    const member = room.connectedAudience.get(socket.id);
    const name = sanitizeText(rawName, 40) || member?.name || socket.data?.name || 'Audience Member';
    const email = member?.email || socket.data?.email || '';
    const topic = sanitizeText(rawTopic, 100) || 'General question';

    room.queue.push({
      socketId: socket.id,
      clientId: member?.clientId || socket.data?.clientId || socket.id,
      name,
      email,
      topic,
      requestedAt: now,
      priority: 0,
      upvotes: 0,
      upvotedBy: [],
    });
    room.metrics.totalQuestions = (room.metrics.totalQuestions || 0) + 1;

    await roomStore.saveRoom(room);
    emitQueueUpdates(io, room);
  });

  // Crowd Q&A upvoting (1 vote per attendee clientId)
  socket.on('upvote-question', async ({ roomCode: rawCode, targetSocketId } = {}) => {
    const roomCode = normalizeRoomCode(rawCode || socket.data?.roomCode);
    const room = await roomStore.getRoom(roomCode);
    if (!room || !targetSocketId) return;

    const member = room.connectedAudience.get(socket.id);
    if (!member) return;

    const item = room.queue.find((q) => q.socketId === targetSocketId);
    if (!item) return;

    const voterId = member.clientId || socket.id;
    if (!Array.isArray(item.upvotedBy)) item.upvotedBy = [];

    const existingIdx = item.upvotedBy.indexOf(voterId);
    if (existingIdx === -1) {
      item.upvotedBy.push(voterId);
    } else {
      item.upvotedBy.splice(existingIdx, 1);
    }
    item.upvotes = item.upvotedBy.length;

    await roomStore.saveRoom(room);
    emitQueueUpdates(io, room);
  });

  socket.on('lower-hand', async ({ roomCode: rawCode } = {}) => {
    const roomCode = normalizeRoomCode(rawCode || socket.data?.roomCode);
    const room = await roomStore.getRoom(roomCode);
    if (!room) return;

    const prevLen = room.queue.length;
    room.queue = room.queue.filter((item) => item.socketId !== socket.id);

    if (room.queue.length !== prevLen) {
      await roomStore.saveRoom(room);
      socket.emit('queue-position', { position: 0, total: room.queue.length });
      emitQueueUpdates(io, room);
    }
  });

  socket.on('speaker-release-mic', async ({ roomCode: rawCode } = {}) => {
    const roomCode = normalizeRoomCode(rawCode || socket.data?.roomCode);
    const room = await roomStore.getRoom(roomCode);
    if (!room || !room.activeSpeaker || room.activeSpeaker.socketId !== socket.id) return;

    await clearActiveSpeaker(io, room, 'You released the microphone.', 'completed');
  });
}

module.exports = { registerAudienceHandlers };
