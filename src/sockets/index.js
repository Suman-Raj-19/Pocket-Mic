const roomStore = require('../services/roomStore');
const { registerHostHandlers, scheduleHostGraceTimeout } = require('./hostHandlers');
const { registerAudienceHandlers } = require('./audienceHandlers');
const { registerWebRtcHandlers } = require('./webrtcHandlers');
const { registerBackstageHandlers } = require('./backstageHandlers');
const { registerModeratorHandlers } = require('./moderatorHandlers');
const {
  emitAudienceCount,
  emitBackstageListeners,
  emitModerators,
  emitQueueUpdates,
  clearActiveSpeaker,
  clearSpeakerReconnectTimer,
  speakerReconnectTimers,
} = require('./roomHelpers');

function attachSocketHandlers(io) {
  io.on('connection', (socket) => {
    registerHostHandlers(io, socket);
    registerAudienceHandlers(io, socket);
    registerWebRtcHandlers(io, socket);
    registerBackstageHandlers(io, socket);
    registerModeratorHandlers(io, socket);

    socket.on('disconnect', async () => {
      const roomCode = socket.data?.roomCode;
      if (!roomCode) return;

      const room = await roomStore.getRoom(roomCode);
      if (!room) return;

      if (socket.id === room.hostSocketId) {
        room.hostDisconnectedAt = Date.now();
        await roomStore.saveRoom(room);
        io.to(roomCode).emit('host-reconnecting', {
          message: 'Host connection interrupted. Reconnecting...',
        });
        scheduleHostGraceTimeout(io, room);
        return;
      }

      if (socket.data?.role === 'stage') {
        return;
      }

      if (socket.data?.role === 'moderator') {
        if (room.moderators?.delete(socket.id)) {
          await roomStore.saveRoom(room);
          emitModerators(io, room);
        }
        return;
      }

      if (socket.data?.role === 'backstage') {
        const deleted = room.backstageListeners?.delete(socket.id);
        if (room.activeSpeaker && room.activeSpeaker.socketId === socket.id) {
          await clearActiveSpeaker(io, room, 'Speaker disconnected.', 'completed');
        } else if (deleted) {
          await roomStore.saveRoom(room);
        }
        if (deleted) {
          io.to(room.hostSocketId).emit('backstage-listener-left', {
            listenerSocketId: socket.id,
          });
          emitBackstageListeners(io, room);
        }
        return;
      }

      room.connectedAudience.delete(socket.id);
      const prevQueueLen = room.queue.length;
      room.queue = room.queue.filter((item) => item.socketId !== socket.id);

      if (room.activeSpeaker && room.activeSpeaker.socketId === socket.id) {
        const droppedSpeaker = { ...room.activeSpeaker };
        room.pendingSpeakerReconnect = {
          clientId: droppedSpeaker.clientId,
          name: droppedSpeaker.name,
          email: droppedSpeaker.email || '',
          topic: droppedSpeaker.topic,
          approvedAt: droppedSpeaker.approvedAt,
          waitSeconds: droppedSpeaker.waitSeconds || 0,
          expiresAt: Date.now() + 20000,
        };
        await clearActiveSpeaker(io, room, 'Connection lost — reconnect within 20s to resume.', 'completed');

        clearSpeakerReconnectTimer(roomCode);
        const timer = setTimeout(async () => {
          const latest = await roomStore.getRoom(roomCode);
          if (latest && latest.pendingSpeakerReconnect?.clientId === droppedSpeaker.clientId) {
            latest.pendingSpeakerReconnect = null;
            await roomStore.saveRoom(latest);
          }
          speakerReconnectTimers.delete(roomCode);
        }, 20000);
        speakerReconnectTimers.set(roomCode, timer);
      } else {
        await roomStore.saveRoom(room);
      }

      emitAudienceCount(io, room);
      if (room.queue.length !== prevQueueLen) {
        emitQueueUpdates(io, room);
      }
    });
  });
}

module.exports = { attachSocketHandlers };
