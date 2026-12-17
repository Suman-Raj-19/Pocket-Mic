const roomStore = require('../services/roomStore');
const { registerHostHandlers, scheduleHostGraceTimeout } = require('./hostHandlers');
const { registerAudienceHandlers } = require('./audienceHandlers');
const { registerWebRtcHandlers } = require('./webrtcHandlers');
const {
  emitAudienceCount,
  emitQueueUpdates,
  clearActiveSpeaker,
} = require('./roomHelpers');

function attachSocketHandlers(io) {
  io.on('connection', (socket) => {
    registerHostHandlers(io, socket);
    registerAudienceHandlers(io, socket);
    registerWebRtcHandlers(io, socket);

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

      room.connectedAudience.delete(socket.id);
      const prevQueueLen = room.queue.length;
      room.queue = room.queue.filter((item) => item.socketId !== socket.id);

      if (room.activeSpeaker && room.activeSpeaker.socketId === socket.id) {
        await clearActiveSpeaker(io, room, 'Speaker disconnected.', 'completed');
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
