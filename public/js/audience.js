(() => {
  'use strict';

  let iceServers = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];

  const CLIENT_ID_KEY = 'pocketmic_client_id';
  let clientId = localStorage.getItem(CLIENT_ID_KEY);
  if (!clientId) {
    clientId = (window.crypto && crypto.randomUUID)
      ? crypto.randomUUID()
      : `pm-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(CLIENT_ID_KEY, clientId);
  }

  // DOM References
  const roomPill = document.getElementById('room-pill');
  const screenJoin = document.getElementById('screen-join');
  const screenWaiting = document.getElementById('screen-waiting');
  const screenLive = document.getElementById('screen-live');
  const screenEnded = document.getElementById('screen-ended');

  const joinForm = document.getElementById('join-form');
  const nameInput = document.getElementById('audience-name');
  const emailInput = document.getElementById('audience-email');
  const roomCodeInput = document.getElementById('audience-room-code');
  const publicEventPreview = document.getElementById('public-event-preview');
  const passcodeWrap = document.getElementById('passcode-wrap');
  const passcodeInput = document.getElementById('audience-passcode');
  const joinSubmitBtn = document.getElementById('join-submit-btn');
  const audienceTimerBadge = document.getElementById('audience-timer-badge');
  const hostTalkingBanner = document.getElementById('host-talking-banner');
  const hostTalkbackAudio = document.getElementById('host-talkback-audio');

  const displayUserNameEl = document.getElementById('display-user-name');
  const currentSpeakerBanner = document.getElementById('current-speaker-banner');
  const bannerSpeakerNameEl = document.getElementById('banner-speaker-name');

  const raiseHandPanel = document.getElementById('raise-hand-panel');
  const queuedPanel = document.getElementById('queued-panel');
  const topicInput = document.getElementById('question-topic');
  const raiseHandBtn = document.getElementById('raise-hand-btn');
  const lowerHandBtn = document.getElementById('lower-hand-btn');
  const queuePositionText = document.getElementById('queue-position-text');
  const queueTotalText = document.getElementById('queue-total-text');
  const precheckMicBtn = document.getElementById('precheck-mic-btn');
  const precheckMeterFill = document.getElementById('precheck-meter-fill');
  const precheckStatus = document.getElementById('precheck-status');
  const audienceQueueCount = document.getElementById('audience-queue-count');
  const audienceUpvoteList = document.getElementById('audience-upvote-list');

  const micConnBadge = document.getElementById('mic-conn-badge');
  const micErrorCard = document.getElementById('mic-error-card');
  const micErrorMessage = document.getElementById('mic-error-message');
  const micDebugInfo = document.getElementById('mic-debug-info');
  const micActivatePanel = document.getElementById('mic-activate-panel');
  const activateMicBtn = document.getElementById('activate-mic-btn');
  const micControlsWrap = document.getElementById('mic-controls-wrap');

  const modePttBtn = document.getElementById('mode-ptt-btn');
  const modeHandsfreeBtn = document.getElementById('mode-handsfree-btn');
  const pttRing = document.getElementById('ptt-ring');
  const pttButton = document.getElementById('ptt-button');
  const pttButtonLabel = document.getElementById('ptt-button-label');
  const micModeHint = document.getElementById('mic-mode-hint');
  const micStateText = document.getElementById('mic-state-text');
  const micMeterFill = document.getElementById('mic-meter-fill');
  const releaseMicBtn = document.getElementById('release-mic-btn');

  const endedReasonEl = document.getElementById('ended-reason');
  const toastContainer = document.getElementById('toast-container');

  // State
  const socket = io();
  let roomCode = '';
  let userName = '';
  let userEmail = '';
  let userPasscode = '';
  let hasJoinedRoom = false;
  let micMode = 'ptt'; // 'ptt' | 'handsfree'
  let isTalking = false;
  let precheckRaf = null;
  let precheckCtx = null;
  let precheckAnalyser = null;
  let precheckSource = null;
  let upvotedTargets = new Set();

  // WebRTC & Local Mic State
  let localStream = null;
  let audioTrack = null;
  let peerConnection = null;
  let remoteDescriptionSet = false;
  let pendingIceCandidates = [];
  let audienceTimerInterval = null;

  // Local Level Meter State (strictly visual, never routed to phone speakers)
  let meterCtx = null;
  let meterAnalyser = null;
  let meterSource = null;
  let meterRaf = null;

  function showToast(message, type = 'info') {
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.textContent = message;
    toastContainer.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 3600);
  }

  function showScreen(screenEl) {
    [screenJoin, screenWaiting, screenLive, screenEnded].forEach((el) => {
      el.classList.toggle('hidden', el !== screenEl);
    });
  }

  function setQueueUI(isQueued, position = 0, total = 0) {
    raiseHandPanel.classList.toggle('hidden', isQueued);
    queuedPanel.classList.toggle('hidden', !isQueued);
    if (isQueued) {
      queuePositionText.textContent = `#${position}`;
      queueTotalText.textContent = `You are #${position} in queue (${total} waiting)`;
    }
  }

  function updateSpeakerBanner(speaker) {
    if (speaker && speaker.name) {
      bannerSpeakerNameEl.textContent = speaker.name;
      currentSpeakerBanner.classList.remove('hidden');
    } else {
      currentSpeakerBanner.classList.add('hidden');
    }
  }

  // ========================
  // Mic Controls & Level Meter
  // ========================
  function setTalkingState(talking) {
    isTalking = Boolean(talking);
    if (audioTrack) {
      audioTrack.enabled = isTalking;
    }

    pttButton.classList.toggle('talking', isTalking);
    pttRing.classList.toggle('talking', isTalking);
    micStateText.textContent = isTalking ? 'LIVE ON AIR' : 'MUTED';
    micStateText.style.color = isTalking ? '#34d399' : '';

    if (micMode === 'ptt') {
      pttButtonLabel.textContent = isTalking ? 'SPEAKING...' : 'HOLD TO TALK';
    } else {
      pttButtonLabel.textContent = isTalking ? 'MIC OPEN (TAP TO MUTE)' : 'TAP TO UNMUTE';
    }

    if (roomCode) {
      socket.emit('speaker-ptt-status', { roomCode, isTalking });
    }
  }

  function setMicMode(nextMode) {
    micMode = nextMode;
    modePttBtn.classList.toggle('active', micMode === 'ptt');
    modeHandsfreeBtn.classList.toggle('active', micMode === 'handsfree');

    if (micMode === 'ptt') {
      micModeHint.textContent = 'Hold the button while speaking. Release to mute immediately.';
      setTalkingState(false);
    } else {
      micModeHint.textContent = 'Hands-Free active: your mic stays continuously open until muted or released.';
      setTalkingState(true);
    }
  }

  function startLocalLevelMeter(stream) {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      meterCtx = new AudioCtx();
      meterAnalyser = meterCtx.createAnalyser();
      meterAnalyser.fftSize = 128;
      meterSource = meterCtx.createMediaStreamSource(stream);
      // Strictly visual metering only: NEVER connect meterAnalyser to meterCtx.destination
      meterSource.connect(meterAnalyser);

      const data = new Uint8Array(meterAnalyser.frequencyBinCount);
      const tick = () => {
        meterRaf = requestAnimationFrame(tick);
        if (!meterAnalyser) return;
        meterAnalyser.getByteFrequencyData(data);

        let sum = 0;
        for (let i = 0; i < data.length; i += 1) {
          sum += data[i];
        }
        const avg = sum / data.length;
        const normalized = isTalking ? Math.min(1, avg / 90) : 0;
        const pct = Math.round(normalized * 100);
        micMeterFill.style.width = `${pct}%`;
        pttRing.style.setProperty('--mic-level', normalized.toFixed(2));
      };
      tick();
    } catch (err) {
      console.warn('Local mic meter unavailable:', err);
    }
  }

  function clearAudienceTimer() {
    if (audienceTimerInterval) {
      clearInterval(audienceTimerInterval);
      audienceTimerInterval = null;
    }
    if (audienceTimerBadge) {
      audienceTimerBadge.classList.add('hidden');
    }
  }

  function startAudienceTimer(limitSec) {
    clearAudienceTimer();
    if (!limitSec || limitSec <= 0 || !audienceTimerBadge) return;

    const startedAt = Date.now();
    const renderTick = () => {
      const elapsed = Math.floor((Date.now() - startedAt) / 1000);
      const remaining = Math.max(0, limitSec - elapsed);
      const mins = String(Math.floor(remaining / 60)).padStart(2, '0');
      const secs = String(remaining % 60).padStart(2, '0');
      audienceTimerBadge.textContent = `${mins}:${secs}`;
      audienceTimerBadge.className =
        remaining <= 10 ? 'badge badge-danger mono' : 'badge badge-cyan mono';
    };

    audienceTimerBadge.classList.remove('hidden');
    renderTick();
    audienceTimerInterval = setInterval(renderTick, 1000);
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

  async function inspectPublicRoom(code) {
    const clean = (code || '').trim().toUpperCase();
    if (clean.length < 4) {
      publicEventPreview.classList.add('hidden');
      passcodeWrap.classList.add('hidden');
      return;
    }
    try {
      const res = await fetch(`/api/events/public/${encodeURIComponent(clean)}`);
      if (!res.ok) {
        publicEventPreview.classList.add('hidden');
        return;
      }
      const data = await res.json();
      publicEventPreview.textContent = `${data.title}${data.hasPasscode ? ' (PIN required)' : ''}`;
      publicEventPreview.classList.remove('hidden');
      passcodeWrap.classList.toggle('hidden', !data.hasPasscode);
    } catch (_err) {
      // ignore
    }
  }

  function stopPrecheckMeter() {
    if (precheckRaf) {
      cancelAnimationFrame(precheckRaf);
      precheckRaf = null;
    }
    if (precheckSource) {
      try { precheckSource.disconnect(); } catch (_e) {}
      precheckSource = null;
    }
    if (precheckCtx) {
      precheckCtx.close().catch(() => {});
      precheckCtx = null;
    }
    precheckAnalyser = null;
    if (precheckMeterFill) precheckMeterFill.style.width = '0%';
  }

  async function runPrecheckMicTest() {
    if (!precheckMicBtn) return;
    if (localStream && audioTrack && audioTrack.readyState === 'live' && precheckRaf) {
      stopPrecheckMeter();
      precheckMicBtn.textContent = 'Mic Ready';
      return;
    }

    precheckMicBtn.disabled = true;
    precheckMicBtn.textContent = 'Testing...';
    try {
      if (!localStream || !audioTrack || audioTrack.readyState !== 'live') {
        localStream = await requestMicStreamWithFallback();
        audioTrack = localStream.getAudioTracks()[0] || null;
        if (audioTrack) audioTrack.enabled = false;
      }
      if (!audioTrack) throw new Error('No microphone found.');

      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        precheckCtx = new AudioCtx();
        precheckAnalyser = precheckCtx.createAnalyser();
        precheckAnalyser.fftSize = 128;
        precheckSource = precheckCtx.createMediaStreamSource(localStream);
        precheckSource.connect(precheckAnalyser);
        const data = new Uint8Array(precheckAnalyser.frequencyBinCount);
        const tick = () => {
          precheckRaf = requestAnimationFrame(tick);
          if (!precheckAnalyser) return;
          precheckAnalyser.getByteFrequencyData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i += 1) sum += data[i];
          const pct = Math.min(100, Math.round((sum / data.length / 80) * 100));
          if (precheckMeterFill) precheckMeterFill.style.width = `${pct}%`;
        };
        tick();
      }
      precheckMicBtn.textContent = 'Stop Test';
      if (precheckStatus) {
        precheckStatus.textContent = 'Mic permission granted and ready! Speak to see input level.';
        precheckStatus.style.color = '#34d399';
      }
    } catch (err) {
      if (precheckStatus) {
        precheckStatus.textContent = `Mic blocked: ${err.message || err.name}`;
        precheckStatus.style.color = '#f87171';
      }
      precheckMicBtn.textContent = 'Test Mic';
    } finally {
      precheckMicBtn.disabled = false;
    }
  }

  function renderAudienceUpvoteQueue(queue = []) {
    if (!audienceUpvoteList || !audienceQueueCount) return;
    audienceQueueCount.textContent = `${queue.length} Waiting`;
    audienceQueueCount.className = queue.length > 0 ? 'badge badge-cyan' : 'badge badge-idle';
    audienceUpvoteList.innerHTML = '';

    if (queue.length === 0) {
      audienceUpvoteList.innerHTML = '<div class="queue-empty" style="padding: 14px;">No questions in queue yet.</div>';
      return;
    }

    queue.forEach((item, idx) => {
      const row = document.createElement('div');
      row.className = 'preview-queue-row';

      const left = document.createElement('div');
      left.style.minWidth = '0';
      const title = document.createElement('div');
      title.style.fontWeight = '600';
      title.textContent = `${idx + 1}. ${item.name}`;
      const topic = document.createElement('div');
      topic.style.fontSize = '0.78rem';
      topic.style.color = 'var(--text-secondary)';
      topic.textContent = item.topic || 'General question';
      left.appendChild(title);
      left.appendChild(topic);

      const voteBtn = document.createElement('button');
      voteBtn.type = 'button';
      const voted = upvotedTargets.has(item.socketId);
      voteBtn.className = voted ? 'btn btn-primary btn-sm' : 'btn btn-ghost btn-sm';
      voteBtn.textContent = `▲ ${item.upvotes || 0}`;
      voteBtn.addEventListener('click', () => {
        if (voted) upvotedTargets.delete(item.socketId);
        else upvotedTargets.add(item.socketId);
        socket.emit('upvote-question', { roomCode, targetSocketId: item.socketId });
      });

      row.appendChild(left);
      row.appendChild(voteBtn);
      audienceUpvoteList.appendChild(row);
    });
  }

  function teardownMicSession() {
    window.PocketMicWakeLock?.disable();
    stopPrecheckMeter();
    clearAudienceTimer();
    if (meterRaf) {
      cancelAnimationFrame(meterRaf);
      meterRaf = null;
    }
    if (meterSource) {
      try {
        meterSource.disconnect();
      } catch (_e) {
        // ignore
      }
      meterSource = null;
    }
    if (meterCtx) {
      meterCtx.close().catch(() => {});
      meterCtx = null;
    }
    meterAnalyser = null;
    micMeterFill.style.width = '0%';
    pttRing.style.setProperty('--mic-level', '0');

    if (localStream) {
      localStream.getTracks().forEach((track) => track.stop());
      localStream = null;
    }
    audioTrack = null;

    if (hostTalkbackAudio) {
      hostTalkbackAudio.srcObject = null;
    }
    if (hostTalkingBanner) {
      hostTalkingBanner.classList.add('hidden');
    }

    if (peerConnection) {
      peerConnection.onicecandidate = null;
      peerConnection.ontrack = null;
      peerConnection.oniceconnectionstatechange = null;
      try {
        peerConnection.close();
      } catch (_e) {
        // ignore
      }
      peerConnection = null;
    }

    remoteDescriptionSet = false;
    pendingIceCandidates = [];
    isTalking = false;
    pttButton.classList.remove('talking');
    pttRing.classList.remove('talking');
  }

  // ========================
  // WebRTC Sender Flow
  // ========================
  function showMicError(friendlyMessage, err) {
    const errName = err?.name || 'Error';
    const errMsg = err?.message || 'No error message provided';
    micErrorCard.classList.remove('hidden');
    micErrorMessage.textContent = `${friendlyMessage} (${errName}: ${errMsg})`;
    micDebugInfo.textContent =
      `window.isSecureContext=${window.isSecureContext} | ` +
      `Boolean(navigator.mediaDevices)=${Boolean(navigator.mediaDevices)} | ` +
      `${errName}: ${errMsg}`;
  }

  async function requestMicStreamWithFallback() {
    const preferredConstraints = {
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
        sampleRate: 48000,
      },
    };

    try {
      return await navigator.mediaDevices.getUserMedia(preferredConstraints);
    } catch (err) {
      if (err && (err.name === 'OverconstrainedError' || err.name === 'NotFoundError')) {
        try {
          return await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
        } catch (_fallbackErr) {
          return await navigator.mediaDevices.getUserMedia({ audio: true });
        }
      }
      throw err;
    }
  }

  function optimizeOpusSdp(sdp) {
    if (typeof sdp !== 'string') return sdp;
    try {
      const lines = sdp.split('\r\n');
      const opusLine = lines.find((line) => line.startsWith('a=rtpmap:') && line.toLowerCase().includes('opus/48000'));
      if (!opusLine) return sdp;
      const payloadType = opusLine.split(':')[1].split(' ')[0];
      return lines
        .map((line) => {
          if (!line.startsWith(`a=fmtp:${payloadType} `)) return line;
          const base = line.replace(/;?(usedtx|maxaveragebitrate|cbr|stereo|sprop-stereo)=[^;]*/gi, '');
          return `${base};usedtx=1;useinbandfec=1;maxaveragebitrate=48000;stereo=0;sprop-stereo=0`;
        })
        .join('\r\n');
    } catch (_err) {
      return sdp;
    }
  }

  async function startWebRtcPeerAndOffer() {
    if (hostTalkbackAudio) {
      hostTalkbackAudio.srcObject = null;
    }
    if (hostTalkingBanner) {
      hostTalkingBanner.classList.add('hidden');
    }

    if (peerConnection) {
      peerConnection.onicecandidate = null;
      peerConnection.ontrack = null;
      peerConnection.oniceconnectionstatechange = null;
      try {
        peerConnection.close();
      } catch (_e) {
        // ignore
      }
      peerConnection = null;
    }
    remoteDescriptionSet = false;
    pendingIceCandidates = [];

    peerConnection = new RTCPeerConnection({ iceServers, iceCandidatePoolSize: 4 });
    if (typeof peerConnection.addTransceiver === 'function') {
      peerConnection.addTransceiver(audioTrack, {
        direction: 'sendrecv',
        streams: [localStream],
      });
    } else {
      peerConnection.addTrack(audioTrack, localStream);
    }

    peerConnection.ontrack = (event) => {
      if (!hostTalkbackAudio) return;
      const incomingStream = event.streams[0] || new MediaStream([event.track]);
      hostTalkbackAudio.srcObject = incomingStream;
      hostTalkbackAudio.play().catch(() => {});
    };

    peerConnection.onicecandidate = (event) => {
      if (event.candidate) {
        socket.emit('webrtc-ice-candidate', {
          roomCode,
          candidate: event.candidate,
        });
      }
    };

    peerConnection.oniceconnectionstatechange = () => {
      if (!peerConnection) return;
      const state = peerConnection.iceConnectionState;
      if (state === 'connected' || state === 'completed') {
        micConnBadge.textContent = 'Connected to Stage';
        micConnBadge.className = 'badge badge-live';
      } else if (state === 'failed') {
        micConnBadge.textContent = 'Connection Failed';
        micConnBadge.className = 'badge badge-danger';
        showToast('Audio connection dropped. Tap Release Mic and try again.', 'error');
      } else {
        micConnBadge.textContent = state;
        micConnBadge.className = 'badge badge-standby';
      }
    };

    const offer = await peerConnection.createOffer();
    const tunedOffer = {
      type: offer.type,
      sdp: optimizeOpusSdp(offer.sdp),
    };
    await peerConnection.setLocalDescription(tunedOffer);

    socket.emit('webrtc-offer', {
      roomCode,
      offer: peerConnection.localDescription || tunedOffer,
    });
  }

  function prepareMicActivationScreen() {
    stopPrecheckMeter();
    window.PocketMicWakeLock?.enable();
    showScreen(screenLive);
    micErrorCard.classList.add('hidden');

    // If a live mic stream is already active (e.g. from pre-check test), reuse it immediately
    if (localStream && audioTrack && audioTrack.readyState === 'live') {
      micActivatePanel.classList.add('hidden');
      micControlsWrap.classList.remove('hidden');
      micConnBadge.textContent = 'Connecting...';
      micConnBadge.className = 'badge badge-standby';
      startLocalLevelMeter(localStream);
      setMicMode('ptt');
      startWebRtcPeerAndOffer().catch((err) => {
        console.error('WebRTC connection error:', err);
        showMicError('Failed to connect audio to stage.', err);
      });
      return;
    }

    // Never call getUserMedia() inside a background socket event; wait for user tap
    micActivatePanel.classList.remove('hidden');
    micControlsWrap.classList.add('hidden');
    activateMicBtn.disabled = false;
    micConnBadge.textContent = 'Tap to Activate';
    micConnBadge.className = 'badge badge-standby';
  }

  async function activateMicAndConnect() {
    micErrorCard.classList.add('hidden');
    activateMicBtn.disabled = true;
    micConnBadge.textContent = 'Starting Mic...';
    micConnBadge.className = 'badge badge-standby';

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      const envErr = new Error(
        window.isSecureContext
          ? 'navigator.mediaDevices.getUserMedia is not available in this browser.'
          : 'Microphone API requires a secure HTTPS context.'
      );
      envErr.name = 'MediaDevicesUnavailable';
      showMicError(
        'Microphone API is unavailable in this browser context.',
        envErr
      );
      micConnBadge.textContent = window.isSecureContext ? 'Mic Unavailable' : 'HTTPS Required';
      micConnBadge.className = 'badge badge-danger';
      activateMicBtn.disabled = false;
      return;
    }

    pttButton.disabled = false;
    modePttBtn.disabled = false;
    modeHandsfreeBtn.disabled = false;

    try {
      localStream = await requestMicStreamWithFallback();

      audioTrack = localStream.getAudioTracks()[0];
      if (!audioTrack) {
        throw new Error('No audio input track detected.');
      }

      micActivatePanel.classList.add('hidden');
      micControlsWrap.classList.remove('hidden');

      // Default to Push-to-Talk (muted until held)
      setMicMode('ptt');
      startLocalLevelMeter(localStream);

      await startWebRtcPeerAndOffer();
    } catch (err) {
      console.error('Microphone or WebRTC startup failed:', err);
      teardownMicSession();
      activateMicBtn.disabled = false;
      micActivatePanel.classList.remove('hidden');
      micControlsWrap.classList.add('hidden');

      const friendly =
        err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError'
          ? 'Microphone permission was denied. Allow microphone access in browser settings and tap again.'
          : 'Could not access microphone.';
      showMicError(friendly, err);
      micConnBadge.textContent = 'Mic Blocked';
      micConnBadge.className = 'badge badge-danger';
      showToast('Unable to start microphone.', 'error');
    }
  }

  // ========================
  // Socket.IO Event Handlers
  // ========================
  socket.on('join-error', ({ message, requiresPasscode }) => {
    joinSubmitBtn.disabled = false;
    if (requiresPasscode) {
      passcodeWrap.classList.remove('hidden');
      passcodeInput.focus();
    }
    showToast(message || 'Unable to join room.', 'error');
  });

  socket.on('host-reconnecting', ({ message }) => {
    showToast(message || 'Host reconnecting...', 'warn');
  });

  socket.on('host-reconnected', () => {
    showToast('Host reconnected.', 'success');
  });

  socket.on('action-error', ({ message }) => {
    showToast(message || 'Action failed.', 'error');
  });

  socket.on('connect', () => {
    if (hasJoinedRoom && roomCode && userName && userEmail) {
      socket.emit('join-room', {
        roomCode,
        name: userName,
        email: userEmail,
        passcode: userPasscode,
        clientId,
      });
    }
  });

  socket.on('joined-room', ({ roomCode: joinedCode, name, email, activeSpeaker, queue }) => {
    roomCode = joinedCode;
    userName = name;
    userEmail = email || userEmail;
    hasJoinedRoom = true;
    joinSubmitBtn.disabled = false;

    roomPill.textContent = `Room ${roomCode}`;
    roomPill.className = 'badge badge-cyan';
    displayUserNameEl.textContent = email ? `${userName} (${email})` : userName;

    updateSpeakerBanner(activeSpeaker);
    renderAudienceUpvoteQueue(queue || []);
    setQueueUI(false);
    showScreen(screenWaiting);
    showToast(`Joined room ${roomCode}.`, 'success');
  });

  socket.on('audience-queue-updated', ({ queue }) => {
    renderAudienceUpvoteQueue(queue || []);
  });

  socket.on('speaker-changed', ({ activeSpeaker }) => {
    updateSpeakerBanner(activeSpeaker);
  });

  socket.on('host-ptt-status', ({ isTalking: hostTalking }) => {
    if (hostTalkingBanner) {
      hostTalkingBanner.classList.toggle('hidden', !hostTalking);
    }
  });

  socket.on('queue-position', ({ position, total }) => {
    if (position > 0) {
      setQueueUI(true, position, total);
    } else {
      setQueueUI(false);
    }
  });

  socket.on('hand-dismissed', ({ reason }) => {
    setQueueUI(false);
    showToast(reason || 'Your request was dismissed.', 'warn');
  });

  socket.on('mic-approved', ({ timeLimitSec, reconnected } = {}) => {
    setQueueUI(false);
    showToast(
      reconnected
        ? 'Reconnected! Your microphone turn is still active.'
        : 'Microphone approved! Tap Activate Microphone to connect.',
      'success'
    );
    prepareMicActivationScreen();
    startAudienceTimer(Number(timeLimitSec) || 0);
  });

  socket.on('mic-revoked', ({ reason }) => {
    teardownMicSession();
    setQueueUI(false);
    showScreen(screenWaiting);
    showToast(reason || 'Microphone turn ended.', 'info');
  });

  socket.on('webrtc-answer', async ({ answer }) => {
    if (!peerConnection || !answer) return;
    try {
      await peerConnection.setRemoteDescription(new RTCSessionDescription(answer));
      remoteDescriptionSet = true;

      for (const candidate of pendingIceCandidates) {
        await peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
      }
      pendingIceCandidates = [];
    } catch (err) {
      console.error('Error applying WebRTC answer:', err);
      showToast('WebRTC handshake error.', 'error');
    }
  });

  socket.on('webrtc-ice-candidate', async ({ candidate }) => {
    if (!candidate) return;
    if (!peerConnection || !remoteDescriptionSet) {
      pendingIceCandidates.push(candidate);
      return;
    }
    try {
      await peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (err) {
      console.warn('Error adding ICE candidate on audience:', err);
    }
  });

  socket.on('room-ended', ({ message }) => {
    teardownMicSession();
    roomPill.textContent = 'Ended';
    roomPill.className = 'badge badge-danger';
    endedReasonEl.textContent = message || 'The host ended the session.';
    showScreen(screenEnded);
  });

  // ========================
  // UI Event Listeners
  // ========================
  joinForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const enteredName = nameInput.value.trim();
    const enteredEmail = emailInput ? emailInput.value.trim().toLowerCase() : '';
    const enteredCode = roomCodeInput.value.trim().toUpperCase();
    const passcode = passcodeInput ? passcodeInput.value.trim() : '';
    if (!enteredName || !enteredEmail || !enteredCode) return;

    localStorage.setItem('pocketmic_last_name', enteredName);
    localStorage.setItem('pocketmic_last_email', enteredEmail);

    userName = enteredName;
    userEmail = enteredEmail;
    userPasscode = passcode;
    joinSubmitBtn.disabled = true;
    socket.emit('join-room', {
      roomCode: enteredCode,
      name: enteredName,
      email: enteredEmail,
      passcode,
      clientId,
    });
  });

  if (precheckMicBtn) {
    precheckMicBtn.addEventListener('click', runPrecheckMicTest);
  }

  const savedName = localStorage.getItem('pocketmic_last_name');
  const savedEmail = localStorage.getItem('pocketmic_last_email');
  if (savedName && nameInput && !nameInput.value) nameInput.value = savedName;
  if (savedEmail && emailInput && !emailInput.value) emailInput.value = savedEmail;

  roomCodeInput.addEventListener('input', () => {
    inspectPublicRoom(roomCodeInput.value);
  });

  raiseHandBtn.addEventListener('click', () => {
    const topic = topicInput.value.trim();
    socket.emit('raise-hand', { roomCode, name: userName, topic });
  });

  lowerHandBtn.addEventListener('click', () => {
    socket.emit('lower-hand', { roomCode });
    setQueueUI(false);
  });

  activateMicBtn.addEventListener('click', () => {
    activateMicAndConnect();
  });

  modePttBtn.addEventListener('click', () => setMicMode('ptt'));
  modeHandsfreeBtn.addEventListener('click', () => setMicMode('handsfree'));

  // Push-to-Talk Pointer Events (prevent mobile long-press context menu)
  pttButton.addEventListener('contextmenu', (e) => e.preventDefault());

  pttButton.addEventListener('pointerdown', (e) => {
    if (pttButton.disabled) return;
    e.preventDefault();
    if (micMode === 'ptt') {
      try {
        pttButton.setPointerCapture(e.pointerId);
      } catch (_err) {
        // ignore if unsupported
      }
      setTalkingState(true);
    }
  });

  const endPttHold = () => {
    if (micMode === 'ptt') {
      // Immediately disable the outgoing audio track to stop trailing room sound
      if (audioTrack) {
        audioTrack.enabled = false;
      }
      if (isTalking) {
        setTalkingState(false);
      }
    }
  };

  pttButton.addEventListener('pointerup', endPttHold);
  pttButton.addEventListener('pointercancel', endPttHold);
  pttButton.addEventListener('lostpointercapture', endPttHold);
  window.addEventListener('blur', endPttHold);

  pttButton.addEventListener('click', () => {
    if (pttButton.disabled) return;
    if (micMode === 'handsfree') {
      setTalkingState(!isTalking);
    }
  });

  releaseMicBtn.addEventListener('click', () => {
    teardownMicSession();
    socket.emit('speaker-release-mic', { roomCode });
    showScreen(screenWaiting);
  });

  // Auto-fill ?room=XXXXXX from QR scan URL
  const params = new URLSearchParams(window.location.search);
  const urlRoom = params.get('room');
  if (urlRoom) {
    roomCodeInput.value = urlRoom.trim().toUpperCase().slice(0, 8);
    inspectPublicRoom(roomCodeInput.value);
  }
})();
