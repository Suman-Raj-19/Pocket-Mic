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
  const eventTitleEl = document.getElementById('listen-event-title');
  const speakerNameEl = document.getElementById('listen-speaker-name');
  const speakerTopicEl = document.getElementById('listen-speaker-topic');
  const pttBadge = document.getElementById('listen-ptt-badge');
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
  let peerConnection = null;
  let remoteStream = null;
  let pendingIce = [];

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
      gainNode.gain.value = isMuted ? 0 : monitorGain;

      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 128;

      gainNode.connect(analyser);
      analyser.connect(audioCtx.destination);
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
    };
    tick();
  }

  function attachStream(stream) {
    setupMonitorAudio();
    if (sourceNode) {
      try {
        sourceNode.disconnect();
      } catch (_err) {
        // ignore
      }
    }
    sourceNode = audioCtx.createMediaStreamSource(stream);
    sourceNode.connect(gainNode);
    startMeterLoop();
    unlockBanner.classList.toggle('hidden', audioCtx.state === 'running');
  }

  function teardownPeer() {
    if (meterRaf) {
      cancelAnimationFrame(meterRaf);
      meterRaf = null;
    }
    if (sourceNode) {
      try {
        sourceNode.disconnect();
      } catch (_err) {
        // ignore
      }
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
      try {
        peerConnection.close();
      } catch (_err) {
        // ignore
      }
      peerConnection = null;
    }
    pendingIce = [];
  }

  function renderActiveSpeaker(speaker) {
    if (!speaker) {
      speakerNameEl.textContent = 'Waiting for Speaker';
      speakerTopicEl.textContent = 'When the host approves an attendee, their voice will stream directly here.';
      pttBadge.textContent = 'Standby';
      pttBadge.className = 'badge badge-idle';
      return;
    }

    speakerNameEl.textContent = speaker.name;
    speakerTopicEl.textContent = speaker.topic || 'Live question';
    if (speaker.isTalking) {
      pttBadge.innerHTML = '<span class="pulse-dot"></span> LIVE';
      pttBadge.className = 'badge badge-live';
    } else {
      pttBadge.textContent = 'PTT STANDBY';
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
      nameEl.textContent = `${index + 1}. ${item.name}`;

      const topicEl = document.createElement('div');
      topicEl.className = 'queue-item-topic';
      topicEl.textContent = item.topic || 'General question';

      row.appendChild(nameEl);
      row.appendChild(topicEl);
      queueListEl.appendChild(row);
    });
  }

  async function handleOffer(offer) {
    teardownPeer();
    peerConnection = new RTCPeerConnection({ iceServers });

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

  socket.on('backstage-error', ({ message }) => {
    joinBtn.disabled = false;
    showToast(message || 'Could not join backstage monitor.', 'error');
  });

  socket.on('joined-backstage', ({ roomCode: code, eventTitle, activeSpeaker, queue, count, max }) => {
    roomCode = code;
    joinBtn.disabled = false;
    roomPill.textContent = `Room ${roomCode} (${count}/${max})`;
    roomPill.className = 'badge badge-live';
    eventTitleEl.textContent = eventTitle || 'Backstage Monitor';
    renderActiveSpeaker(activeSpeaker);
    renderQueue(queue);
    showScreen(liveScreen);
    if (audioCtx && audioCtx.state !== 'running') {
      unlockBanner.classList.remove('hidden');
    }
    showToast(`Connected to backstage monitor (${count}/${max}).`, 'success');
  });

  socket.on('speaker-changed', ({ activeSpeaker }) => {
    renderActiveSpeaker(activeSpeaker);
  });

  socket.on('speaker-ptt-status', ({ isTalking }) => {
    if (isTalking) {
      pttBadge.innerHTML = '<span class="pulse-dot"></span> LIVE';
      pttBadge.className = 'badge badge-live';
    } else {
      pttBadge.textContent = 'PTT STANDBY';
      pttBadge.className = 'badge badge-standby';
    }
  });

  socket.on('queue-updated', ({ queue }) => {
    renderQueue(queue);
  });

  socket.on('backstage-webrtc-offer', async ({ offer }) => {
    try {
      await handleOffer(offer);
    } catch (err) {
      console.error('Backstage offer error:', err);
      showToast('Failed to connect backstage audio stream.', 'error');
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
    teardownPeer();
    roomPill.textContent = 'Ended';
    roomPill.className = 'badge badge-danger';
    endedReasonEl.textContent = message || 'The host ended this session.';
    showScreen(endedScreen);
  });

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

  volumeSlider.addEventListener('input', (e) => {
    monitorGain = Number(e.target.value) / 100;
    volumePctEl.textContent = `${Math.round(monitorGain * 100)}%`;
    if (isMuted && monitorGain > 0) {
      isMuted = false;
      muteBtn.textContent = 'Mute Monitor';
    }
    if (gainNode && audioCtx) {
      gainNode.gain.setTargetAtTime(isMuted ? 0 : monitorGain, audioCtx.currentTime, 0.015);
    }
  });

  muteBtn.addEventListener('click', () => {
    isMuted = !isMuted;
    muteBtn.textContent = isMuted ? 'Unmute Monitor' : 'Mute Monitor';
    if (gainNode && audioCtx) {
      gainNode.gain.setTargetAtTime(isMuted ? 0 : monitorGain, audioCtx.currentTime, 0.015);
    }
  });

  const params = new URLSearchParams(window.location.search);
  const urlRoom = params.get('room');
  const urlKey = params.get('key');
  if (urlRoom) roomCodeInput.value = urlRoom.trim().toUpperCase().slice(0, 8);
  if (urlKey) keyInput.value = urlKey.trim().toUpperCase().slice(0, 16);
})();
