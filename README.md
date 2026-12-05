# PocketMic

Zero-install real-time wireless auditorium microphone built with **Node.js**, **Express**, **Socket.IO**, **WebRTC**, and the **Web Audio API**.

Audience members scan a QR code on their phones, raise their hand in a moderated queue, and stream low-latency audio directly to the host/stage laptop speakers through an Anti-Screech Web Audio DSP chain.

## Features

- **Zero-Install QR Join:** Server-side QR PNG generation (`/api/qr`) with customizable tunnel Base URL override.
- **Strict Single-Speaker Enforcement:** Only one audience microphone can be live at a time; approving a new speaker automatically revokes the previous speaker.
- **Web Audio Anti-Screech DSP:** Routes incoming WebRTC audio through `HighPass BiquadFilter (120 Hz)` → `DynamicsCompressorNode` → `GainNode (0–150%)` → `AnalyserNode` → stage speakers, with a live DSP bypass toggle.
- **60 FPS Stage Visualizer & Telemetry HUD:** Real-time spectrum + waveform canvas plus 1000 ms `getStats()` polling for Audio RTT, Bitrate, Packets Lost, and ICE state.
- **Mobile-First Push-to-Talk:** Default Push-to-Talk (`pointerdown`/`pointerup`) and optional Hands-Free toggle with live local mic meter and feedback-prevention audio constraints.

## Project Structure

```text
pocket-mic/
├── package.json
├── server.js
├── README.md
└── public/
    ├── index.html
    ├── host.html
    ├── audience.html
    ├── css/
    │   └── style.css
    └── js/
        ├── host.js
        └── audience.js
```

## Running Locally

```bash
npm install
npm start
```

The server starts on `http://localhost:3000` (or `process.env.PORT`).

1. Open `http://localhost:3000/host.html` on the stage/presenter laptop and click **Initialize Stage Audio**.
2. Share the Room Code or QR code with the audience.

## Exposing Over HTTPS for Mobile Microphones

Mobile browsers (`iOS Safari`, `Android Chrome`) block `navigator.mediaDevices.getUserMedia` on non-HTTPS origins (other than `localhost`). To allow phones on the audience floor to access their microphones, expose your local server via an HTTPS tunnel or deploy it to an HTTPS host:

### Option 1: Cloudflare Quick Tunnel (Zero Config)
```bash
npx cloudflared tunnel --url http://localhost:3000
```
Copy the `https://*.trycloudflare.com` URL into the **Override Base URL** box on `host.html` so the projected QR code updates immediately.

### Option 2: ngrok
```bash
ngrok http 3000
```
Paste the `https://*.ngrok-free.app` URL into **Override Base URL** on `host.html`.

### Option 3: Render / Cloud Deployment
Deploy directly as a Node web service (`npm start` listening on `process.env.PORT`). HTTPS is provided automatically.
