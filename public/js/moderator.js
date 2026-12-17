(() => {
  'use strict';

  const audienceBadge = document.getElementById('mod-audience-badge');
  const connBadge = document.getElementById('mod-conn-badge');
  const joinScreen = document.getElementById('mod-join-screen');
  const liveScreen = document.getElementById('mod-live-screen');
  const endedScreen = document.getElementById('mod-ended-screen');

  const joinForm = document.getElementById('mod-join-form');
  const nameInput = document.getElementById('mod-name');
  const roomCodeInput = document.getElementById('mod-room-code');
  const keyInput = document.getElementById('mod-key');
  const joinBtn = document.getElementById('mod-join-btn');

  const eventTitleEl = document.getElementById('mod-event-title');
  const timerBadge = document.getElementById('mod-timer-badge');
  const pttBadge = document.getElementById('mod-ptt-badge');
  const speakerNameEl = document.getElementById('mod-speaker-name');
  const speakerTopicEl = document.getElementById('mod-speaker-topic');
  const cutMicBtn = document.getElementById('mod-cut-mic-btn');
  const openStageLink = document.getElementById('mod-open-stage-link');
  const modSortBtn = document.getElementById('mod-sort-btn');
  const queueBadge = document.getElementById('mod-queue-badge');
  const queueListEl = document.getElementById('mod-queue-list');
  const endedReasonEl = document.getElementById('mod-ended-reason');
  const toastContainer = document.getElementById('toast-container');

  const socket = io();
  let roomCode = '';
  let speakerTimeLimitSec = 0;
  let activeSpeaker = null;
  let currentQueue = [];
  let sortByUpvotes = false;
  let timerInterval = null;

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

  function formatWaitTime(requestedAt) {
    const seconds = Math.max(0, Math.floor((Date.now() - requestedAt) / 1000));
    const m = String(Math.floor(seconds / 60)).padStart(2, '0');
    const s = String(seconds % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  function updateTimer() {
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
    if (!activeSpeaker || !speakerTimeLimitSec) {
      timerBadge.classList.add('hidden');
      return;
    }
    const approvedAt = activeSpeaker.approvedAt || Date.now();
    const tick = () => {
      const elapsed = Math.floor((Date.now() - approvedAt) / 1000);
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

  function renderSpeaker() {
    updateTimer();
    if (!activeSpeaker) {
      speakerNameEl.textContent = 'Waiting for Speaker';
      speakerTopicEl.textContent = 'Approve someone from the queue below to open their mic.';
      pttBadge.textContent = 'Standby';
      pttBadge.className = 'badge badge-idle';
      cutMicBtn.disabled = true;
      return;
    }
    speakerNameEl.textContent = activeSpeaker.email
      ? `${activeSpeaker.name} (${activeSpeaker.email})`
      : activeSpeaker.name;
    speakerTopicEl.textContent = activeSpeaker.topic || 'Live question';
    cutMicBtn.disabled = false;

    if (activeSpeaker.isTalking) {
      pttBadge.innerHTML = '<span class="pulse-dot"></span> LIVE - SPEAKING';
      pttBadge.className = 'badge badge-live';
    } else {
      pttBadge.textContent = 'STANDBY';
      pttBadge.className = 'badge badge-standby';
    }
  }

  function renderQueue() {
    queueBadge.textContent = `${currentQueue.length} Waiting`;
    queueBadge.className = currentQueue.length > 0 ? 'badge badge-cyan' : 'badge badge-idle';
    queueListEl.innerHTML = '';

    if (currentQueue.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'queue-empty';
      empty.textContent = 'No raised hands yet.';
      queueListEl.appendChild(empty);
      return;
    }

    const displayQueue = sortByUpvotes
      ? [...currentQueue].sort((a, b) => (b.upvotes || 0) - (a.upvotes || 0))
      : currentQueue;

    displayQueue.forEach((item, index) => {
      const card = document.createElement('div');
      card.className = 'queue-item';

      const top = document.createElement('div');
      top.className = 'queue-item-top';

      const info = document.createElement('div');
      const nameEl = document.createElement('div');
      nameEl.className = 'queue-item-name';
      nameEl.textContent = item.email
        ? `${index + 1}. ${item.name} · ${item.email}`
        : `${index + 1}. ${item.name}`;

      const topicEl = document.createElement('div');
      topicEl.className = 'queue-item-topic';
      topicEl.textContent = item.topic || 'General question';

      info.appendChild(nameEl);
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

      top.appendChild(info);
      top.appendChild(rightMeta);

      const actions = document.createElement('div');
      actions.className = 'queue-actions';

      const allowBtn = document.createElement('button');
      allowBtn.type = 'button';
      allowBtn.className = 'btn btn-success btn-sm';
      allowBtn.textContent = 'Allow Mic';
      allowBtn.addEventListener('click', () => {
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

      card.appendChild(top);
      card.appendChild(actions);
      queueListEl.appendChild(card);
    });
  }

  setInterval(() => {
    queueListEl.querySelectorAll('.queue-item-time[data-requested-at]').forEach((el) => {
      const ts = Number(el.dataset.requestedAt);
      if (ts) el.textContent = formatWaitTime(ts);
    });
  }, 1000);

  socket.on('moderator-error', ({ message }) => {
    joinBtn.disabled = false;
    showToast(message || 'Unable to connect as moderator.', 'error');
  });

  socket.on('joined-moderator', ({
    roomCode: code,
    eventTitle,
    activeSpeaker: speaker,
    queue,
    audienceCount,
    speakerTimeLimitSec: limitSec,
  }) => {
    roomCode = code;
    speakerTimeLimitSec = Number(limitSec) || 0;
    joinBtn.disabled = false;
    connBadge.textContent = `Room ${roomCode}`;
    connBadge.className = 'badge badge-live';
    audienceBadge.textContent = `${audienceCount || 0} Connected`;
    eventTitleEl.textContent = eventTitle || 'Stage Moderation';
    openStageLink.href = `/stage.html?room=${encodeURIComponent(roomCode)}`;

    activeSpeaker = speaker;
    currentQueue = Array.isArray(queue) ? queue : [];
    renderSpeaker();
    renderQueue();
    showScreen(liveScreen);
    showToast('Connected as Co-Host Moderator.', 'success');
  });

  socket.on('audience-updated', ({ count }) => {
    audienceBadge.textContent = `${count} Connected`;
  });

  socket.on('queue-updated', ({ queue }) => {
    currentQueue = Array.isArray(queue) ? queue : [];
    renderQueue();
  });

  socket.on('active-speaker-changed', ({ activeSpeaker: nextSpeaker }) => {
    activeSpeaker = nextSpeaker;
    renderSpeaker();
  });

  socket.on('speaker-ptt-status', ({ isTalking }) => {
    if (activeSpeaker) {
      activeSpeaker.isTalking = Boolean(isTalking);
      renderSpeaker();
    }
  });

  socket.on('room-ended', ({ message }) => {
    connBadge.textContent = 'Ended';
    connBadge.className = 'badge badge-danger';
    endedReasonEl.textContent = message || 'The host ended this session.';
    showScreen(endedScreen);
  });

  joinForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = nameInput.value.trim();
    const code = roomCodeInput.value.trim().toUpperCase();
    const moderatorKey = keyInput.value.trim().toUpperCase();
    if (!name || !code || !moderatorKey) return;
    joinBtn.disabled = true;
    socket.emit('join-moderator', { roomCode: code, moderatorKey, name });
  });

  cutMicBtn.addEventListener('click', () => {
    if (!roomCode || !activeSpeaker) return;
    socket.emit('host-revoke-speaker', { roomCode });
  });

  if (modSortBtn) {
    modSortBtn.addEventListener('click', () => {
      sortByUpvotes = !sortByUpvotes;
      modSortBtn.textContent = sortByUpvotes ? 'Sort: Top Votes' : 'Sort: Queue';
      renderQueue();
    });
  }

  const params = new URLSearchParams(window.location.search);
  const urlRoom = params.get('room');
  const urlKey = params.get('key');
  if (urlRoom) roomCodeInput.value = urlRoom.trim().toUpperCase().slice(0, 8);
  if (urlKey) keyInput.value = urlKey.trim().toUpperCase().slice(0, 16);
})();
