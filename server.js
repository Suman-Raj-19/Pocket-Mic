const path = require('path');
const http = require('http');
const express = require('express');
const cors = require('cors');
const { Server } = require('socket.io');
const QRCode = require('qrcode');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
  },
});

const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

/**
 * In-memory room store.
 * roomCode -> {
 *   hostSocketId: string,
 *   connectedAudience: Map<string, { socketId: string, name: string, joinedAt: number }>,
 *   queue: Array<{ socketId: string, name: string, topic: string, requestedAt: number, priority: number }>,
 *   activeSpeaker: { socketId: string, name: string, topic: string, isTalking: boolean } | null
 * }
 */
const rooms = new Map();

const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateRoomCode(length = 6) {
  let code = '';
  for (let i = 0; i < length; i += 1) {
    code += ROOM_CODE_CHARS.charAt(Math.floor(Math.random() * ROOM_CODE_CHARS.length));
  }
  return rooms.has(code) ? generateRoomCode(length) : code;
}

function normalizeRoomCode(code) {
  return typeof code === 'string' ? code.trim().toUpperCase() : '';
}

function sanitizeText(value, maxLen = 80) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function emitQueueUpdates(roomCode, room) {
  io.to(room.hostSocketId).emit('queue-updated', {
    queue: room.queue,
  });

  room.queue.forEach((item, index) => {
    io.to(item.socketId).emit('queue-position', {
      position: index + 1,
      total: room.queue.length,
    });
  });
}

function emitAudienceCount(roomCode, room) {
  io.to(room.hostSocketId).emit('audience-updated', {
    count: room.connectedAudience.size,
  });
}

function broadcastActiveSpeaker(roomCode, room) {
  const hostPayload = room.activeSpeaker
    ? { ...room.activeSpeaker }
    : null;

  const publicPayload = room.activeSpeaker
    ? {
        name: room.activeSpeaker.name,
        topic: room.activeSpeaker.topic,
        isTalking: room.activeSpeaker.isTalking,
      }
    : null;

  io.to(room.hostSocketId).emit('active-speaker-changed', {
    activeSpeaker: hostPayload,
  });

  io.to(roomCode).emit('speaker-changed', {
    activeSpeaker: publicPayload,
  });
}

function clearActiveSpeaker(roomCode, room, reason = 'Microphone session ended.') {
  if (!room.activeSpeaker) return;
  const previous = room.activeSpeaker;
  room.activeSpeaker = null;
  io.to(previous.socketId).emit('mic-revoked', { reason });
  broadcastActiveSpeaker(roomCode, room);
}

/**
 * QR Code generation endpoint.
 * GET /api/qr?url=https://example.com/audience.html?room=ABC123
 */
app.get('/api/qr', async (req, res) => {
  const targetUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  if (!targetUrl || targetUrl.length > 2048) {
    return res.status(400).json({ error: 'A valid url query parameter is required.' });
  }

  try {
    const dataUrl = await QRCode.toDataURL(targetUrl, {
      width: 360,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#090d16',
        light: '#ffffff',
      },
    });
    return res.json({ dataUrl });
  } catch (err) {
    console.error('QR generation failed:', err);
    return res.status(500).json({ error: 'Failed to generate QR code.' });
  }
});

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', activeRooms: rooms.size });
});

