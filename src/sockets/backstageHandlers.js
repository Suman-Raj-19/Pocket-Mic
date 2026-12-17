const roomStore = require('../services/roomStore');
const {
  normalizeRoomCode,
  sanitizeText,
  emitBackstageListeners,
  broadcastActiveSpeaker,
  clearActiveSpeaker,
} = require('./roomHelpers');

function registerBackstageHandlers(io, socket) {
  // Backstage / Moderator team member joins listen-only monitor stream (max 10 per room)
  socket.on('join-backstage', async ({ roomCode: rawCode, listenerKey: rawKey, name: rawName } = {}) => {
    const roomCode = normalizeRoomCode(rawCode);
    const listenerKey = typeof rawKey === 'string' ? rawKey.trim().toUpperCase() : '';
    const name = sanitizeText(rawName, 40) || 'Backstage Team';

    if (!roomCode) {
      socket.emit('backstage-error', { message: 'Room code is required.' });
      return;
    }

    const room = await roomStore.getRoom(roomCode);
    if (!room) {
      socket.emit('backstage-error', { message: 'Room is not live right now. Ask the host to open the stage.' });
      return;
    }

    if (!listenerKey || listenerKey !== room.listenerKey) {
      socket.emit('backstage-error', { message: 'Invalid Backstage Access Key.' });
      return;
    }

    if (!room.backstageListeners) {
      room.backstageListeners = new Map();
    }

    const max = room.maxBackstageListeners || roomStore.MAX_BACKSTAGE_LISTENERS;
    if (room.backstageListeners.size >= max && !room.backstageListeners.has(socket.id)) {
      socket.emit('backstage-error', {
        message: `Backstage listener limit reached (${max}/${max}).`,
      });
      return;
    }

    socket.join(roomCode);
    socket.join(`${roomCode}:backstage`);
    socket.data = { roomCode, role: 'backstage', name };

    room.backstageListeners.set(socket.id, {
      socketId: socket.id,
      name,
      joinedAt: Date.now(),
    });
    await roomStore.saveRoom(room);

    const listeners = Array.from((room.backstageListeners || new Map()).values());
    socket.emit('joined-backstage', {
      roomCode,
      eventTitle: room.title,
      name,
      activeSpeaker: room.activeSpeaker
        ? {
            name: room.activeSpeaker.name,
            topic: room.activeSpeaker.topic,
            isTalking: room.activeSpeaker.isTalking,
            isBackstage: Boolean(room.activeSpeaker.isBackstage),
          }
        : null,
      queue: room.queue || [],
      count: listeners.length,
      max,
    });

    emitBackstageListeners(io, room);

    io.to(room.hostSocketId).emit('backstage-listener-joined', {
      listenerSocketId: socket.id,
      name,
    });
  });

  // WebRTC Signaling: Offer (Host -> specific Backstage Listener)
  socket.on('backstage-webrtc-offer', async ({ roomCode: rawCode, targetSocketId, offer } = {}) => {
    const roomCode = normalizeRoomCode(rawCode || socket.data?.roomCode);
    const room = await roomStore.getRoom(roomCode);
    if (!room || room.hostSocketId !== socket.id || !targetSocketId || !offer) return;

    io.to(targetSocketId).emit('backstage-webrtc-offer', {
      fromSocketId: socket.id,
      offer,
    });
  });

  // WebRTC Signaling: Answer (Backstage Listener -> Host)
  socket.on('backstage-webrtc-answer', async ({ roomCode: rawCode, answer } = {}) => {
    const roomCode = normalizeRoomCode(rawCode || socket.data?.roomCode);
    const room = await roomStore.getRoom(roomCode);
    if (!room || !room.backstageListeners?.has(socket.id) || !answer) return;

    io.to(room.hostSocketId).emit('backstage-webrtc-answer', {
      fromSocketId: socket.id,
      answer,
    });
  });

  // WebRTC Signaling: ICE Candidate relay between Host and Backstage Listener
  socket.on('backstage-ice-candidate', async ({ roomCode: rawCode, targetSocketId, candidate } = {}) => {
    const roomCode = normalizeRoomCode(rawCode || socket.data?.roomCode);
    const room = await roomStore.getRoom(roomCode);
    if (!room || !candidate) return;

    if (socket.id === room.hostSocketId && targetSocketId) {
      io.to(targetSocketId).emit('backstage-ice-candidate', {
        fromSocketId: socket.id,
        candidate,
      });
    } else if (room.backstageListeners?.has(socket.id)) {
      io.to(room.hostSocketId).emit('backstage-ice-candidate', {
        fromSocketId: socket.id,
        candidate,
      });
    }
  });

  // Walkie-Talkie half-duplex Push-to-Talk floor claim for backstage team members
  socket.on('backstage-claim-floor', async ({ roomCode: rawCode } = {}) => {
    const roomCode = normalizeRoomCode(rawCode || socket.data?.roomCode);
    const room = await roomStore.getRoom(roomCode);
    if (!room || !room.backstageListeners?.has(socket.id)) return;

    if (room.activeSpeaker && room.activeSpeaker.socketId !== socket.id) {
      socket.emit('backstage-floor-busy', {
        speakerName: room.activeSpeaker.name,
      });
      return;
    }

    const listener = room.backstageListeners.get(socket.id);
    room.activeSpeaker = {
      socketId: socket.id,
      clientId: socket.id,
      name: listener?.name || socket.data?.name || 'Team Member',
      topic: 'Walkie-Talkie',
      isTalking: true,
      isBackstage: true,
      approvedAt: Date.now(),
    };
    await roomStore.saveRoom(room);

    socket.emit('backstage-floor-granted', { roomCode });
    broadcastActiveSpeaker(io, room);
  });

  socket.on('backstage-release-floor', async ({ roomCode: rawCode } = {}) => {
    const roomCode = normalizeRoomCode(rawCode || socket.data?.roomCode);
    const room = await roomStore.getRoom(roomCode);
    if (!room || !room.activeSpeaker || room.activeSpeaker.socketId !== socket.id) return;

    await clearActiveSpeaker(io, room, 'Walkie-Talkie channel free.', 'completed');
  });
}

module.exports = { registerBackstageHandlers };
