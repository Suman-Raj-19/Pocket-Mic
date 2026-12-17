const roomStore = require('../services/roomStore');
const { normalizeRoomCode } = require('./roomHelpers');

function registerWebRtcHandlers(io, socket) {
  socket.on('webrtc-offer', async ({ roomCode: rawCode, offer } = {}) => {
    const roomCode = normalizeRoomCode(rawCode || socket.data?.roomCode);
    const room = await roomStore.getRoom(roomCode);
    if (!room || !room.activeSpeaker || room.activeSpeaker.socketId !== socket.id) return;

    io.to(room.hostSocketId).emit('webrtc-offer', {
      fromSocketId: socket.id,
      offer,
    });
  });

  socket.on('webrtc-answer', async ({ roomCode: rawCode, targetSocketId, answer } = {}) => {
    const roomCode = normalizeRoomCode(rawCode);
    const room = await roomStore.getRoom(roomCode);
    if (!room || room.hostSocketId !== socket.id) return;

    const recipient = targetSocketId || room.activeSpeaker?.socketId;
    if (!recipient) return;

    io.to(recipient).emit('webrtc-answer', {
      fromSocketId: socket.id,
      answer,
    });
  });

  socket.on('webrtc-ice-candidate', async ({ roomCode: rawCode, targetSocketId, candidate } = {}) => {
    const roomCode = normalizeRoomCode(rawCode || socket.data?.roomCode);
    const room = await roomStore.getRoom(roomCode);
    if (!room || !candidate) return;

    if (socket.id === room.hostSocketId) {
      const recipient = targetSocketId || room.activeSpeaker?.socketId;
      if (recipient) {
        io.to(recipient).emit('webrtc-ice-candidate', {
          fromSocketId: socket.id,
          candidate,
        });
      }
    } else if (room.activeSpeaker && room.activeSpeaker.socketId === socket.id) {
      io.to(room.hostSocketId).emit('webrtc-ice-candidate', {
        fromSocketId: socket.id,
        candidate,
      });
    }
  });

  socket.on('speaker-ptt-status', async ({ roomCode: rawCode, isTalking } = {}) => {
    const roomCode = normalizeRoomCode(rawCode || socket.data?.roomCode);
    const room = await roomStore.getRoom(roomCode);
    if (!room || !room.activeSpeaker || room.activeSpeaker.socketId !== socket.id) return;

    room.activeSpeaker.isTalking = Boolean(isTalking);
    await roomStore.saveRoom(room);

    io.to(room.hostSocketId).emit('speaker-ptt-status', {
      socketId: socket.id,
      isTalking: room.activeSpeaker.isTalking,
    });
    io.to(`${room.roomCode}:backstage`).emit('speaker-ptt-status', {
      isTalking: room.activeSpeaker.isTalking,
    });
    io.to(`${room.roomCode}:moderator`).emit('speaker-ptt-status', {
      socketId: socket.id,
      isTalking: room.activeSpeaker.isTalking,
    });
    io.to(`${room.roomCode}:stage`).emit('speaker-ptt-status', {
      isTalking: room.activeSpeaker.isTalking,
    });
  });

  // Host Talkback (2-way walkie-talkie status broadcast)
  socket.on('host-ptt-status', async ({ roomCode: rawCode, isTalking } = {}) => {
    const roomCode = normalizeRoomCode(rawCode || socket.data?.roomCode);
    const room = await roomStore.getRoom(roomCode);
    if (!room || room.hostSocketId !== socket.id) return;

    io.to(roomCode).emit('host-ptt-status', {
      isTalking: Boolean(isTalking),
    });
  });
}

module.exports = { registerWebRtcHandlers };
