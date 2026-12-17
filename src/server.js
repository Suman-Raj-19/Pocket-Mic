const path = require('path');
const http = require('http');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { Server } = require('socket.io');

const { env } = require('./config/env');
const { initRedis, closeRedis } = require('./config/redis');
const { apiLimiter } = require('./middleware/rateLimit');
const { attachSocketHandlers } = require('./sockets');

const healthRoutes = require('./routes/health');
const authRoutes = require('./routes/auth');
const eventsRoutes = require('./routes/events');
const iceRoutes = require('./routes/ice');
const qrRoutes = require('./routes/qr');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
  },
});

// Trust reverse proxy headers (Render / Cloudflare / Nginx)
app.set('trust proxy', 1);

// Security headers configured to allow Supabase CDN & WebRTC / inline QR data URLs
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
  })
);
app.use(cors());
app.use(express.json({ limit: '1mb' }));

// Static assets
app.use(express.static(path.join(__dirname, '..', 'public')));

// API Routes
app.use('/api', apiLimiter);
app.use('/api/health', healthRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/events', eventsRoutes);
app.use('/api/ice-config', iceRoutes);
app.use('/api/qr', qrRoutes);

attachSocketHandlers(io);

async function start() {
  await initRedis(io);

  server.listen(env.port, () => {
    console.log(
      `PocketMic SaaS server listening on http://localhost:${env.port} ` +
        `[mode=${env.isSupabaseConfigured ? 'cloud' : 'local-dev'}]`
    );
  });
}

function shutdown() {
  console.log('Shutting down PocketMic server...');
  server.close(async () => {
    await closeRedis();
    process.exit(0);
  });
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

if (require.main === module) {
  start();
}

module.exports = { app, server, io, start };
