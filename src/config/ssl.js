const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const CERTS_DIR = path.resolve(process.cwd(), 'certs');
const KEY_PATH = path.join(CERTS_DIR, 'local-key.pem');
const CERT_PATH = path.join(CERTS_DIR, 'local-cert.pem');
const SAN_RECORD_PATH = path.join(CERTS_DIR, 'san-list.txt');

function getLanIps() {
  const interfaces = os.networkInterfaces();
  const preferred = [];
  const other = [];

  Object.entries(interfaces).forEach(([name, addrs]) => {
    if (!Array.isArray(addrs)) return;
    addrs.forEach((addr) => {
      if (addr.family === 'IPv4' && !addr.internal) {
        if (/^(en0|en1|wlan|wi-fi)/i.test(name)) {
          preferred.push(addr.address);
        } else {
          other.push(addr.address);
        }
      }
    });
  });

  return Array.from(new Set([...preferred, ...other]));
}

function getPrimaryLanIp() {
  const ips = getLanIps();
  return ips[0] || '127.0.0.1';
}

function ensureLocalCert() {
  if (!fs.existsSync(CERTS_DIR)) {
    fs.mkdirSync(CERTS_DIR, { recursive: true });
  }

  const lanIps = getLanIps();
  const sanEntries = [
    'DNS:localhost',
    'IP:127.0.0.1',
    ...lanIps.map((ip) => `IP:${ip}`),
  ];
  const sanString = sanEntries.join(',');

  const existingSan = fs.existsSync(SAN_RECORD_PATH)
    ? fs.readFileSync(SAN_RECORD_PATH, 'utf8').trim()
    : '';

  if (
    !fs.existsSync(KEY_PATH) ||
    !fs.existsSync(CERT_PATH) ||
    existingSan !== sanString
  ) {
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-sha256',
        '-days',
        '365',
        '-nodes',
        '-keyout',
        KEY_PATH,
        '-out',
        CERT_PATH,
        '-subj',
        '/CN=PocketMic-Local-Stage',
        '-addext',
        `subjectAltName=${sanString}`,
      ],
      { stdio: 'pipe' }
    );
    fs.writeFileSync(SAN_RECORD_PATH, sanString, 'utf8');
  }

  return {
    key: fs.readFileSync(KEY_PATH),
    cert: fs.readFileSync(CERT_PATH),
    lanIps,
    primaryLanIp: lanIps[0] || '127.0.0.1',
  };
}

module.exports = {
  getLanIps,
  getPrimaryLanIp,
  ensureLocalCert,
};
