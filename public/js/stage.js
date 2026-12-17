(() => {
  'use strict';

  const params = new URLSearchParams(window.location.search);
  let roomCode = (params.get('room') || '').trim().toUpperCase();
  const baseOverride = (params.get('base') || '').trim();

  const eventTitleEl = document.getElementById('stage-event-title');
  const pinBadge = document.getElementById('stage-pin-badge');
  const audienceBadge = document.getElementById('stage-audience-badge');
  const connBadge = document.getElementById('stage-conn-badge');
  const fullscreenBtn = document.getElementById('fullscreen-btn');

  const connectCard = document.getElementById('stage-connect-card');
  const connectForm = document.getElementById('stage-connect-form');
  const roomInput = document.getElementById('stage-room-input');
  const mainGrid = document.getElementById('stage-main-grid');

  const airBadge = document.getElementById('stage-air-badge');
  const timerBadge = document.getElementById('stage-timer-badge');
  const speakerNameEl = document.getElementById('stage-speaker-name');
  const speakerTopicEl = document.getElementById('stage-speaker-topic');
  const stageBars = document.getElementById('stage-bars');
  const queueCountEl = document.getElementById('stage-queue-count');
  const queuePreviewEl = document.getElementById('stage-queue-preview');

  const qrImage = document.getElementById('stage-qr-image');
  const roomCodeEl = document.getElementById('stage-room-code');
  const joinUrlEl = document.getElementById('stage-join-url');
  const toastContainer = document.getElementById('toast-container');

  const socket = io();
  let speakerTimeLimitSec = 0;
  let timerInterval = null;
  let currentSpeaker = null;

  function showToast(message, type = 'info') {
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.textContent = message;
    toastContainer.appendChild(toast);
    setTimeout(() => toast.remove(), 3600);
  }

  async function loadQr() {
    if (!roomCode) return;
    const base = (baseOverride || window.location.origin).replace(/\/+$/, '');
    const joinUrl = `${base}/audience.html?room=${encodeURIComponent(roomCode)}`;
    roomCodeEl.textContent = roomCode;
    joinUrlEl.textContent = joinUrl;

    try {
      const res = await fetch(`/api/qr?url=${encodeURIComponent(joinUrl)}`);
      if (!res.ok) return;
      const data = await res.json();
      qrImage.src = data.dataUrl;
    } catch (_err) {
      // ignore
    }
  }

  function updateTimer() {
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
    if (!currentSpeaker || !speakerTimeLimitSec) {
      timerBadge.classList.add('hidden');
      return;
    }

    const startedAt = currentSpeaker.approvedAt || Date.now();
    const tick = () => {
      const elapsed = Math.floor((Date.now() - startedAt) / 1000);
      const remaining = Math.max(0, speakerTimeLimitSec - elapsed);
      const m = String(Math.floor(remaining / 60)).padStart(2, '0');
      const s = String(remaining % 60).padStart(2, '0');
      timerBadge.textContent = `${m}:${s}`;
      timerBadge.className = remaining <= 10 ? 'badge badge-danger mono' : 'badge badge-cyan mono';
    };

    timerBadge.classList.remove('hidden');
    tick();
    timerInterval = setInterval(tick, 1000);
  }

  function renderSpeaker(speaker) {
    currentSpeaker = speaker;
    updateTimer();

    if (!speaker) {
      airBadge.textContent = 'Stage Open';
      airBadge.className = 'badge badge-idle';
      speakerNameEl.textContent = 'Scan QR to Raise Your Hand';
      speakerTopicEl.textContent = 'Join from your phone browser with zero app installs.';
      stageBars.classList.remove('live');
      return;
    }

    speakerNameEl.textContent = speaker.name;
    speakerTopicEl.textContent = speaker.topic || 'Live question';
    if (speaker.isTalking) {
      airBadge.innerHTML = '<span class="pulse-dot"></span> LIVE ON AIR';
      airBadge.className = 'badge badge-live';
      stageBars.classList.add('live');
    } else {
      airBadge.textContent = 'SPEAKER READY';
      airBadge.className = 'badge badge-standby';
      stageBars.classList.remove('live');
    }
  }

  function renderQueuePreview(queuePreview = [], totalWaiting = 0) {
    queueCountEl.textContent = `${totalWaiting} Waiting`;
    queueCountEl.className = totalWaiting > 0 ? 'badge badge-cyan' : 'badge badge-idle';
    queuePreviewEl.innerHTML = '';

    if (!queuePreview || queuePreview.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'queue-empty';
      empty.style.padding = '16px';
      empty.textContent = 'Queue is currently open. Raise your hand to ask a question.';
      queuePreviewEl.appendChild(empty);
      return;
    }

    queuePreview.forEach((item, idx) => {
      const row = document.createElement('div');
      row.className = 'preview-queue-row';

      const left = document.createElement('span');
      left.innerHTML = `<strong>${idx + 1}.</strong> `;
      left.appendChild(document.createTextNode(`${item.name} — ${item.topic || 'Question'}`));

      const badge = document.createElement('span');
      badge.className = 'badge badge-idle';
      badge.textContent = idx === 0 ? 'Next' : 'Queued';

      row.appendChild(left);
      row.appendChild(badge);
      queuePreviewEl.appendChild(row);
    });
  }

  function joinStageRoom() {
    if (!roomCode) {
      connectCard.classList.remove('hidden');
      mainGrid.classList.add('hidden');
      return;
    }
    connectCard.classList.add('hidden');
    mainGrid.classList.remove('hidden');
    socket.emit('join-stage', { roomCode });
  }

  socket.on('connect', () => {
    connBadge.textContent = 'Connected';
    connBadge.className = 'badge badge-live';
    joinStageRoom();
  });

  socket.on('disconnect', () => {
    connBadge.textContent = 'Reconnecting...';
    connBadge.className = 'badge badge-danger';
  });

  socket.on('stage-error', ({ message }) => {
    showToast(message || 'Room unavailable.', 'error');
    connectCard.classList.remove('hidden');
    mainGrid.classList.add('hidden');
  });

  socket.on('joined-stage', ({
    roomCode: code,
    eventTitle,
    hasPasscode,
    audienceCount,
    speakerTimeLimitSec: limitSec,
    activeSpeaker,
    queuePreview,
    totalWaiting,
  }) => {
    roomCode = code;
    window.PocketMicWakeLock?.enable();
    speakerTimeLimitSec = Number(limitSec) || 0;
    eventTitleEl.textContent = eventTitle || 'PocketMic Stage';
    pinBadge.classList.toggle('hidden', !hasPasscode);
    audienceBadge.textContent = `${audienceCount || 0} Connected`;
    renderSpeaker(activeSpeaker);
    renderQueuePreview(queuePreview, totalWaiting);
    loadQr();
  });

  socket.on('audience-updated', ({ count }) => {
    audienceBadge.textContent = `${count} Connected`;
  });

  socket.on('speaker-changed', ({ activeSpeaker }) => {
    renderSpeaker(activeSpeaker);
  });

  socket.on('speaker-ptt-status', ({ isTalking }) => {
    if (currentSpeaker) {
      currentSpeaker.isTalking = Boolean(isTalking);
      renderSpeaker(currentSpeaker);
    }
  });

  socket.on('stage-queue-updated', ({ queuePreview, totalWaiting }) => {
    renderQueuePreview(queuePreview, totalWaiting);
  });

  socket.on('room-ended', ({ message }) => {
    airBadge.textContent = 'Session Ended';
    airBadge.className = 'badge badge-danger';
    speakerNameEl.textContent = 'Session Ended';
    speakerTopicEl.textContent = message || 'Thank you for participating.';
    stageBars.classList.remove('live');
  });

  connectForm.addEventListener('submit', (e) => {
    e.preventDefault();
    roomCode = roomInput.value.trim().toUpperCase();
    if (!roomCode) return;
    const url = new URL(window.location.href);
    url.searchParams.set('room', roomCode);
    window.history.replaceState({}, '', url.toString());
    joinStageRoom();
  });

  fullscreenBtn.addEventListener('click', () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  });
})();