io.on('connection', (socket) => {
  // Host creates a new auditorium room
  socket.on('create-room', () => {
    const roomCode = generateRoomCode(6);
    const room = {
      hostSocketId: socket.id,
      connectedAudience: new Map(),
      queue: [],
      activeSpeaker: null,
    };

    rooms.set(roomCode, room);
    socket.join(roomCode);
    socket.data = { roomCode, role: 'host' };

    socket.emit('room-created', { roomCode });
  });

  // Audience member joins an existing room
  socket.on('join-room', ({ roomCode: rawCode, name: rawName } = {}) => {
    const roomCode = normalizeRoomCode(rawCode);
    const name = sanitizeText(rawName, 40);

    if (!roomCode || !rooms.has(roomCode)) {
      socket.emit('join-error', { message: 'Room not found. Please check the 6-character code.' });
      return;
    }

    if (!name) {
      socket.emit('join-error', { message: 'Please enter your name before joining.' });
      return;
    }

    const room = rooms.get(roomCode);
    socket.join(roomCode);
    socket.data = { roomCode, role: 'audience', name };

    room.connectedAudience.set(socket.id, {
      socketId: socket.id,
      name,
      joinedAt: Date.now(),
    });

    socket.emit('joined-room', {
      roomCode,
      name,
      activeSpeaker: room.activeSpeaker
        ? {
            name: room.activeSpeaker.name,
            topic: room.activeSpeaker.topic,
            isTalking: room.activeSpeaker.isTalking,
          }
        : null,
    });

    emitAudienceCount(roomCode, room);
  });

  // Audience member raises hand to join the speaker queue
  socket.on('raise-hand', ({ roomCode: rawCode, name: rawName, topic: rawTopic } = {}) => {
    const roomCode = normalizeRoomCode(rawCode || socket.data?.roomCode);
    const room = rooms.get(roomCode);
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

    const member = room.connectedAudience.get(socket.id);
    const name = sanitizeText(rawName, 40) || member?.name || socket.data?.name || 'Audience Member';
    const topic = sanitizeText(rawTopic, 100) || 'General question';

    room.queue.push({
      socketId: socket.id,
      name,
      topic,
      requestedAt: Date.now(),
      priority: 0,
    });

    emitQueueUpdates(roomCode, room);
  });

  // Audience member cancels their hand-raise request
  socket.on('lower-hand', ({ roomCode: rawCode } = {}) => {
    const roomCode = normalizeRoomCode(rawCode || socket.data?.roomCode);
    const room = rooms.get(roomCode);
    if (!room) return;

    const prevLen = room.queue.length;
    room.queue = room.queue.filter((item) => item.socketId !== socket.id);

    if (room.queue.length !== prevLen) {
      socket.emit('queue-position', { position: 0, total: room.queue.length });
      emitQueueUpdates(roomCode, room);
    }
  });

  // Host approves a speaker (strict single-speaker enforcement)
  socket.on('host-approve-speaker', ({ roomCode: rawCode, targetSocketId } = {}) => {
    const roomCode = normalizeRoomCode(rawCode);
    const room = rooms.get(roomCode);
    if (!room || room.hostSocketId !== socket.id) return;

    const member = room.connectedAudience.get(targetSocketId);
    if (!member) {
      emitQueueUpdates(roomCode, room);
      return;
    }

    // Revoke previous active speaker before activating a new one
    if (room.activeSpeaker && room.activeSpeaker.socketId !== targetSocketId) {
      clearActiveSpeaker(roomCode, room, 'Another speaker was given the floor.');
    }

    const queueEntry = room.queue.find((item) => item.socketId === targetSocketId);
    room.queue = room.queue.filter((item) => item.socketId !== targetSocketId);

    const topic = queueEntry?.topic || 'Live question';
    room.activeSpeaker = {
      socketId: targetSocketId,
      name: member.name,
      topic,
      isTalking: false,
    };

    io.to(targetSocketId).emit('mic-approved', {
      roomCode,
      hostSocketId: room.hostSocketId,
      name: member.name,
      topic,
    });

    emitQueueUpdates(roomCode, room);
    broadcastActiveSpeaker(roomCode, room);
  });

  // Host revokes the current active speaker's mic
  socket.on('host-revoke-speaker', ({ roomCode: rawCode } = {}) => {
    const roomCode = normalizeRoomCode(rawCode);
    const room = rooms.get(roomCode);
    if (!room || room.hostSocketId !== socket.id) return;

    clearActiveSpeaker(roomCode, room, 'Host ended your microphone turn.');
  });

  // Active speaker voluntarily finishes and releases the mic
  socket.on('speaker-release-mic', ({ roomCode: rawCode } = {}) => {
    const roomCode = normalizeRoomCode(rawCode || socket.data?.roomCode);
    const room = rooms.get(roomCode);
    if (!room || !room.activeSpeaker || room.activeSpeaker.socketId !== socket.id) return;

    clearActiveSpeaker(roomCode, room, 'You released the microphone.');
  });

  // Host dismisses a request from the queue
  socket.on('host-remove-from-queue', ({ roomCode: rawCode, targetSocketId } = {}) => {
    const roomCode = normalizeRoomCode(rawCode);
    const room = rooms.get(roomCode);
    if (!room || room.hostSocketId !== socket.id) return;

    const prevLen = room.queue.length;
    room.queue = room.queue.filter((item) => item.socketId !== targetSocketId);

    if (room.queue.length !== prevLen) {
      io.to(targetSocketId).emit('hand-dismissed', {
        reason: 'Your request was dismissed by the host.',
      });
      emitQueueUpdates(roomCode, room);
    }
  });

  // Host moves a queued speaker to the top of the queue
  socket.on('host-prioritize-speaker', ({ roomCode: rawCode, targetSocketId } = {}) => {
    const roomCode = normalizeRoomCode(rawCode);
    const room = rooms.get(roomCode);
    if (!room || room.hostSocketId !== socket.id) return;

    const index = room.queue.findIndex((item) => item.socketId === targetSocketId);
    if (index > 0) {
      const [item] = room.queue.splice(index, 1);
      item.priority = (item.priority || 0) + 1;
      room.queue.unshift(item);
      emitQueueUpdates(roomCode, room);
    }
  });

  // WebRTC Signaling: Offer (Audience -> Host)
  socket.on('webrtc-offer', ({ roomCode: rawCode, offer } = {}) => {
    const roomCode = normalizeRoomCode(rawCode || socket.data?.roomCode);
    const room = rooms.get(roomCode);
    if (!room || !room.activeSpeaker || room.activeSpeaker.socketId !== socket.id) return;

    io.to(room.hostSocketId).emit('webrtc-offer', {
      fromSocketId: socket.id,
      offer,
    });
  });

  // WebRTC Signaling: Answer (Host -> Active Speaker)
  socket.on('webrtc-answer', ({ roomCode: rawCode, targetSocketId, answer } = {}) => {
    const roomCode = normalizeRoomCode(rawCode);
    const room = rooms.get(roomCode);
    if (!room || room.hostSocketId !== socket.id) return;

    const recipient = targetSocketId || room.activeSpeaker?.socketId;
    if (!recipient) return;

    io.to(recipient).emit('webrtc-answer', {
      fromSocketId: socket.id,
      answer,
    });
  });

  // WebRTC Signaling: ICE Candidate relay between Host and Active Speaker
  socket.on('webrtc-ice-candidate', ({ roomCode: rawCode, targetSocketId, candidate } = {}) => {
    const roomCode = normalizeRoomCode(rawCode || socket.data?.roomCode);
    const room = rooms.get(roomCode);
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

  // Push-to-Talk active/muted status indicator
  socket.on('speaker-ptt-status', ({ roomCode: rawCode, isTalking } = {}) => {
    const roomCode = normalizeRoomCode(rawCode || socket.data?.roomCode);
    const room = rooms.get(roomCode);
    if (!room || !room.activeSpeaker || room.activeSpeaker.socketId !== socket.id) return;

    room.activeSpeaker.isTalking = Boolean(isTalking);
    io.to(room.hostSocketId).emit('speaker-ptt-status', {
      socketId: socket.id,
      isTalking: room.activeSpeaker.isTalking,
    });
  });

  // Clean up on disconnect
  socket.on('disconnect', () => {
    const roomCode = socket.data?.roomCode;
    if (!roomCode || !rooms.has(roomCode)) return;

    const room = rooms.get(roomCode);

    if (socket.id === room.hostSocketId) {
      io.to(roomCode).emit('room-ended', {
        message: 'The host ended the session.',
      });
      rooms.delete(roomCode);
      return;
    }

    room.connectedAudience.delete(socket.id);

    const prevQueueLen = room.queue.length;
    room.queue = room.queue.filter((item) => item.socketId !== socket.id);

    if (room.activeSpeaker && room.activeSpeaker.socketId === socket.id) {
      room.activeSpeaker = null;
      broadcastActiveSpeaker(roomCode, room);
    }

    emitAudienceCount(roomCode, room);
    if (room.queue.length !== prevQueueLen) {
      emitQueueUpdates(roomCode, room);
    }
  });
});

server.listen(PORT, () => {
  console.log(`PocketMic server listening on http://localhost:${PORT}`);
});
