(() => {
  'use strict';

  let iceServers = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];

  const HOST_SESSION_KEY = 'pocketmic_host_session';
  const urlParams = new URLSearchParams(window.location.search);
  const eventIdParam = urlParams.get('eventId') || '';

  // DOM References
  const eventTitleBadge = document.getElementById('event-title-badge');
  const pinProtectedBadge = document.getElementById('pin-protected-badge');
  const socketStatusBadge = document.getElementById('socket-status-badge');
  const audioStatusBadge = document.getElementById('audio-status-badge');
  const audioUnlockBanner = document.getElementById('audio-unlock-banner');
  const initAudioBtn = document.getElementById('init-audio-btn');
  const endRoomBtn = document.getElementById('end-room-btn');
  const newRoomBtn = document.getElementById('new-room-btn');

  const stageLiveBadge = document.getElementById('stage-live-badge');
  const speakerPttBadge = document.getElementById('speaker-ptt-badge');
  const speakerTimerBadge = document.getElementById('speaker-timer-badge');
  const iceModeLabel = document.getElementById('ice-mode-label');
  const activeSpeakerNameEl = document.getElementById('active-speaker-name');
  const activeSpeakerTopicEl = document.getElementById('active-speaker-topic');
  const hostPttBtn = document.getElementById('host-ptt-btn');
  const cutMicBtn = document.getElementById('cut-mic-btn');

  const canvas = document.getElementById('audio-visualizer');
  const canvasCtx = canvas.getContext('2d');
  const remoteAudioEl = document.getElementById('remote-audio');

  const masterVolumeSlider = document.getElementById('master-volume');
  const volumePercentEl = document.getElementById('volume-percent');
  const gainNodeReadoutEl = document.getElementById('gain-node-readout');
  const muteToggleBtn = document.getElementById('mute-toggle-btn');
  const dspToggleBtn = document.getElementById('dsp-toggle-btn');
  const dspPresetSelect = document.getElementById('dsp-preset-select');
  const calibrateNoiseBtn = document.getElementById('calibrate-noise-btn');
  const dspStatusLabel = document.getElementById('dsp-status-label');
  const nodeHpfEl = document.getElementById('node-hpf');
  const nodeLpfEl = document.getElementById('node-lpf');
  const nodeCompEl = document.getElementById('node-comp');
  const nodeGateEl = document.getElementById('node-gate');
  const gateThresholdSlider = document.getElementById('gate-threshold');
  const gateThresholdValueEl = document.getElementById('gate-threshold-value');
  const gateStatePillEl = document.getElementById('gate-state-pill');

  const statRttEl = document.getElementById('stat-rtt');
  const statBitrateEl = document.getElementById('stat-bitrate');
  const statLostEl = document.getElementById('stat-lost');
  const statIceEl = document.getElementById('stat-ice');

  const audienceCountBadge = document.getElementById('audience-count-badge');
  const roomCodeDisplay = document.getElementById('room-code-display');
  const copyCodeBtn = document.getElementById('copy-code-btn');
  const qrImage = document.getElementById('qr-image');
  const joinUrlInput = document.getElementById('join-url-input');
  const copyUrlBtn = document.getElementById('copy-url-btn');
  const baseUrlInput = document.getElementById('base-url-input');
  const applyBaseUrlBtn = document.getElementById('apply-base-url-btn');

  const queueCountBadge = document.getElementById('queue-count-badge');
  const sortQueueBtn = document.getElementById('sort-queue-btn');
  const hostModeToggleBtn = document.getElementById('host-mode-toggle');
  const moderatorCountBadge = document.getElementById('moderator-count-badge');
  const moderatorUrlInput = document.getElementById('moderator-url-input');
  const copyModeratorBtn = document.getElementById('copy-moderator-btn');
  const voiceCmdBtn = document.getElementById('voice-cmd-btn');
  const voiceCmdStatus = document.getElementById('voice-cmd-status');
  const openStageDisplayBtn = document.getElementById('open-stage-display-btn');
  const queueListEl = document.getElementById('queue-list');
  const backstageCountBadge = document.getElementById('backstage-count-badge');
  const backstageUrlInput = document.getElementById('backstage-url-input');
  const copyBackstageBtn = document.getElementById('copy-backstage-btn');
  const backstageListEl = document.getElementById('backstage-list');
  const toastContainer = document.getElementById('toast-container');

  // Application State
  const socket = io();
  let roomCode = '';
  let hostToken = '';
  let listenerKey = '';
  let moderatorKey = '';
  let maxBackstageListeners = 10;
  let speakerTimeLimitSec = 0;
  let customBaseUrl = window.location.origin;
  let currentQueue = [];
  let sortByUpvotes = false;
  let activeSpeaker = null;
  let speakerCountdownInterval = null;
  const backstagePeers = new Map();
  const pendingBackstageListeners = new Set();
  const pendingBackstageIce = new Map();

  // Web Audio DSP State
  let audioContext = null;
  let highPassFilter = null;
  let highPassFilter2 = null;
  let presenceFilter = null;
  let lowPassFilter = null;
  let preampGainNode = null;
  let compressor = null;
  let inputAnalyser = null;
  let gateGainNode = null;
  let gainNode = null;
  let outputLimiter = null;
  let backstageLimiter = null;
  let backstageStreamDest = null;
  let hostTalkbackGain = null;
  let hostTalkbackDest = null;
  let hostMicStream = null;
  let hostMicTrack = null;
  let hostMicSource = null;
  let isHostTalking = false;
  let analyser = null;
  let sourceNode = null;
  let masterGainValue = 1.8;
  let preampGainValue = 2.0;
  let gateThreshold = 0.025;
  let gateHoldMs = 95;
  let lastVoiceAboveGateAt = 0;
  let isGateOpen = true;
  let gateTimeBuffer = null;
  let isMuted = false;
  let dspEnabled = true;
  let currentPreset = 'auditorium';

  const DSP_PRESETS = {
    auditorium: {
      label: 'Auditorium Clear',
      hpf: 180,
      presenceGain: 6.0,
      presenceFreq: 2300,
      lpf: 5800,
      preamp: 2.0,
      gate: 0.025,
      holdMs: 95,
    },
    noisy: {
      label: 'Noisy Crowd Cut',
      hpf: 240,
      presenceGain: 7.5,
      presenceFreq: 2500,
      lpf: 4800,
      preamp: 2.4,
      gate: 0.045,
      holdMs: 75,
    },
    'echo-guard': {
      label: 'Same-Room Echo Guard',
      hpf: 220,
      presenceGain: 5.0,
      presenceFreq: 2200,
      lpf: 4500,
      preamp: 1.8,
      gate: 0.038,
      holdMs: 65,
    },
  };

  // WebRTC Peer State
  let peerConnection = null;
  let remoteStream = null;
  let remoteDescriptionSet = false;
  let pendingIceCandidates = [];
  let statsTimer = null;
  let prevStats = { bytesReceived: 0, timestamp: 0 };

  function showToast(message, type = 'info') {
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.textContent = message;
    toastContainer.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 3600);
  }

  function formatWaitTime(requestedAt) {
    const seconds = Math.max(0, Math.floor((Date.now() - requestedAt) / 1000));
    const mins = String(Math.floor(seconds / 60)).padStart(2, '0');
    const secs = String(seconds % 60).padStart(2, '0');
    return `${mins}:${secs}`;
  }

  // ========================
  // Web Audio DSP Pipeline
  // ========================
  function disconnectSourceNode() {
    if (sourceNode) {
      try {
        sourceNode.disconnect();
      } catch (_e) {
        // ignore if already disconnected
      }
      sourceNode = null;
    }
  }

  function setupAudioNodes() {
    if (!audioContext) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      audioContext = new AudioCtx();

      // Cascaded 24 dB/oct high-pass cuts AC hum, room boom, and table rumble
      highPassFilter = audioContext.createBiquadFilter();
      highPassFilter.type = 'highpass';
      highPassFilter.frequency.value = 180;
      highPassFilter.Q.value = 0.707;

      highPassFilter2 = audioContext.createBiquadFilter();
      highPassFilter2.type = 'highpass';
      highPassFilter2.frequency.value = 180;
      highPassFilter2.Q.value = 0.707;

      // Vocal presence boost (+6 dB @ 2.3 kHz) cuts speech clearly through background noise
      presenceFilter = audioContext.createBiquadFilter();
      presenceFilter.type = 'peaking';
      presenceFilter.frequency.value = 2300;
      presenceFilter.Q.value = 0.85;
      presenceFilter.gain.value = 6.0;

      // 5.8 kHz low-pass preserves vocal crispness while cutting high feedback screech
      lowPassFilter = audioContext.createBiquadFilter();
      lowPassFilter.type = 'lowpass';
      lowPassFilter.frequency.value = 5800;
      lowPassFilter.Q.value = 0.707;

      // Clean voice preamp boosts quiet phone mics before leveling
      preampGainNode = audioContext.createGain();
      preampGainNode.gain.value = preampGainValue;

      // Broadcast voice compressor levels soft & loud speech smoothly
      compressor = audioContext.createDynamicsCompressor();
      compressor.threshold.value = -16;
      compressor.knee.value = 12;
      compressor.ratio.value = 6;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.14;

      // Pre-gate input analyser measures live RMS before the noise gate closes
      inputAnalyser = audioContext.createAnalyser();
      inputAnalyser.fftSize = 256;
      gateTimeBuffer = new Float32Array(inputAnalyser.fftSize);

      // Smart noise gate / expander attenuates ambient chatter & echo tails by -34 dB
      gateGainNode = audioContext.createGain();
      gateGainNode.gain.value = 1.0;

      // Master stage gain (0-300%)
      gainNode = audioContext.createGain();
      gainNode.gain.value = isMuted ? 0 : masterGainValue;

      // Brickwall safety limiter prevents stage speaker clipping/screeching at high gain
      outputLimiter = audioContext.createDynamicsCompressor();
      outputLimiter.threshold.value = -2.0;
      outputLimiter.knee.value = 0;
      outputLimiter.ratio.value = 20;
      outputLimiter.attack.value = 0.001;
      outputLimiter.release.value = 0.08;

      // Post-limiter analyser for 60 FPS visualizer
      analyser = audioContext.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.8;

      // Independent backstage broadcast limiter + MediaStreamDestination (unaffected by Mute Stage)
      backstageLimiter = audioContext.createDynamicsCompressor();
      backstageLimiter.threshold.value = -2.0;
      backstageLimiter.knee.value = 0;
      backstageLimiter.ratio.value = 20;
      backstageLimiter.attack.value = 0.001;
      backstageLimiter.release.value = 0.08;
      backstageStreamDest = audioContext.createMediaStreamDestination();

      // Host 2-way Talkback bus (routes to 10 team monitors + active speaker return track, NEVER to local stage speakers)
      hostTalkbackGain = audioContext.createGain();
      hostTalkbackGain.gain.value = 0;
      hostTalkbackDest = audioContext.createMediaStreamDestination();
      hostTalkbackGain.connect(backstageLimiter);
      hostTalkbackGain.connect(hostTalkbackDest);

      // Wire studio DSP chain:
      // Source -> HPF1 -> HPF2 -> VoicePresence -> LPF -> Preamp -> Compressor -> InputAnalyser -> Gate -> [Stage + Backstage]
      highPassFilter.connect(highPassFilter2);
      highPassFilter2.connect(presenceFilter);
      presenceFilter.connect(lowPassFilter);
      lowPassFilter.connect(preampGainNode);
      preampGainNode.connect(compressor);
      compressor.connect(inputAnalyser);
      inputAnalyser.connect(gateGainNode);

      // Stage speaker path
      gateGainNode.connect(gainNode);
      gainNode.connect(outputLimiter);
      outputLimiter.connect(analyser);
      analyser.connect(audioContext.destination);

      // Backstage 10-listener path
      gateGainNode.connect(backstageLimiter);
      backstageLimiter.connect(backstageStreamDest);
    }
  }

  function applyDspPreset(presetKey, showNotice = true) {
    if (presetKey === 'bypass') {
      dspEnabled = false;
      currentPreset = 'bypass';
      routeSourceThroughDsp();
      updateDspControlsUI();
      if (showNotice) showToast('DSP bypassed (Raw WebRTC audio).', 'warn');
      return;
    }

    const preset = DSP_PRESETS[presetKey] || DSP_PRESETS.auditorium;
    currentPreset = presetKey;
    dspEnabled = true;
    preampGainValue = preset.preamp;
    gateThreshold = preset.gate;
    gateHoldMs = preset.holdMs;

    if (gateThresholdSlider) {
      gateThresholdSlider.value = String(gateThreshold);
    }

    if (audioContext && highPassFilter && highPassFilter2 && presenceFilter && lowPassFilter && preampGainNode) {
      const t = audioContext.currentTime;
      highPassFilter.frequency.setTargetAtTime(preset.hpf, t, 0.02);
      highPassFilter2.frequency.setTargetAtTime(preset.hpf, t, 0.02);
      presenceFilter.frequency.setTargetAtTime(preset.presenceFreq, t, 0.02);
      presenceFilter.gain.setTargetAtTime(preset.presenceGain, t, 0.02);
      lowPassFilter.frequency.setTargetAtTime(preset.lpf, t, 0.02);
      preampGainNode.gain.setTargetAtTime(preset.preamp, t, 0.02);
    }

    routeSourceThroughDsp();
    updateDspControlsUI();
    if (showNotice) {
      showToast(`Audio preset: ${preset.label}`, 'success');
    }
  }

  async function unlockStageAudio() {
    window.PocketMicWakeLock?.enable();
    try {
      setupAudioNodes();
      if (audioContext.state === 'suspended') {
        await audioContext.resume();
      }
      updateAudioStatusUI();
      if (remoteStream && !sourceNode) {
        attachStreamToDsp(remoteStream);
      }
      flushPendingBackstageListeners();
    } catch (err) {
      console.error('Failed to unlock AudioContext:', err);
      showToast('Could not initialize stage audio. Click Initialize Stage Audio again.', 'error');
    }
  }

  function updateAudioStatusUI() {
    const unlocked = audioContext && audioContext.state === 'running';
    if (unlocked) {
      audioUnlockBanner.classList.add('hidden');
      audioStatusBadge.textContent = 'Stage Audio Ready';
      audioStatusBadge.className = 'badge badge-live';
    } else {
      audioUnlockBanner.classList.remove('hidden');
      audioStatusBadge.textContent = 'Audio Locked';
      audioStatusBadge.className = 'badge badge-standby';
    }
  }

  function routeSourceThroughDsp() {
    if (!sourceNode || !audioContext) return;
    try {
      sourceNode.disconnect();
    } catch (_e) {
      // Safe no-op if not connected
    }

    if (dspEnabled) {
      sourceNode.connect(highPassFilter);
    } else {
      if (gateGainNode) {
        gateGainNode.gain.setTargetAtTime(1, audioContext.currentTime, 0.01);
      }
      sourceNode.connect(gainNode);
      if (backstageLimiter) {
        sourceNode.connect(backstageLimiter);
      }
    }
  }

  function attachStreamToDsp(stream) {
    setupAudioNodes();
    disconnectSourceNode();

    lastVoiceAboveGateAt = performance.now();
    isGateOpen = true;
    if (gateGainNode && audioContext) {
      gateGainNode.gain.setTargetAtTime(1, audioContext.currentTime, 0.01);
    }

    sourceNode = audioContext.createMediaStreamSource(stream);
    routeSourceThroughDsp();
  }

  function updateDspControlsUI() {
    const pct = Math.round(masterGainValue * 100);
    volumePercentEl.textContent = `${pct}%`;
    gainNodeReadoutEl.textContent = isMuted ? 'MUTED' : `${pct}%`;

    if (gainNode && audioContext) {
      const targetGain = isMuted ? 0 : masterGainValue;
      gainNode.gain.setTargetAtTime(targetGain, audioContext.currentTime, 0.015);
    }

    muteToggleBtn.textContent = isMuted ? 'Unmute Stage' : 'Mute Stage';
    muteToggleBtn.classList.toggle('muted', isMuted);

    dspToggleBtn.textContent = dspEnabled ? 'Voice DSP: ON' : 'Voice DSP: BYPASS';
    dspToggleBtn.classList.toggle('active', dspEnabled);

    if (dspPresetSelect) {
      dspPresetSelect.value = dspEnabled ? currentPreset : 'bypass';
    }

    dspStatusLabel.textContent = dspEnabled
      ? (DSP_PRESETS[currentPreset]?.label || 'Voice DSP Active')
      : 'DSP Bypassed';
    dspStatusLabel.className = dspEnabled ? 'badge badge-live' : 'badge badge-standby';

    nodeHpfEl.classList.toggle('bypassed', !dspEnabled);
    nodeLpfEl.classList.toggle('bypassed', !dspEnabled);
    nodeCompEl.classList.toggle('bypassed', !dspEnabled);
    nodeGateEl.classList.toggle('bypassed', !dspEnabled);
    gateThresholdValueEl.textContent = gateThreshold.toFixed(3);
  }

  function calibrateNoiseFloor() {
    if (!inputAnalyser || !gateTimeBuffer || !activeSpeaker) {
      showToast('Connect an active speaker first, keep room quiet for 1s, then calibrate.', 'warn');
      return;
    }

    if (calibrateNoiseBtn) {
      calibrateNoiseBtn.disabled = true;
      calibrateNoiseBtn.textContent = 'Listening...';
    }

    const samples = [];
    const sampleTimer = setInterval(() => {
      inputAnalyser.getFloatTimeDomainData(gateTimeBuffer);
      let sumSq = 0;
      for (let i = 0; i < gateTimeBuffer.length; i += 1) {
        const s = gateTimeBuffer[i];
        sumSq += s * s;
      }
      samples.push(Math.sqrt(sumSq / gateTimeBuffer.length));
    }, 60);

    setTimeout(() => {
      clearInterval(sampleTimer);
      if (calibrateNoiseBtn) {
        calibrateNoiseBtn.disabled = false;
        calibrateNoiseBtn.textContent = 'Auto-Calibrate Room';
      }
      if (samples.length === 0) return;
      const avg = samples.reduce((a, b) => a + b, 0) / samples.length;
      const nextThreshold = Math.min(0.11, Math.max(0.015, Number((avg * 1.45).toFixed(3))));
      gateThreshold = nextThreshold;
      if (gateThresholdSlider) gateThresholdSlider.value = String(nextThreshold);
      updateDspControlsUI();
      showToast(`Noise gate calibrated to ${nextThreshold.toFixed(3)} above room noise.`, 'success');
    }, 850);
  }

  function updateNoiseGate() {
    if (!audioContext || !inputAnalyser || !gateGainNode || !gateTimeBuffer) return;

    const nowAudio = audioContext.currentTime;
    if (!dspEnabled || !activeSpeaker || gateThreshold <= 0) {
      if (!isGateOpen) {
        isGateOpen = true;
      }
      gateGainNode.gain.setTargetAtTime(1, nowAudio, 0.004);
      gateStatePillEl.textContent = dspEnabled ? 'OPEN' : 'BYPASS';
      gateStatePillEl.style.color = dspEnabled ? '#34d399' : '#94a3b8';
      return;
    }

    inputAnalyser.getFloatTimeDomainData(gateTimeBuffer);
    let sumSq = 0;
    for (let i = 0; i < gateTimeBuffer.length; i += 1) {
      const sample = gateTimeBuffer[i];
      sumSq += sample * sample;
    }
    const rms = Math.sqrt(sumSq / gateTimeBuffer.length);
    const nowMs = performance.now();

    if (rms >= gateThreshold) {
      lastVoiceAboveGateAt = nowMs;
      if (!isGateOpen) {
        isGateOpen = true;
      }
      // Fast 8ms attack keeps initial consonants crisp
      gateGainNode.gain.setTargetAtTime(1, nowAudio, 0.003);
      gateStatePillEl.textContent = 'OPEN';
      gateStatePillEl.style.color = '#34d399';
    } else if (nowMs - lastVoiceAboveGateAt > gateHoldMs) {
      if (isGateOpen) {
        isGateOpen = false;
      }
      // Smoothly attenuate background chatter & echo tails by -34 dB (0.02)
      gateGainNode.gain.setTargetAtTime(0.02, nowAudio, 0.018);
      gateStatePillEl.textContent = 'GATED';
      gateStatePillEl.style.color = '#f59e0b';
    }
  }

  // ========================
  // 60 FPS Canvas Visualizer
  // ========================
  function resizeCanvas() {
    const rect = canvas.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(300, Math.floor(rect.width * dpr));
    canvas.height = Math.max(150, Math.floor(rect.height * dpr));
  }

  function drawVisualizer() {
    requestAnimationFrame(drawVisualizer);
    updateNoiseGate();

    const width = canvas.width;
    const height = canvas.height;
    canvasCtx.clearRect(0, 0, width, height);

    // Subtle background grid lines
    canvasCtx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    canvasCtx.lineWidth = 1;
    for (let y = 0.25; y < 1; y += 0.25) {
      canvasCtx.beginPath();
      canvasCtx.moveTo(0, height * y);
      canvasCtx.lineTo(width, height * y);
      canvasCtx.stroke();
    }

    if (!analyser || !activeSpeaker) {
      // Baseline idle waveform
      canvasCtx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
      canvasCtx.lineWidth = 1.5;
      canvasCtx.beginPath();
      canvasCtx.moveTo(0, height / 2);
      canvasCtx.lineTo(width, height / 2);
      canvasCtx.stroke();
      return;
    }

    const bufferLength = analyser.frequencyBinCount;
    const freqData = new Uint8Array(bufferLength);
    const timeData = new Uint8Array(bufferLength);
    analyser.getByteFrequencyData(freqData);
    analyser.getByteTimeDomainData(timeData);

    // Frequency Spectrum Bars
    const barCount = Math.min(48, bufferLength);
    const barWidth = width / barCount;
    for (let i = 0; i < barCount; i += 1) {
      const value = freqData[i] / 255;
      const barHeight = value * (height * 0.78);
      const x = i * barWidth + 2;
      const y = height - barHeight;

      const grad = canvasCtx.createLinearGradient(0, y, 0, height);
      grad.addColorStop(0, activeSpeaker.isTalking ? 'rgba(16, 185, 129, 0.85)' : 'rgba(244, 244, 245, 0.35)');
      grad.addColorStop(1, 'rgba(255, 255, 255, 0.04)');
      canvasCtx.fillStyle = grad;
      canvasCtx.fillRect(x, y, Math.max(2, barWidth - 4), barHeight);
    }

    // Time-domain Waveform Overlay
    canvasCtx.lineWidth = 2;
    canvasCtx.strokeStyle = activeSpeaker.isTalking ? '#34d399' : '#a1a1aa';
    canvasCtx.beginPath();
    const sliceWidth = width / bufferLength;
    let x = 0;
    for (let i = 0; i < bufferLength; i += 1) {
      const v = timeData[i] / 128.0;
      const y = (v * height) / 2;
      if (i === 0) {
        canvasCtx.moveTo(x, y);
      } else {
        canvasCtx.lineTo(x, y);
      }
      x += sliceWidth;
    }
    canvasCtx.stroke();
  }

  // ========================
  // WebRTC Receiver & Telemetry
  // ========================
  function resetTelemetryUI() {
    statRttEl.textContent = '-- ms';
    statBitrateEl.textContent = '-- kbps';
    statLostEl.textContent = '0';
    statIceEl.textContent = 'idle';
  }

  function teardownPeer() {
    if (statsTimer) {
      clearInterval(statsTimer);
      statsTimer = null;
    }
    prevStats = { bytesReceived: 0, timestamp: 0 };

    disconnectSourceNode();

    if (remoteStream) {
      remoteStream.getTracks().forEach((track) => track.stop());
      remoteStream = null;
    }

    remoteAudioEl.muted = true;
    remoteAudioEl.volume = 0;
    remoteAudioEl.srcObject = null;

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
    resetTelemetryUI();
  }

  function startTelemetryPolling() {
    if (statsTimer) clearInterval(statsTimer);

    statsTimer = setInterval(async () => {
      if (!peerConnection) return;
      statIceEl.textContent = peerConnection.iceConnectionState || 'unknown';

      try {
        const stats = await peerConnection.getStats();
        let rttMs = null;
        let bitrateKbps = null;
        let packetsLost = 0;

        stats.forEach((report) => {
          if (report.type === 'inbound-rtp' && report.kind === 'audio') {
            packetsLost = report.packetsLost || 0;
            if (prevStats.timestamp > 0 && report.timestamp > prevStats.timestamp) {
              const deltaBytes = (report.bytesReceived || 0) - prevStats.bytesReceived;
              const deltaMs = report.timestamp - prevStats.timestamp;
              if (deltaBytes >= 0 && deltaMs > 0) {
                bitrateKbps = Math.round((deltaBytes * 8) / deltaMs);
              }
            }
            prevStats = {
              bytesReceived: report.bytesReceived || 0,
              timestamp: report.timestamp || 0,
            };
          }

          if (
            report.type === 'candidate-pair' &&
            (report.state === 'succeeded' || report.nominated) &&
            typeof report.currentRoundTripTime === 'number'
          ) {
            rttMs = Math.round(report.currentRoundTripTime * 1000);
          }

          if (
            rttMs === null &&
            report.type === 'remote-inbound-rtp' &&
            typeof report.roundTripTime === 'number'
          ) {
            rttMs = Math.round(report.roundTripTime * 1000);
          }
        });

        if (rttMs !== null) statRttEl.textContent = `${rttMs} ms`;
        if (bitrateKbps !== null) statBitrateEl.textContent = `${bitrateKbps} kbps`;
        statLostEl.textContent = String(packetsLost);
      } catch (err) {
        console.warn('Stats polling error:', err);
      }
    }, 1000);
  }

  async function refreshIceConfig() {
    try {
      const res = await fetch('/api/ice-config');
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
        iceServers = data.iceServers;
      }
      if (iceModeLabel) {
        iceModeLabel.textContent = data.hasTurn ? '1000ms getStats() · STUN + TURN' : '1000ms getStats() · STUN';
      }
    } catch (_err) {
      // keep default STUN fallback
    }
  }

  async function detectOfflineLanBase() {
    try {
      const res = await fetch('/api/health');
      if (!res.ok) return;
      const data = await res.json();
      const isLocalhost =
        window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
      if (isLocalhost && data.lanUrl) {
        customBaseUrl = data.lanUrl;
        if (baseUrlInput) baseUrlInput.value = data.lanUrl;
        updateQrAndLink();
      }
    } catch (_err) {
      // ignore
    }
  }

  refreshIceConfig();
  detectOfflineLanBase();

  async function ensureHostMic() {
    await unlockStageAudio();
    if (hostMicStream && hostMicTrack && hostMicTrack.readyState === 'live') {
      return true;
    }
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      showToast('Microphone API requires HTTPS or localhost.', 'error');
      return false;
    }
    try {
      hostMicStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      hostMicTrack = hostMicStream.getAudioTracks()[0] || null;
      if (hostMicTrack) hostMicTrack.enabled = false;
      if (hostMicSource) {
        try { hostMicSource.disconnect(); } catch (_err) {}
      }
      hostMicSource = audioContext.createMediaStreamSource(hostMicStream);
      hostMicSource.connect(hostTalkbackGain);
      return true;
    } catch (err) {
      showToast('Host microphone permission denied or unavailable.', 'error');
      return false;
    }
  }

  async function startHostTalkback() {
    if (!hostPttBtn || isHostTalking) return;
    const ready = await ensureHostMic();
    if (!ready || !hostMicTrack) return;

    isHostTalking = true;
    hostMicTrack.enabled = true;
    if (hostTalkbackGain && audioContext) {
      hostTalkbackGain.gain.setTargetAtTime(1.0, audioContext.currentTime, 0.01);
    }
    hostPttBtn.className = 'btn btn-success btn-lg';
    hostPttBtn.textContent = 'Talking to Team...';
    if (roomCode) {
      socket.emit('host-ptt-status', { roomCode, isTalking: true });
    }
  }

  function stopHostTalkback() {
    if (hostMicTrack) {
      hostMicTrack.enabled = false;
    }
    if (hostTalkbackGain && audioContext) {
      hostTalkbackGain.gain.setTargetAtTime(0, audioContext.currentTime, 0.01);
    }
    if (!isHostTalking) return;
    isHostTalking = false;
    if (hostPttBtn) {
      hostPttBtn.className = 'btn btn-primary btn-lg';
      hostPttBtn.textContent = 'Hold to Talk Back';
    }
    if (roomCode) {
      socket.emit('host-ptt-status', { roomCode, isTalking: false });
    }
  }

  async function handleWebRtcOffer(fromSocketId, offer) {
    try {
      teardownPeer();
      await unlockStageAudio();

      peerConnection = new RTCPeerConnection({ iceServers, iceCandidatePoolSize: 4 });

      peerConnection.onicecandidate = (event) => {
        if (event.candidate) {
          socket.emit('webrtc-ice-candidate', {
            roomCode,
            targetSocketId: fromSocketId,
            candidate: event.candidate,
          });
        }
      };

      peerConnection.oniceconnectionstatechange = () => {
        if (!peerConnection) return;
        const state = peerConnection.iceConnectionState;
        statIceEl.textContent = state;
        if (state === 'failed') {
          showToast('WebRTC ICE connection failed. Ask speaker to re-approve or check network.', 'error');
        }
      };

      peerConnection.ontrack = (event) => {
        remoteStream = event.streams[0] || new MediaStream([event.track]);

        // Critical Chrome workaround: attach stream to hidden muted <audio> with volume=0
        // so Chrome pumps WebRTC audio frames into MediaStreamAudioSourceNode without double playback.
        remoteAudioEl.muted = true;
        remoteAudioEl.volume = 0;
        remoteAudioEl.autoplay = true;
        remoteAudioEl.srcObject = remoteStream;
        remoteAudioEl.play().catch((err) => {
          console.warn('Hidden remote audio play notice:', err);
        });

        attachStreamToDsp(remoteStream);
      };

      await peerConnection.setRemoteDescription(new RTCSessionDescription(offer));
      remoteDescriptionSet = true;

      // Attach Host Talkback return stream onto bidirectional audio transceiver so active speaker hears Host
      const talkbackTrack = hostTalkbackDest?.stream?.getAudioTracks()[0];
      if (talkbackTrack) {
        const audioTx = peerConnection.getTransceivers().find((t) => t.receiver?.track?.kind === 'audio');
        if (audioTx && audioTx.sender) {
          audioTx.direction = 'sendrecv';
          await audioTx.sender.replaceTrack(talkbackTrack).catch(() => {});
        } else {
          peerConnection.addTrack(talkbackTrack, hostTalkbackDest.stream);
        }
      }

      for (const candidate of pendingIceCandidates) {
        await peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
      }
      pendingIceCandidates = [];

      const answer = await peerConnection.createAnswer();
      await peerConnection.setLocalDescription(answer);

      socket.emit('webrtc-answer', {
        roomCode,
        targetSocketId: fromSocketId,
        answer,
      });

      startTelemetryPolling();
    } catch (err) {
      console.error('WebRTC offer handling error:', err);
      showToast('Failed to establish audio connection with speaker.', 'error');
    }
  }

  // ========================
  // Backstage 10-Listener Relay
  // ========================
  function teardownBackstagePeer(listenerSocketId) {
    const pc = backstagePeers.get(listenerSocketId);
    if (pc) {
      pc.onicecandidate = null;
      pc.oniceconnectionstatechange = null;
      try {
        pc.close();
      } catch (_err) {
        // ignore
      }
      backstagePeers.delete(listenerSocketId);
    }
    pendingBackstageIce.delete(listenerSocketId);
    pendingBackstageListeners.delete(listenerSocketId);
  }

  function teardownAllBackstagePeers() {
    Array.from(backstagePeers.keys()).forEach(teardownBackstagePeer);
    pendingBackstageListeners.clear();
    pendingBackstageIce.clear();
  }

  async function connectBackstageListener(listenerSocketId) {
    if (!listenerSocketId) return;
    setupAudioNodes();

    if (!backstageStreamDest || !backstageStreamDest.stream) {
      pendingBackstageListeners.add(listenerSocketId);
      return;
    }

    const track = backstageStreamDest.stream.getAudioTracks()[0];
    if (!track) {
      pendingBackstageListeners.add(listenerSocketId);
      return;
    }

    teardownBackstagePeer(listenerSocketId);

    try {
      const pc = new RTCPeerConnection({ iceServers, iceCandidatePoolSize: 4 });
      backstagePeers.set(listenerSocketId, pc);
      pc.addTrack(track, backstageStreamDest.stream);

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          socket.emit('backstage-ice-candidate', {
            roomCode,
            targetSocketId: listenerSocketId,
            candidate: event.candidate,
          });
        }
      };

      pc.oniceconnectionstatechange = () => {
        if (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'closed') {
          teardownBackstagePeer(listenerSocketId);
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      socket.emit('backstage-webrtc-offer', {
        roomCode,
        targetSocketId: listenerSocketId,
        offer: pc.localDescription || offer,
      });
    } catch (err) {
      console.warn('Backstage WebRTC offer failed:', err);
    }
  }

  function flushPendingBackstageListeners() {
    if (!backstageStreamDest) return;
    const ids = Array.from(pendingBackstageListeners);
    pendingBackstageListeners.clear();
    ids.forEach((id) => connectBackstageListener(id));
  }

  function renderBackstageList(count = 0, max = 10, listeners = []) {
    if (!backstageCountBadge || !backstageListEl) return;
    backstageCountBadge.textContent = `${count} / ${max} Listening`;
    backstageCountBadge.className = count > 0 ? 'badge badge-live' : 'badge badge-idle';

    backstageListEl.innerHTML = '';
    if (!listeners || listeners.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'queue-empty';
      empty.style.padding = '14px';
      empty.textContent = 'No backstage monitors connected yet.';
      backstageListEl.appendChild(empty);
      return;
    }

    listeners.forEach((item) => {
      const row = document.createElement('div');
      row.className = 'preview-queue-row';

      const nameEl = document.createElement('span');
      nameEl.textContent = item.name || 'Backstage Team';

      const kickBtn = document.createElement('button');
      kickBtn.type = 'button';
      kickBtn.className = 'btn btn-ghost btn-sm';
      kickBtn.textContent = 'Remove';
      kickBtn.addEventListener('click', () => {
        socket.emit('host-kick-backstage', { roomCode, targetSocketId: item.socketId });
      });

      row.appendChild(nameEl);
      row.appendChild(kickBtn);
      backstageListEl.appendChild(row);
    });
  }

  // ========================
  // QR Code & Room Helpers
  // ========================
  async function updateQrAndLink() {
    if (!roomCode) return;
    const cleanBase = customBaseUrl.replace(/\/+$/, '');
    const joinUrl = `${cleanBase}/audience.html?room=${encodeURIComponent(roomCode)}`;
    joinUrlInput.value = joinUrl;

    if (backstageUrlInput && listenerKey) {
      backstageUrlInput.value = `${cleanBase}/listen.html?room=${encodeURIComponent(roomCode)}&key=${encodeURIComponent(listenerKey)}`;
    }
    if (moderatorUrlInput && moderatorKey) {
      moderatorUrlInput.value = `${cleanBase}/moderator.html?room=${encodeURIComponent(roomCode)}&key=${encodeURIComponent(moderatorKey)}`;
    }
    if (openStageDisplayBtn) {
      openStageDisplayBtn.href = `/stage.html?room=${encodeURIComponent(roomCode)}&base=${encodeURIComponent(cleanBase)}`;
    }

    try {
      const res = await fetch(`/api/qr?url=${encodeURIComponent(joinUrl)}`);
      if (!res.ok) throw new Error('QR API returned error');
      const data = await res.json();
      qrImage.src = data.dataUrl;
    } catch (err) {
      console.error('Failed to load QR code:', err);
      showToast('Could not generate QR code.', 'error');
    }
  }

  async function copyToClipboard(text, label) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`${label} copied to clipboard.`, 'success');
    } catch (_err) {
      showToast(`Unable to copy ${label.toLowerCase()}.`, 'warn');
    }
  }

  // ========================
  // Stage & Queue Rendering
  // ========================
  function updateSpeakerCountdown() {
    if (speakerCountdownInterval) {
      clearInterval(speakerCountdownInterval);
      speakerCountdownInterval = null;
    }

    if (!activeSpeaker || !speakerTimeLimitSec) {
      speakerTimerBadge.classList.add('hidden');
      return;
    }

    const approvedAt = activeSpeaker.approvedAt || Date.now();
    const renderTick = () => {
      const elapsed = Math.floor((Date.now() - approvedAt) / 1000);
      const remaining = Math.max(0, speakerTimeLimitSec - elapsed);
      const mins = String(Math.floor(remaining / 60)).padStart(2, '0');
      const secs = String(remaining % 60).padStart(2, '0');
      speakerTimerBadge.textContent = `${mins}:${secs}`;
      speakerTimerBadge.className =
        remaining <= 10 ? 'badge badge-danger mono' : 'badge badge-cyan mono';
    };

    speakerTimerBadge.classList.remove('hidden');
    renderTick();
    speakerCountdownInterval = setInterval(renderTick, 1000);
  }

  function renderActiveSpeakerUI() {
    updateSpeakerCountdown();
    if (!activeSpeaker) {
      stageLiveBadge.textContent = 'No Active Speaker';
      stageLiveBadge.className = 'badge badge-idle';
      speakerPttBadge.textContent = 'Standby';
      speakerPttBadge.className = 'badge badge-idle';
      activeSpeakerNameEl.textContent = 'Waiting for Speaker';
      activeSpeakerTopicEl.textContent = 'Approve a hand-raise from the queue to open the wireless mic.';
      cutMicBtn.disabled = true;
      return;
    }

    stageLiveBadge.textContent = 'Speaker On Air';
    stageLiveBadge.className = 'badge badge-live';
    activeSpeakerNameEl.textContent = activeSpeaker.email
      ? `${activeSpeaker.name} (${activeSpeaker.email})`
      : activeSpeaker.name;
    activeSpeakerTopicEl.textContent = activeSpeaker.topic || 'Live question';
    cutMicBtn.disabled = false;

    if (activeSpeaker.isTalking) {
      speakerPttBadge.innerHTML = '<span class="pulse-dot"></span> LIVE - SPEAKING';
      speakerPttBadge.className = 'badge badge-live';
    } else {
      speakerPttBadge.textContent = 'STANDBY - PTT RELEASED';
      speakerPttBadge.className = 'badge badge-standby';
    }
  }

  function renderQueue() {
    queueCountBadge.textContent = `${currentQueue.length} Waiting`;
    queueCountBadge.className = currentQueue.length > 0 ? 'badge badge-cyan' : 'badge badge-idle';
    queueListEl.innerHTML = '';

    if (currentQueue.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'queue-empty';
      empty.textContent = 'No raised hands yet. Audience members who scan the QR code will appear here.';
      queueListEl.appendChild(empty);
      return;
    }

    const displayQueue = sortByUpvotes
      ? [...currentQueue].sort((a, b) => (b.upvotes || 0) - (a.upvotes || 0))
      : currentQueue;

    displayQueue.forEach((item, index) => {
      const card = document.createElement('div');
      card.className = 'queue-item';

      const topRow = document.createElement('div');
      topRow.className = 'queue-item-top';

      const info = document.createElement('div');
      const nameEl = document.createElement('div');
      nameEl.className = 'queue-item-name';
      nameEl.textContent = `${index + 1}. ${item.name}`;

      info.appendChild(nameEl);

      if (item.email) {
        const emailEl = document.createElement('div');
        emailEl.className = 'mono';
        emailEl.style.fontSize = '0.75rem';
        emailEl.style.color = 'var(--text-muted)';
        emailEl.textContent = item.email;
        info.appendChild(emailEl);
      }

      const topicEl = document.createElement('div');
      topicEl.className = 'queue-item-topic';
      topicEl.textContent = item.topic || 'General question';

      info.appendChild(topicEl);

      const rightMeta = document.createElement('div');
      rightMeta.style.display = 'flex';
      rightMeta.style.alignItems = 'center';
      rightMeta.style.gap = '6px';

      if ((item.upvotes || 0) > 0) {
        const voteBadge = document.createElement('span');
        voteBadge.className = 'badge badge-live mono';
        voteBadge.textContent = `▲ ${item.upvotes}`;
        rightMeta.appendChild(voteBadge);
      }

      const timeEl = document.createElement('span');
      timeEl.className = 'queue-item-time';
      timeEl.dataset.requestedAt = String(item.requestedAt);
      timeEl.textContent = formatWaitTime(item.requestedAt);
      rightMeta.appendChild(timeEl);

      topRow.appendChild(info);
      topRow.appendChild(rightMeta);

      const actions = document.createElement('div');
      actions.className = 'queue-actions';

      const allowBtn = document.createElement('button');
      allowBtn.type = 'button';
      allowBtn.className = 'btn btn-success btn-sm';
      allowBtn.textContent = 'Allow Mic';
      allowBtn.addEventListener('click', () => {
        unlockStageAudio();
        socket.emit('host-approve-speaker', { roomCode, targetSocketId: item.socketId });
      });

      const topBtn = document.createElement('button');
      topBtn.type = 'button';
      topBtn.className = 'btn btn-warning btn-sm';
      topBtn.textContent = 'Move to Top';
      topBtn.disabled = index === 0;
      topBtn.addEventListener('click', () => {
        socket.emit('host-prioritize-speaker', { roomCode, targetSocketId: item.socketId });
      });

      const dismissBtn = document.createElement('button');
      dismissBtn.type = 'button';
      dismissBtn.className = 'btn btn-danger btn-sm';
      dismissBtn.textContent = 'Dismiss';
      dismissBtn.addEventListener('click', () => {
        socket.emit('host-remove-from-queue', { roomCode, targetSocketId: item.socketId });
      });

      const banBtn = document.createElement('button');
      banBtn.type = 'button';
      banBtn.className = 'btn btn-ghost btn-sm';
      banBtn.textContent = 'Ban';
      banBtn.addEventListener('click', () => {
        socket.emit('host-ban-audience', { roomCode, targetSocketId: item.socketId });
      });

      actions.appendChild(allowBtn);
      actions.appendChild(topBtn);
      actions.appendChild(dismissBtn);
      actions.appendChild(banBtn);

      card.appendChild(topRow);
      card.appendChild(actions);
      queueListEl.appendChild(card);
    });
  }

  // Update queue wait timers every second
  setInterval(() => {
    const timers = queueListEl.querySelectorAll('.queue-item-time[data-requested-at]');
    timers.forEach((el) => {
      const ts = Number(el.dataset.requestedAt);
      if (ts) el.textContent = formatWaitTime(ts);
    });
  }, 1000);

  // ========================
  // Socket.IO Event Handlers
  // ========================
  async function emitCreateOrRejoinRoom(forceNew = false) {
    let accessToken = '';
    if (window.PocketMicAuth) {
      accessToken = await window.PocketMicAuth.getAccessToken().catch(() => '');
      if (eventIdParam && !accessToken) {
        window.location.href = `/login.html?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
        return;
      }
    }

    let savedSession = null;
    if (!forceNew) {
      try {
        savedSession = JSON.parse(sessionStorage.getItem(HOST_SESSION_KEY) || 'null');
      } catch (_err) {
        savedSession = null;
      }
    }

    const canRejoin =
      savedSession &&
      savedSession.roomCode &&
      savedSession.hostToken &&
      (savedSession.eventId || '') === eventIdParam;

    socket.emit('create-room', {
      eventId: eventIdParam || undefined,
      accessToken: accessToken || undefined,
      roomCode: canRejoin ? savedSession.roomCode : undefined,
      hostToken: canRejoin ? savedSession.hostToken : undefined,
    });
  }

  socket.on('connect', () => {
    socketStatusBadge.textContent = 'Signaling Connected';
    socketStatusBadge.className = 'badge badge-live';
    if (!roomCode) {
      emitCreateOrRejoinRoom(false);
    } else if (hostToken) {
      socket.emit('create-room', { roomCode, hostToken, eventId: eventIdParam || undefined });
    }
  });

  socket.on('disconnect', () => {
    socketStatusBadge.textContent = 'Disconnected (Reconnecting...)';
    socketStatusBadge.className = 'badge badge-danger';
  });

  socket.on('host-error', ({ message, code }) => {
    showToast(message || 'Unable to launch event console.', 'error');
    if (code === 'AUTH_REQUIRED') {
      setTimeout(() => {
        window.location.href = `/login.html?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
      }, 900);
    } else if (code === 'APPROVAL_REQUIRED') {
      setTimeout(() => {
        window.location.href = '/dashboard.html';
      }, 1100);
    }
  });

  socket.on('room-created', ({
    roomCode: newCode,
    hostToken: newHostToken,
    listenerKey: newListenerKey,
    moderatorKey: newModeratorKey,
    maxBackstageListeners: newMaxBackstage,
    title,
    speakerTimeLimitSec: limitSec,
    hasPasscode,
    reconnected,
  }) => {
    roomCode = newCode;
    hostToken = newHostToken || hostToken;
    listenerKey = newListenerKey || listenerKey;
    moderatorKey = newModeratorKey || moderatorKey;
    maxBackstageListeners = Number(newMaxBackstage) || 10;
    speakerTimeLimitSec = Number(limitSec) || 0;

    if (hostToken) {
      sessionStorage.setItem(
        HOST_SESSION_KEY,
        JSON.stringify({ roomCode, hostToken, eventId: eventIdParam })
      );
    }

    if (eventTitleBadge) eventTitleBadge.textContent = title || 'Stage Console';
    if (pinProtectedBadge) pinProtectedBadge.classList.toggle('hidden', !hasPasscode);

    roomCodeDisplay.textContent = roomCode;
    if (!reconnected) {
      currentQueue = [];
      activeSpeaker = null;
      teardownPeer();
      teardownAllBackstagePeers();
      renderQueue();
      renderBackstageList(0, maxBackstageListeners, []);
      renderActiveSpeakerUI();
    }
    updateQrAndLink();
    showToast(reconnected ? `Reconnected to room ${roomCode}.` : `Room ${roomCode} is live.`, 'success');
  });

  socket.on('room-ended', ({ message }) => {
    sessionStorage.removeItem(HOST_SESSION_KEY);
    teardownPeer();
    teardownAllBackstagePeers();
    activeSpeaker = null;
    currentQueue = [];
    renderQueue();
    renderBackstageList(0, maxBackstageListeners, []);
    renderActiveSpeakerUI();
    showToast(message || 'Session ended.', 'info');
  });

  socket.on('backstage-updated', ({ count, max, listeners }) => {
    renderBackstageList(count, max, listeners);
  });

  socket.on('moderator-updated', ({ count }) => {
    if (moderatorCountBadge) {
      moderatorCountBadge.textContent = `${count} Co-Host${count === 1 ? '' : 's'}`;
      moderatorCountBadge.className = count > 0 ? 'badge badge-live' : 'badge badge-idle';
    }
  });

  socket.on('backstage-listener-joined', ({ listenerSocketId }) => {
    connectBackstageListener(listenerSocketId);
  });

  socket.on('backstage-listener-left', ({ listenerSocketId }) => {
    teardownBackstagePeer(listenerSocketId);
  });

  socket.on('backstage-webrtc-answer', async ({ fromSocketId, answer }) => {
    const pc = backstagePeers.get(fromSocketId);
    if (!pc || !answer) return;
    try {
      await pc.setRemoteDescription(new RTCSessionDescription(answer));
      const queued = pendingBackstageIce.get(fromSocketId) || [];
      pendingBackstageIce.delete(fromSocketId);
      for (const cand of queued) {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      }
    } catch (err) {
      console.warn('Backstage answer error:', err);
    }
  });

  socket.on('backstage-ice-candidate', async ({ fromSocketId, candidate }) => {
    if (!fromSocketId || !candidate) return;
    const pc = backstagePeers.get(fromSocketId);
    if (!pc || !pc.remoteDescription) {
      const list = pendingBackstageIce.get(fromSocketId) || [];
      list.push(candidate);
      pendingBackstageIce.set(fromSocketId, list);
      return;
    }
    try {
      await pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (err) {
      console.warn('Backstage ICE error:', err);
    }
  });

  socket.on('audience-updated', ({ count }) => {
    audienceCountBadge.textContent = `${count} Connected`;
  });

  socket.on('queue-updated', ({ queue }) => {
    currentQueue = Array.isArray(queue) ? queue : [];
    renderQueue();
  });

  socket.on('active-speaker-changed', ({ activeSpeaker: nextSpeaker }) => {
    const prevId = activeSpeaker?.socketId;
    activeSpeaker = nextSpeaker;

    if (!nextSpeaker || (prevId && prevId !== nextSpeaker.socketId)) {
      teardownPeer();
    }
    renderActiveSpeakerUI();
  });

  socket.on('speaker-ptt-status', ({ socketId, isTalking }) => {
    if (activeSpeaker && activeSpeaker.socketId === socketId) {
      activeSpeaker.isTalking = Boolean(isTalking);
      renderActiveSpeakerUI();
    }
  });

  socket.on('webrtc-offer', ({ fromSocketId, offer }) => {
    handleWebRtcOffer(fromSocketId, offer);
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
      console.warn('Error adding ICE candidate on host:', err);
    }
  });

  // ========================
  // UI Event Listeners
  // ========================
  initAudioBtn.addEventListener('click', () => {
    unlockStageAudio();
  });

  endRoomBtn.addEventListener('click', () => {
    if (!roomCode) return;
    if (!window.confirm('End this live session and disconnect all audience members?')) return;
    socket.emit('host-end-room', { roomCode });
    sessionStorage.removeItem(HOST_SESSION_KEY);
    if (eventIdParam) {
      setTimeout(() => {
        window.location.href = '/dashboard.html';
      }, 450);
    }
  });

  newRoomBtn.addEventListener('click', () => {
    unlockStageAudio();
    teardownPeer();
    sessionStorage.removeItem(HOST_SESSION_KEY);
    emitCreateOrRejoinRoom(true);
  });

  if (hostPttBtn) {
    hostPttBtn.addEventListener('contextmenu', (e) => e.preventDefault());
    hostPttBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try { hostPttBtn.setPointerCapture(e.pointerId); } catch (_err) {}
      startHostTalkback();
    });
    hostPttBtn.addEventListener('pointerup', stopHostTalkback);
    hostPttBtn.addEventListener('pointercancel', stopHostTalkback);
    hostPttBtn.addEventListener('lostpointercapture', stopHostTalkback);
    window.addEventListener('blur', stopHostTalkback);
  }

  cutMicBtn.addEventListener('click', () => {
    if (!roomCode || !activeSpeaker) return;
    socket.emit('host-revoke-speaker', { roomCode });
    teardownPeer();
  });

  masterVolumeSlider.addEventListener('input', (e) => {
    masterGainValue = Number(e.target.value) / 100;
    if (isMuted && masterGainValue > 0) {
      isMuted = false;
    }
    updateDspControlsUI();
  });

  muteToggleBtn.addEventListener('click', () => {
    isMuted = !isMuted;
    updateDspControlsUI();
  });

  dspToggleBtn.addEventListener('click', () => {
    if (dspEnabled) {
      applyDspPreset('bypass', true);
    } else {
      applyDspPreset(currentPreset === 'bypass' ? 'auditorium' : currentPreset, true);
    }
  });

  if (dspPresetSelect) {
    dspPresetSelect.addEventListener('change', (e) => {
      applyDspPreset(e.target.value, true);
    });
  }

  if (calibrateNoiseBtn) {
    calibrateNoiseBtn.addEventListener('click', calibrateNoiseFloor);
  }

  gateThresholdSlider.addEventListener('input', (e) => {
    gateThreshold = Number(e.target.value);
    updateDspControlsUI();
  });

  copyCodeBtn.addEventListener('click', () => {
    if (roomCode) copyToClipboard(roomCode, 'Room code');
  });

  copyUrlBtn.addEventListener('click', () => {
    if (joinUrlInput.value) copyToClipboard(joinUrlInput.value, 'Join URL');
  });

  if (copyBackstageBtn) {
    copyBackstageBtn.addEventListener('click', () => {
      if (backstageUrlInput?.value) {
        copyToClipboard(backstageUrlInput.value, 'Backstage / Walkie-Talkie link');
      }
    });
  }

  if (copyModeratorBtn) {
    copyModeratorBtn.addEventListener('click', () => {
      if (moderatorUrlInput?.value) {
        copyToClipboard(moderatorUrlInput.value, 'Co-Host Moderator link');
      }
    });
  }

  applyBaseUrlBtn.addEventListener('click', () => {
    const val = baseUrlInput.value.trim();
    if (!val) {
      customBaseUrl = window.location.origin;
      updateQrAndLink();
      showToast('Reverted QR Base URL to current origin.', 'info');
      return;
    }
    try {
      const parsed = new URL(val);
      customBaseUrl = parsed.origin;
      updateQrAndLink();
      showToast('QR code updated with custom Base URL.', 'success');
    } catch (_err) {
      showToast('Enter a valid URL starting with https:// or http://', 'error');
    }
  });

  // ========================
  // Hands-Free Voice Commands ("Allow mic <Name>")
  // ========================
  let speechRecognition = null;
  let voiceControlEnabled = false;

  function levenshtein(a, b) {
    const m = a.length;
    const n = b.length;
    const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = 0; i <= m; i += 1) dp[i][0] = i;
    for (let j = 0; j <= n; j += 1) dp[0][j] = j;
    for (let i = 1; i <= m; i += 1) {
      for (let j = 1; j <= n; j += 1) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      }
    }
    return dp[m][n];
  }

  function findQueueMatchesByVoice(rawQuery) {
    const query = rawQuery.trim().toLowerCase();
    if (!query || currentQueue.length === 0) return [];

    // 1. Exact full-name or email-local match
    const exact = currentQueue.filter((item) => {
      const name = (item.name || '').trim().toLowerCase();
      const emailLocal = (item.email || '').split('@')[0].toLowerCase();
      return name === query || (emailLocal && emailLocal === query) || (item.email || '').toLowerCase() === query;
    });
    if (exact.length > 0) return exact;

    // 2. Substring / word-token match (e.g., "rahul" or "rahul sharma")
    const queryTokens = query.split(/\s+/).filter(Boolean);
    const tokenMatches = currentQueue.filter((item) => {
      const hay = `${item.name || ''} ${(item.email || '').split('@')[0]}`.toLowerCase();
      return queryTokens.every((tok) => hay.includes(tok));
    });
    if (tokenMatches.length > 0) return tokenMatches;

    // 3. Fuzzy edit-distance match on individual name tokens
    const fuzzy = currentQueue.filter((item) => {
      const words = `${item.name || ''} ${(item.email || '').split('@')[0]}`.toLowerCase().split(/[\s._-]+/);
      return words.some((word) => {
        if (!word || query.length < 3) return false;
        const maxDist = query.length >= 6 ? 2 : 1;
        return levenshtein(word, query) <= maxDist;
      });
    });
    return fuzzy;
  }

  function approveQueueItem(item, viaVoice = false) {
    if (!item || !roomCode) return;
    unlockStageAudio();
    socket.emit('host-approve-speaker', { roomCode, targetSocketId: item.socketId });
    if (viaVoice) {
      showToast(`Voice approved: ${item.name}${item.email ? ` (${item.email})` : ''}`, 'success');
    }
  }

  function handleVoiceTranscript(rawTranscript) {
    if (isHostTalking) return;
    const text = rawTranscript.toLowerCase().replace(/[.,!?'"()]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!text) return;

    if (voiceCmdStatus) {
      voiceCmdStatus.textContent = `Heard: "${text}"`;
    }

    if (/\b(cut mic|stop mic|mute speaker|end turn|cut the mic)\b/.test(text)) {
      if (roomCode && activeSpeaker) {
        socket.emit('host-revoke-speaker', { roomCode });
        teardownPeer();
        showToast('Voice command: Cut mic.', 'info');
      }
      return;
    }

    if (/\b(allow next|next speaker|allow first|approve next)\b/.test(text)) {
      if (currentQueue.length > 0) {
        approveQueueItem(currentQueue[0], true);
      } else {
        showToast('Voice command: Queue is empty.', 'warn');
      }
      return;
    }

    const allowMatch = text.match(
      /(?:allow\s+(?:the\s+)?mic(?:\s+for|\s+to)?|allow\s+mike(?:\s+for|\s+to)?|approve\s+(?:the\s+)?mic(?:\s+for|\s+to)?|give\s+mic\s+to|open\s+mic(?:\s+for|\s+to)?|allow|approve)\s+(.+)$/
    );
    if (!allowMatch || !allowMatch[1]) return;

    const targetQuery = allowMatch[1].trim();
    if (!targetQuery) return;

    if (currentQueue.length === 0) {
      showToast(`Queue is empty (heard "${targetQuery}").`, 'warn');
      return;
    }

    const matches = findQueueMatchesByVoice(targetQuery);
    if (matches.length === 1) {
      approveQueueItem(matches[0], true);
    } else if (matches.length > 1) {
      showToast(
        `Multiple people match "${targetQuery}". Say full name or email prefix.`,
        'warn'
      );
    } else {
      showToast(`No queued speaker found matching "${targetQuery}".`, 'warn');
    }
  }

  function toggleVoiceCommands() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast('Voice commands require Chrome, Edge, or Safari with SpeechRecognition support.', 'error');
      return;
    }

    if (voiceControlEnabled) {
      voiceControlEnabled = false;
      try { speechRecognition?.stop(); } catch (_err) {}
      voiceCmdBtn.textContent = 'Voice Commands: OFF';
      voiceCmdBtn.classList.remove('active');
      if (voiceCmdStatus) {
        voiceCmdStatus.textContent = 'Say "Allow mic [Name]", "Allow next", or "Cut mic"';
      }
      return;
    }

    voiceControlEnabled = true;
    voiceCmdBtn.textContent = 'Voice: Listening...';
    voiceCmdBtn.classList.add('active');
    if (voiceCmdStatus) {
      voiceCmdStatus.textContent = 'Listening for "Allow mic [Name]"...';
    }

    if (!speechRecognition) {
      speechRecognition = new SpeechRec();
      speechRecognition.continuous = true;
      speechRecognition.interimResults = false;
      speechRecognition.lang = 'en-IN';

      speechRecognition.onresult = (event) => {
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          if (event.results[i].isFinal) {
            handleVoiceTranscript(event.results[i][0].transcript);
          }
        }
      };

      speechRecognition.onerror = (event) => {
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          voiceControlEnabled = false;
          voiceCmdBtn.textContent = 'Voice Commands: OFF';
          voiceCmdBtn.classList.remove('active');
          showToast('Microphone permission denied for Voice Commands.', 'error');
        }
      };

      speechRecognition.onend = () => {
        if (voiceControlEnabled) {
          try { speechRecognition.start(); } catch (_err) {}
        }
      };
    }

    try {
      speechRecognition.start();
      showToast('Voice commands enabled. Say "Allow mic [Name]".', 'success');
    } catch (_err) {
      // ignore if already started
    }
  }

  if (voiceCmdBtn) {
    voiceCmdBtn.addEventListener('click', toggleVoiceCommands);
  }

  if (sortQueueBtn) {
    sortQueueBtn.addEventListener('click', () => {
      sortByUpvotes = !sortByUpvotes;
      sortQueueBtn.textContent = sortByUpvotes ? 'Sort: Top Votes' : 'Sort: Queue';
      renderQueue();
    });
  }

  function applyHostViewMode(isSimple) {
    document.body.classList.toggle('simple-mode', isSimple);
    if (hostModeToggleBtn) {
      hostModeToggleBtn.textContent = isSimple ? 'Pro Audio View' : 'Simple View';
    }
    localStorage.setItem('pocketmic_host_simple_mode', isSimple ? '1' : '0');
  }

  if (hostModeToggleBtn) {
    const savedSimple = localStorage.getItem('pocketmic_host_simple_mode') !== '0';
    applyHostViewMode(savedSimple);
    hostModeToggleBtn.addEventListener('click', () => {
      applyHostViewMode(!document.body.classList.contains('simple-mode'));
    });
  }

  window.addEventListener('resize', resizeCanvas);

  // Initialize UI & 60 FPS Visualizer Loop
  resizeCanvas();
  updateDspControlsUI();
  updateAudioStatusUI();
  requestAnimationFrame(drawVisualizer);
})();
