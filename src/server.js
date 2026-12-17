const path = require('path');
const http = require('http');
const https = require('https');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { Server } = require('socket.io');

const { env } = require('./config/env');
const { initRedis, closeRedis } = require('./config/redis');
const { ensureLocalCert, getPrimaryLanIp } = require('./config/ssl');
const { apiLimiter } = require('./middleware/rateLimit');
const { attachSocketHandlers } = require('./sockets');

const healthRoutes = require('./routes/health');
const authRoutes = require('./routes/auth');
const eventsRoutes = require('./routes/events');
const adminRoutes = require('./routes/admin');
const iceRoutes = require('./routes/ice');
const qrRoutes = require('./routes/qr');

const app = express();

let server;
let redirectServer = null;
let tlsInfo = null;

if (env.localHttps) {
  tlsInfo = ensureLocalCert();
  server = https.createServer({ key: tlsInfo.key, cert: tlsInfo.cert }, app);
} else {
  server = http.createServer(app);
}

const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
  },
});

app.set('trust proxy', 1);
app.set('io', io);

app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
  })
);
app.use(cors());
app.use(express.json({ limit: '1mb' }));

app.use(
  express.static(path.join(__dirname, '..', 'public'), {
    etag: true,
    lastModified: true,
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.html')) {
        res.setHeader('Cache-Control', 'no-cache');
      } else if (/\.(css|js|svg|png|json|woff2?)$/i.test(filePath)) {
        res.setHeader('Cache-Control', 'public, max-age=3600');
      }
    },
  })
);

app.use('/api', apiLimiter);
app.use('/api/health', healthRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/events', eventsRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/ice-config', iceRoutes);
app.use('/api/qr', qrRoutes);

attachSocketHandlers(io);

async function start() {
  await initRedis(io);

  if (env.localHttps) {
    server.listen(env.httpsPort, '0.0.0.0', () => {
      const lanIp = tlsInfo?.primaryLanIp || getPrimaryLanIp();
      console.log(
        `PocketMic Offline HTTPS server listening on:\n` +
          `  Local:   https://localhost:${env.httpsPort}\n` +
          `  LAN QR:  https://${lanIp}:${env.httpsPort}\n` +
          `  [mode=${env.isOfflineMode ? 'offline-local' : 'local-https'}]`
      );
    });

    // Optional HTTP -> HTTPS redirect helper on PORT (3000)
    redirectServer = http.createServer((req, res) => {
      const host = (req.headers.host || 'localhost').split(':')[0];
      res.writeHead(302, { Location: `https://${host}:${env.httpsPort}${req.url || '/'}` });
      res.end();
    });
    redirectServer.on('error', () => {
      // Ignore if port 3000 is already in use during offline HTTPS launch
    });
    redirectServer.listen(env.port, '0.0.0.0');
  } else {
    server.listen(env.port, () => {
      console.log(
        `PocketMic SaaS server listening on http://localhost:${env.port} ` +
          `[mode=${env.isSupabaseConfigured ? 'cloud' : 'local-dev'}]`
      );
    });
  }
}

function shutdown() {
  console.log('Shutting down PocketMic server...');
  if (redirectServer) {
    redirectServer.close(() => {});
  }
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
