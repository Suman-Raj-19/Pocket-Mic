const { env } = require('../config/env');
const roomStore = require('../services/roomStore');
const eventService = require('../services/eventService');
const { resolveUserFromToken } = require('../middleware/auth');
const {
  hostDisconnectTimers,
  speakerTimers,
  normalizeRoomCode,
  clearHostDisconnectTimer,
  clearSpeakerTimer,
  emitQueueUpdates,
  emitBackstageListeners,
  emitModerators,
  emitAudienceCount,
  broadcastActiveSpeaker,
  clearActiveSpeaker,
  terminateRoom,
} = require('./roomHelpers');

const HOST_GRACE_PERIOD_MS = 60 * 1000;

function isAuthorizedModerator(room, socketId) {
  if (!room || !socketId) return false;
  return room.hostSocketId === socketId || Boolean(room.moderators?.has(socketId));
}

function registerHostHandlers(io, socket) {
  // Host starts a room (linked to a persistent eventId or ad-hoc) or rejoins an active one
  socket.on('create-room', async ({ eventId, accessToken, hostToken, roomCode: requestedCode } = {}) => {
    try {
      // Check if host is reconnecting to an existing live room
      if (requestedCode && hostToken) {
        const existingRoom = await roomStore.getRoom(normalizeRoomCode(requestedCode));
        if (existingRoom && existingRoom.hostToken === hostToken) {
          clearHostDisconnectTimer(existingRoom.roomCode);
          existingRoom.hostSocketId = socket.id;
          existingRoom.hostDisconnectedAt = null;
          await roomStore.saveRoom(existingRoom);

          socket.join(existingRoom.roomCode);
          socket.data = { roomCode: existingRoom.roomCode, role: 'host' };

          socket.emit('room-created', {
            roomCode: existingRoom.roomCode,
            hostToken: existingRoom.hostToken,
            listenerKey: existingRoom.listenerKey,
            moderatorKey: existingRoom.moderatorKey,
            maxBackstageListeners: existingRoom.maxBackstageListeners || 10,
            eventId: existingRoom.eventId,
            title: existingRoom.title,
            maxAudience: existingRoom.maxAudience,
            speakerTimeLimitSec: existingRoom.speakerTimeLimitSec,
            hasPasscode: existingRoom.hasPasscode,
            reconnected: true,
          });

          emitAudienceCount(io, existingRoom);
          emitBackstageListeners(io, existingRoom);
          emitModerators(io, existingRoom);
          emitQueueUpdates(io, existingRoom);
          broadcastActiveSpeaker(io, existingRoom);
          io.to(existingRoom.roomCode).emit('host-reconnected');
          // Re-trigger WebRTC offers for connected backstage listeners after host reconnect
          Array.from((existingRoom.backstageListeners || new Map()).values()).forEach((listener) => {
            io.to(existingRoom.hostSocketId).emit('backstage-listener-joined', {
              listenerSocketId: listener.socketId,
              name: listener.name,
            });
          });
          return;
        }
      }

      let roomConfig = {
        roomCode: roomStore.generateRoomCode(6),
        hostSocketId: socket.id,
        title: 'Quick Stage Session',
        maxAudience: 200,
        speakerTimeLimitSec: 0,
      };

      if (eventId) {
        const user = await resolveUserFromToken(accessToken);
        if (!user) {
          socket.emit('host-error', { message: 'Authentication required to launch this event.' });
          return;
        }
        if (!user.isApproved) {
          socket.emit('host-error', {
            message: user.isExpired
              ? 'Organizer access pass expired. Contact admin to renew.'
              : 'Account pending founder approval.',
          });
          return;
        }

        const event = await eventService.getEventById(eventId, user.id);
        if (!event) {
          socket.emit('host-error', { message: 'Event not found or access denied.' });
          return;
        }
        if (event.is_disabled) {
          socket.emit('host-error', { message: 'This event has been suspended by the platform admin.' });
          return;
        }

        // If this event's room is already live under the same owner, take over gracefully
        const alreadyLive = await roomStore.getRoom(event.room_code);
        if (alreadyLive && alreadyLive.ownerId === user.id) {
          clearHostDisconnectTimer(alreadyLive.roomCode);
          alreadyLive.hostSocketId = socket.id;
          alreadyLive.hostDisconnectedAt = null;
          await roomStore.saveRoom(alreadyLive);

          socket.join(alreadyLive.roomCode);
          socket.data = { roomCode: alreadyLive.roomCode, role: 'host' };

          socket.emit('room-created', {
            roomCode: alreadyLive.roomCode,
            hostToken: alreadyLive.hostToken,
            listenerKey: alreadyLive.listenerKey,
            moderatorKey: alreadyLive.moderatorKey,
            maxBackstageListeners: alreadyLive.maxBackstageListeners || 10,
            eventId: alreadyLive.eventId,
            title: alreadyLive.title,
            maxAudience: alreadyLive.maxAudience,
            speakerTimeLimitSec: alreadyLive.speakerTimeLimitSec,
            hasPasscode: alreadyLive.hasPasscode,
            reconnected: true,
          });

          emitAudienceCount(io, alreadyLive);
          emitBackstageListeners(io, alreadyLive);
          emitModerators(io, alreadyLive);
          emitQueueUpdates(io, alreadyLive);
          broadcastActiveSpeaker(io, alreadyLive);
          Array.from((alreadyLive.backstageListeners || new Map()).values()).forEach((listener) => {
            io.to(alreadyLive.hostSocketId).emit('backstage-listener-joined', {
              listenerSocketId: listener.socketId,
              name: listener.name,
            });
          });
          return;
        }

        const sessionId = await eventService.startSession(event.id);
        roomConfig = {
          roomCode: event.room_code,
          hostSocketId: socket.id,
          eventId: event.id,
          sessionId,
          ownerId: user.id,
          title: event.title,
          maxAudience: event.max_audience || 200,
          speakerTimeLimitSec: event.speaker_time_limit_sec || 0,
          passcodeHash: event.passcode_hash || null,
        };
      } else if (env.isSupabaseConfigured) {
        // Lock Quick Stage Room in Cloud Mode: only approved organizers can open rooms
        const user = await resolveUserFromToken(accessToken);
        if (!user) {
          socket.emit('host-error', {
            message: 'Sign in required to open a stage room.',
            code: 'AUTH_REQUIRED',
          });
          return;
        }
        if (!user.isApproved) {
          socket.emit('host-error', {
            message: user.isExpired
              ? 'Your access pass has expired. Contact the PocketMic admin.'
              : 'Your account is pending founder approval.',
            code: 'APPROVAL_REQUIRED',
          });
          return;
        }
        roomConfig.ownerId = user.id;
      }

      const room = roomStore.createRoomObject(roomConfig);
      await roomStore.saveRoom(room);

      socket.join(room.roomCode);
      socket.data = { roomCode: room.roomCode, role: 'host' };

      socket.emit('room-created', {
        roomCode: room.roomCode,
        hostToken: room.hostToken,
        listenerKey: room.listenerKey,
        moderatorKey: room.moderatorKey,
        maxBackstageListeners: room.maxBackstageListeners || 10,
        eventId: room.eventId,
        title: room.title,
        maxAudience: room.maxAudience,
        speakerTimeLimitSec: room.speakerTimeLimitSec,
        hasPasscode: room.hasPasscode,
        reconnected: false,
      });
    } catch (err) {
      console.error('[HostSocket] create-room error:', err);
      socket.emit('host-error', { message: 'Failed to initialize room.' });
    }
  });

  // Host or Co-Host Moderator approves a speaker
  socket.on('host-approve-speaker', async ({ roomCode: rawCode, targetSocketId } = {}) => {
    const roomCode = normalizeRoomCode(rawCode);
    const room = await roomStore.getRoom(roomCode);
    if (!isAuthorizedModerator(room, socket.id)) return;

    const member = room.connectedAudience.get(targetSocketId);
    if (!member) {
      emitQueueUpdates(io, room);
      return;
    }

    if (room.activeSpeaker && room.activeSpeaker.socketId !== targetSocketId) {
      await clearActiveSpeaker(io, room, 'Another speaker was given the floor.', 'completed');
    }

    const queueEntry = room.queue.find((item) => item.socketId === targetSocketId);
    room.queue = room.queue.filter((item) => item.socketId !== targetSocketId);

    const topic = queueEntry?.topic || 'Live question';
    const waitSeconds = queueEntry?.requestedAt
      ? Math.max(0, Math.round((Date.now() - queueEntry.requestedAt) / 1000))
      : 0;

    room.activeSpeaker = {
      socketId: targetSocketId,
      clientId: member.clientId,
      name: member.name,
      email: member.email || queueEntry?.email || '',
      topic,
      isTalking: false,
      approvedAt: Date.now(),
      waitSeconds,
    };

    await roomStore.saveRoom(room);

    io.to(targetSocketId).emit('mic-approved', {
      roomCode,
      hostSocketId: room.hostSocketId,
      name: member.name,
      topic,
      timeLimitSec: room.speakerTimeLimitSec || 0,
    });

    emitQueueUpdates(io, room);
    broadcastActiveSpeaker(io, room);

    clearSpeakerTimer(roomCode);
    if (room.speakerTimeLimitSec > 0) {
      const timer = setTimeout(async () => {
        const latest = await roomStore.getRoom(roomCode);
        if (latest?.activeSpeaker?.socketId === targetSocketId) {
          await clearActiveSpeaker(
            io,
            latest,
            `Speaker time limit (${latest.speakerTimeLimitSec}s) reached.`,
            'completed'
          );
        }
      }, room.speakerTimeLimitSec * 1000);
      speakerTimers.set(roomCode, timer);
    }
  });

  socket.on('host-revoke-speaker', async ({ roomCode: rawCode } = {}) => {
    const roomCode = normalizeRoomCode(rawCode);
    const room = await roomStore.getRoom(roomCode);
    if (!isAuthorizedModerator(room, socket.id)) return;

    await clearActiveSpeaker(io, room, 'Host ended your microphone turn.', 'revoked');
  });

  socket.on('host-remove-from-queue', async ({ roomCode: rawCode, targetSocketId } = {}) => {
    const roomCode = normalizeRoomCode(rawCode);
    const room = await roomStore.getRoom(roomCode);
    if (!isAuthorizedModerator(room, socket.id)) return;

    const removed = room.queue.find((item) => item.socketId === targetSocketId);
    const prevLen = room.queue.length;
    room.queue = room.queue.filter((item) => item.socketId !== targetSocketId);

    if (room.queue.length !== prevLen) {
      await roomStore.saveRoom(room);
      io.to(targetSocketId).emit('hand-dismissed', {
        reason: 'Your request was dismissed by the host.',
      });
      emitQueueUpdates(io, room);

      if (removed && room.sessionId && room.eventId) {
        const waitSeconds = removed.requestedAt
          ? Math.max(0, Math.round((Date.now() - removed.requestedAt) / 1000))
          : 0;
        eventService.logQuestion({
          sessionId: room.sessionId,
          eventId: room.eventId,
          speakerName: removed.email ? `${removed.name} (${removed.email})` : removed.name,
          topic: removed.topic,
          status: 'dismissed',
          waitSeconds,
        });
      }
    }
  });

  socket.on('host-prioritize-speaker', async ({ roomCode: rawCode, targetSocketId } = {}) => {
    const roomCode = normalizeRoomCode(rawCode);
    const room = await roomStore.getRoom(roomCode);
    if (!isAuthorizedModerator(room, socket.id)) return;

    const index = room.queue.findIndex((item) => item.socketId === targetSocketId);
    if (index > 0) {
      const [item] = room.queue.splice(index, 1);
      item.priority = (item.priority || 0) + 1;
      room.queue.unshift(item);
      await roomStore.saveRoom(room);
      emitQueueUpdates(io, room);
    }
  });

  // Ban / kick an audience member from the room
  socket.on('host-ban-audience', async ({ roomCode: rawCode, targetSocketId } = {}) => {
    const roomCode = normalizeRoomCode(rawCode);
    const room = await roomStore.getRoom(roomCode);
    if (!isAuthorizedModerator(room, socket.id)) return;

    const member = room.connectedAudience.get(targetSocketId);
    if (member?.clientId) {
      room.bannedClientIds.add(member.clientId);
    }
    room.connectedAudience.delete(targetSocketId);
    room.queue = room.queue.filter((item) => item.socketId !== targetSocketId);

    if (room.activeSpeaker?.socketId === targetSocketId) {
      await clearActiveSpeaker(io, room, 'You were removed from the room by the host.', 'revoked');
    } else {
      await roomStore.saveRoom(room);
    }

    io.to(targetSocketId).emit('room-ended', {
      message: 'You were removed from this session by the host.',
    });

    emitAudienceCount(io, room);
    emitQueueUpdates(io, room);
  });

  socket.on('host-kick-backstage', async ({ roomCode: rawCode, targetSocketId } = {}) => {
    const roomCode = normalizeRoomCode(rawCode);
    const room = await roomStore.getRoom(roomCode);
    if (!room || room.hostSocketId !== socket.id || !targetSocketId) return;

    if (room.backstageListeners?.delete(targetSocketId)) {
      await roomStore.saveRoom(room);
      io.to(targetSocketId).emit('room-ended', {
        message: 'You were disconnected from the backstage stream by the host.',
      });
      io.to(room.hostSocketId).emit('backstage-listener-left', {
        listenerSocketId: targetSocketId,
      });
      emitBackstageListeners(io, room);
    }
  });

  socket.on('host-kick-moderator', async ({ roomCode: rawCode, targetSocketId } = {}) => {
    const roomCode = normalizeRoomCode(rawCode);
    const room = await roomStore.getRoom(roomCode);
    if (!room || room.hostSocketId !== socket.id || !targetSocketId) return;

    if (room.moderators?.delete(targetSocketId)) {
      await roomStore.saveRoom(room);
      io.to(targetSocketId).emit('room-ended', {
        message: 'You were removed as a co-host moderator by the host.',
      });
      emitModerators(io, room);
    }
  });

  socket.on('host-end-room', async ({ roomCode: rawCode } = {}) => {
    const roomCode = normalizeRoomCode(rawCode || socket.data?.roomCode);
    const room = await roomStore.getRoom(roomCode);
    if (!room || room.hostSocketId !== socket.id) return;

    await terminateRoom(io, roomCode, 'The host ended this session.');
  });
}

function scheduleHostGraceTimeout(io, room) {
  clearHostDisconnectTimer(room.roomCode);
  const timer = setTimeout(async () => {
    const current = await roomStore.getRoom(room.roomCode);
    if (current && current.hostDisconnectedAt) {
      await terminateRoom(io, room.roomCode, 'The host disconnected and the session ended.');
    }
  }, HOST_GRACE_PERIOD_MS);
  hostDisconnectTimers.set(room.roomCode, timer);
}

module.exports = {
  registerHostHandlers,
  scheduleHostGraceTimeout,
};
