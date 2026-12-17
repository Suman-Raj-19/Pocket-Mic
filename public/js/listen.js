(() => {
  'use strict';

  let iceServers = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];

  const roomPill = document.getElementById('listen-room-pill');
  const joinScreen = document.getElementById('listen-join-screen');
  const liveScreen = document.getElementById('listen-live-screen');
  const endedScreen = document.getElementById('listen-ended-screen');

  const joinForm = document.getElementById('listen-join-form');
  const nameInput = document.getElementById('listen-name');
  const roomCodeInput = document.getElementById('listen-room-code');
  const keyInput = document.getElementById('listen-key');
  const joinBtn = document.getElementById('listen-join-btn');

  const unlockBanner = document.getElementById('listen-unlock-banner');
  const unlockBtn = document.getElementById('listen-unlock-btn');
  const hostBanner = document.getElementById('listen-host-banner');
  const eventTitleEl = document.getElementById('listen-event-title');
  const speakerNameEl = document.getElementById('listen-speaker-name');
  const speakerTopicEl = document.getElementById('listen-speaker-topic');
  const pttBadge = document.getElementById('listen-ptt-badge');

  const enableMicBtn = document.getElementById('wt-enable-mic-btn');
  const wtPttRing = document.getElementById('wt-ptt-ring');
  const wtPttBtn = document.getElementById('wt-ptt-btn');
  const wtPttLabel = document.getElementById('wt-ptt-label');
  const rogerBeepToggle = document.getElementById('roger-beep-toggle');

  const volumeSlider = document.getElementById('listen-volume');
  const volumePctEl = document.getElementById('listen-volume-pct');
  const webrtcStateEl = document.getElementById('listen-webrtc-state');
  const meterFill = document.getElementById('listen-meter-fill');
  const muteBtn = document.getElementById('listen-mute-btn');
  const queueBadge = document.getElementById('listen-queue-badge');
  const queueListEl = document.getElementById('listen-queue-list');
  const endedReasonEl = document.getElementById('listen-ended-reason');
  const audioEl = document.getElementById('backstage-audio');
  const toastContainer = document.getElementById('toast-container');

  const socket = io();
  let roomCode = '';

  // Receiver (Incoming Team + Stage Audio)
  let peerConnection = null;
  let remoteStream = null;
  let pendingIce = [];

  // Sender (Walkie-Talkie Outgoing Mic)
  let localMicStream = null;
  let localMicTrack = null;
  let senderPc = null;
  let senderRemoteSet = false;
  let pendingSenderIce = [];
  let isHoldingPtt = false;
  let isTransmitting = false;

  // Web Audio Playback & Roger Beep
  let audioCtx = null;
  let gainNode = null;
  let analyser = null;
  let sourceNode = null;
  let monitorGain = 1.0;
  let isMuted = false;
  let meterRaf = null;

  function showToast(message, type = 'info') {
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.textContent = message;
    toastContainer.appendChild(toast);
    setTimeout(() => toast.remove(), 3600);
  }

  function showScreen(target) {
    [joinScreen, liveScreen, endedScreen].forEach((el) => {
      el.classList.toggle('hidden', el !== target);
    });
  }

  async function refreshIceConfig() {
    try {
      const res = await fetch('/api/ice-config');
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
        iceServers = data.iceServers;
      }
    } catch (_err) {
      // keep default STUN
    }
  }

  refreshIceConfig();

  function setupMonitorAudio() {
    if (!audioCtx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      audioCtx = new AudioCtx();
      gainNode = audioCtx.createGain();
      gainNode.gain.value = isMuted || isTransmitting ? 0 : monitorGain;

      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 128;

      gainNode.connect(analyser);
      analyser.connect(audioCtx.destination);
    }
  }

  function updatePlaybackGain() {
    if (!gainNode || !audioCtx) return;
    const target = isMuted || isTransmitting ? 0 : monitorGain;
    gainNode.gain.setTargetAtTime(target, audioCtx.currentTime, 0.015);
  }

  function playRogerBeep() {
    if (!rogerBeepToggle?.checked || !audioCtx || audioCtx.state !== 'running') return;
    try {
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const beepGain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(980, now);
      osc.frequency.setValueAtTime(1240, now + 0.045);

      beepGain.gain.setValueAtTime(0.05, now);
      beepGain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

      osc.connect(beepGain);
      beepGain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.12);
    } catch (_err) {
      // ignore
    }
  }

  async function unlockMonitorAudio() {
    try {
      setupMonitorAudio();
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume();
      }
      unlockBanner.classList.toggle('hidden', audioCtx.state === 'running');
      if (remoteStream && !sourceNode) {
        attachStream(remoteStream);
      }
    } catch (err) {
      console.warn('Monitor audio unlock error:', err);
    }
  }

  function startMeterLoop() {
    if (meterRaf) cancelAnimationFrame(meterRaf);
    if (!analyser) return;
    const data = new Uint8Array(analyser.frequencyBinCount);
    const tick = () => {
      meterRaf = requestAnimationFrame(tick);
      if (!analyser) return;
      analyser.getByteFrequencyData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i += 1) sum += data[i];
      const avg = sum / data.length;
      const pct = Math.min(100, Math.round((avg / 75) * 100));
      meterFill.style.width = `${pct}%`;
      if (isTransmitting) {
        wtPttRing.style.setProperty('--mic-level', '0.75');
      } else {
        wtPttRing.style.setProperty('--mic-level', (pct / 100).toFixed(2));
      }
    };
    tick();
  }

  function attachStream(stream) {
    setupMonitorAudio();
    if (sourceNode) {
      try { sourceNode.disconnect(); } catch (_err) {}
    }
    sourceNode = audioCtx.createMediaStreamSource(stream);
    sourceNode.connect(gainNode);
    startMeterLoop();
    unlockBanner.classList.toggle('hidden', audioCtx.state === 'running');
  }

  function teardownReceiverPeer() {
    if (meterRaf) {
      cancelAnimationFrame(meterRaf);
      meterRaf = null;
    }
    if (sourceNode) {
      try { sourceNode.disconnect(); } catch (_err) {}
      sourceNode = null;
    }
    if (remoteStream) {
      remoteStream.getTracks().forEach((t) => t.stop());
      remoteStream = null;
    }
    audioEl.srcObject = null;
    if (peerConnection) {
      peerConnection.onicecandidate = null;
      peerConnection.ontrack = null;
      peerConnection.oniceconnectionstatechange = null;
      try { peerConnection.close(); } catch (_err) {}
      peerConnection = null;
    }
    pendingIce = [];
  }

  function teardownSenderPeer() {
    if (localMicTrack) {
      localMicTrack.enabled = false;
    }
    if (senderPc) {
      senderPc.onicecandidate = null;
      senderPc.oniceconnectionstatechange = null;
      try { senderPc.close(); } catch (_err) {}
      senderPc = null;
    }
    senderRemoteSet = false;
    pendingSenderIce = [];
  }

  function teardownAll() {
    teardownSenderPeer();
    teardownReceiverPeer();
    if (localMicStream) {
      localMicStream.getTracks().forEach((t) => t.stop());
      localMicStream = null;
    }
    localMicTrack = null;
    isHoldingPtt = false;
    isTransmitting = false;
    wtPttBtn.classList.remove('talking');
    wtPttRing.classList.remove('talking');
    wtPttLabel.textContent = 'HOLD TO TALK';
  }

  // ========================
  // Walkie-Talkie Mic & Sender
  // ========================
  async function ensureWalkieMic() {
    if (localMicStream && localMicTrack && localMicTrack.readyState === 'live') {
      return true;
    }
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      showToast('Microphone requires HTTPS.', 'error');
      return false;
    }
    try {
      localMicStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
          sampleRate: 48000,
        },
      });
    } catch (_err) {
      try {
        localMicStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (err) {
        showToast(`Microphone blocked (${err.name || 'Error'}).`, 'error');
        return false;
      }
    }
    localMicTrack = localMicStream.getAudioTracks()[0] || null;
    if (localMicTrack) {
      localMicTrack.enabled = false;
      if (enableMicBtn) {
        enableMicBtn.textContent = 'Walkie-Talkie Mic Ready';
        enableMicBtn.classList.add('hidden');
      }
      return true;
    }
    return false;
  }

  function optimizeOpusSdp(sdp) {
    if (typeof sdp !== 'string') return sdp;
    try {
      const lines = sdp.split('\r\n');
      const opusLine = lines.find((l) => l.startsWith('a=rtpmap:') && l.toLowerCase().includes('opus/48000'));
      if (!opusLine) return sdp;
      const pt = opusLine.split(':')[1].split(' ')[0];
      return lines
        .map((line) => {
          if (!line.startsWith(`a=fmtp:${pt} `)) return line;
          const base = line.replace(/;?(usedtx|maxaveragebitrate|stereo|sprop-stereo)=[^;]*/gi, '');
          return `${base};usedtx=1;useinbandfec=1;maxaveragebitrate=48000;stereo=0;sprop-stereo=0`;
        })
        .join('\r\n');
    } catch (_err) {
      return sdp;
    }
  }

  async function startSenderOffer() {
    teardownSenderPeer();
    if (!localMicTrack || !localMicStream) return;

    localMicTrack.enabled = true;
    senderPc = new RTCPeerConnection({ iceServers, iceCandidatePoolSize: 4 });
    senderPc.addTrack(localMicTrack, localMicStream);

    senderPc.onicecandidate = (event) => {
      if (event.candidate) {
        socket.emit('webrtc-ice-candidate', {
          roomCode,
          candidate: event.candidate,
        });
      }
    };

    const offer = await senderPc.createOffer();
    const tunedOffer = { type: offer.type, sdp: optimizeOpusSdp(offer.sdp) };
    await senderPc.setLocalDescription(tunedOffer);

    socket.emit('webrtc-offer', {
      roomCode,
      offer: senderPc.localDescription || tunedOffer,
    });
  }

  async function beginWalkiePtt() {
    if (isHoldingPtt || !roomCode) return;
    isHoldingPtt = true;
    await unlockMonitorAudio();

    const hadMic = Boolean(localMicTrack && localMicTrack.readyState === 'live');
    const ready = await ensureWalkieMic();
    if (!ready) {
      isHoldingPtt = false;
      return;
    }
    if (!hadMic && !isHoldingPtt) {
      return;
    }

    wtPttLabel.textContent = 'CLAIMING...';
    socket.emit('backstage-claim-floor', { roomCode });
  }

  function endWalkiePtt() {
    if (!isHoldingPtt && !isTransmitting) return;
    const wasTransmitting = isTransmitting;
    isHoldingPtt = false;
    isTransmitting = false;

    wtPttBtn.classList.remove('talking');
    wtPttRing.classList.remove('talking');
    wtPttLabel.textContent = 'HOLD TO TALK';

    teardownSenderPeer();
    if (wasTransmitting) {
      socket.emit('backstage-release-floor', { roomCode });
      playRogerBeep();
    }
    setTimeout(updatePlaybackGain, 80);
  }

  // ========================
  // UI Rendering
  // ========================
  function renderActiveSpeaker(speaker) {
    if (!speaker) {
      speakerNameEl.textContent = 'Channel Idle';
      speakerTopicEl.textContent = 'Press and hold the Walkie-Talkie button below to speak to the Host and team.';
      pttBadge.textContent = 'Standby';
      pttBadge.className = 'badge badge-idle';
      return;
    }

    speakerNameEl.textContent = speaker.name;
    speakerTopicEl.textContent = speaker.topic || 'Live transmission';
    if (speaker.isTalking) {
      pttBadge.innerHTML = '<span class="pulse-dot"></span> TRANSMITTING';
      pttBadge.className = 'badge badge-live';
    } else {
      pttBadge.textContent = 'ON FLOOR';
      pttBadge.className = 'badge badge-standby';
    }
  }

  function renderQueue(queue = []) {
    queueBadge.textContent = `${queue.length} Waiting`;
    queueBadge.className = queue.length > 0 ? 'badge badge-cyan' : 'badge badge-idle';
    queueListEl.innerHTML = '';

    if (queue.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'queue-empty';
      empty.textContent = 'No raised hands right now.';
      queueListEl.appendChild(empty);
      return;
    }

    queue.forEach((item, index) => {
      const row = document.createElement('div');
      row.className = 'queue-item';
      row.style.padding = '10px 12px';

      const nameEl = document.createElement('div');
      nameEl.className = 'queue-item-name';
      nameEl.textContent = item.email
        ? `${index + 1}. ${item.name} · ${item.email}`
        : `${index + 1}. ${item.name}`;

      const topicEl = document.createElement('div');
      topicEl.className = 'queue-item-topic';
      topicEl.textContent = item.topic || 'General question';

      row.appendChild(nameEl);
      row.appendChild(topicEl);
      queueListEl.appendChild(row);
    });
  }

  async function handleBackstageOffer(offer) {
    teardownReceiverPeer();
    peerConnection = new RTCPeerConnection({ iceServers, iceCandidatePoolSize: 4 });

    peerConnection.onicecandidate = (event) => {
      if (event.candidate) {
        socket.emit('backstage-ice-candidate', {
          roomCode,
          candidate: event.candidate,
        });
      }
    };

    peerConnection.oniceconnectionstatechange = () => {
      if (!peerConnection) return;
      webrtcStateEl.textContent = peerConnection.iceConnectionState || 'unknown';
    };

    peerConnection.ontrack = (event) => {
      remoteStream = event.streams[0] || new MediaStream([event.track]);
      audioEl.muted = true;
      audioEl.volume = 0;
      audioEl.autoplay = true;
      audioEl.srcObject = remoteStream;
      audioEl.play().catch(() => {});
      attachStream(remoteStream);
    };

    await peerConnection.setRemoteDescription(new RTCSessionDescription(offer));
    for (const cand of pendingIce) {
      await peerConnection.addIceCandidate(new RTCIceCandidate(cand));
    }
    pendingIce = [];

    const answer = await peerConnection.createAnswer();
    await peerConnection.setLocalDescription(answer);
    socket.emit('backstage-webrtc-answer', {
      roomCode,
      answer: peerConnection.localDescription || answer,
    });
  }

  // ========================
  // Socket.IO Listeners
  // ========================
  socket.on('backstage-error', ({ message }) => {
    joinBtn.disabled = false;
    showToast(message || 'Could not join channel.', 'error');
  });

  socket.on('joined-backstage', ({ roomCode: code, eventTitle, activeSpeaker, queue, count, max }) => {
    roomCode = code;
    joinBtn.disabled = false;
    window.PocketMicWakeLock?.enable();
    roomPill.textContent = `Room ${roomCode} (${count}/${max})`;
    roomPill.className = 'badge badge-live';
    eventTitleEl.textContent = eventTitle || 'Team Channel';
    renderActiveSpeaker(activeSpeaker);
    renderQueue(queue);
    showScreen(liveScreen);
    if (audioCtx && audioCtx.state !== 'running') {
      unlockBanner.classList.remove('hidden');
    }
    showToast(`Joined Walkie-Talkie channel (${count}/${max}).`, 'success');
  });

  socket.on('speaker-changed', ({ activeSpeaker }) => {
    renderActiveSpeaker(activeSpeaker);
  });

  socket.on('speaker-ptt-status', ({ isTalking }) => {
    if (isTalking) {
      pttBadge.innerHTML = '<span class="pulse-dot"></span> TRANSMITTING';
      pttBadge.className = 'badge badge-live';
    } else {
      pttBadge.textContent = 'ON FLOOR';
      pttBadge.className = 'badge badge-standby';
    }
  });

  socket.on('host-ptt-status', ({ isTalking: hostTalking }) => {
    if (hostBanner) {
      hostBanner.classList.toggle('hidden', !hostTalking);
    }
  });

  socket.on('queue-updated', ({ queue }) => {
    renderQueue(queue);
  });

  socket.on('backstage-floor-granted', async () => {
    if (!isHoldingPtt) {
      socket.emit('backstage-release-floor', { roomCode });
      return;
    }
    isTransmitting = true;
    updatePlaybackGain();
    wtPttBtn.classList.add('talking');
    wtPttRing.classList.add('talking');
    wtPttLabel.textContent = 'TALKING...';
    try {
      await startSenderOffer();
    } catch (err) {
      console.error('Walkie sender error:', err);
      endWalkiePtt();
      showToast('Failed to transmit audio.', 'error');
    }
  });

  socket.on('backstage-floor-busy', ({ speakerName }) => {
    isHoldingPtt = false;
    wtPttLabel.textContent = 'HOLD TO TALK';
    showToast(`Channel busy: ${speakerName || 'Someone'} is talking.`, 'warn');
  });

  socket.on('mic-revoked', () => {
    if (isTransmitting || isHoldingPtt) {
      isHoldingPtt = false;
      isTransmitting = false;
      wtPttBtn.classList.remove('talking');
      wtPttRing.classList.remove('talking');
      wtPttLabel.textContent = 'HOLD TO TALK';
      teardownSenderPeer();
      updatePlaybackGain();
    }
  });

  socket.on('webrtc-answer', async ({ answer }) => {
    if (!senderPc || !answer) return;
    try {
      await senderPc.setRemoteDescription(new RTCSessionDescription(answer));
      senderRemoteSet = true;
      for (const cand of pendingSenderIce) {
        await senderPc.addIceCandidate(new RTCIceCandidate(cand));
      }
      pendingSenderIce = [];
    } catch (err) {
      console.warn('Walkie sender answer error:', err);
    }
  });

  socket.on('webrtc-ice-candidate', async ({ candidate }) => {
    if (!candidate) return;
    if (!senderPc || !senderRemoteSet) {
      pendingSenderIce.push(candidate);
      return;
    }
    try {
      await senderPc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (_err) {
      // ignore
    }
  });

  socket.on('backstage-webrtc-offer', async ({ offer }) => {
    try {
      await handleBackstageOffer(offer);
    } catch (err) {
      console.error('Backstage offer error:', err);
      showToast('Failed to connect channel audio.', 'error');
    }
  });

  socket.on('backstage-ice-candidate', async ({ candidate }) => {
    if (!candidate) return;
    if (!peerConnection || !peerConnection.remoteDescription) {
      pendingIce.push(candidate);
      return;
    }
    try {
      await peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (err) {
      console.warn('Backstage ICE error:', err);
    }
  });

  socket.on('room-ended', ({ message }) => {
    window.PocketMicWakeLock?.disable();
    teardownAll();
    roomPill.textContent = 'Ended';
    roomPill.className = 'badge badge-danger';
    endedReasonEl.textContent = message || 'The host ended this session.';
    showScreen(endedScreen);
  });

  // ========================
  // UI Event Listeners
  // ========================
  joinForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = nameInput.value.trim();
    const code = roomCodeInput.value.trim().toUpperCase();
    const listenerKey = keyInput.value.trim().toUpperCase();
    if (!name || !code || !listenerKey) return;

    joinBtn.disabled = true;
    await unlockMonitorAudio();
    socket.emit('join-backstage', { roomCode: code, listenerKey, name });
  });

  unlockBtn.addEventListener('click', unlockMonitorAudio);

  if (enableMicBtn) {
    enableMicBtn.addEventListener('click', async () => {
      await unlockMonitorAudio();
      const ok = await ensureWalkieMic();
      if (ok) showToast('Walkie-Talkie mic ready! Hold button to talk.', 'success');
    });
  }

  wtPttBtn.addEventListener('contextmenu', (e) => e.preventDefault());
  wtPttBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    try { wtPttBtn.setPointerCapture(e.pointerId); } catch (_err) {}
    beginWalkiePtt();
  });
  wtPttBtn.addEventListener('pointerup', endWalkiePtt);
  wtPttBtn.addEventListener('pointercancel', endWalkiePtt);
  wtPttBtn.addEventListener('lostpointercapture', endWalkiePtt);
  window.addEventListener('blur', endWalkiePtt);

  volumeSlider.addEventListener('input', (e) => {
    monitorGain = Number(e.target.value) / 100;
    volumePctEl.textContent = `${Math.round(monitorGain * 100)}%`;
    if (isMuted && monitorGain > 0) {
      isMuted = false;
      muteBtn.textContent = 'Mute Speaker';
    }
    updatePlaybackGain();
  });

  muteBtn.addEventListener('click', () => {
    isMuted = !isMuted;
    muteBtn.textContent = isMuted ? 'Unmute Speaker' : 'Mute Speaker';
    updatePlaybackGain();
  });

  const params = new URLSearchParams(window.location.search);
  const urlRoom = params.get('room');
  const urlKey = params.get('key');
  if (urlRoom) roomCodeInput.value = urlRoom.trim().toUpperCase().slice(0, 8);
  if (urlKey) keyInput.value = urlKey.trim().toUpperCase().slice(0, 16);
})();
