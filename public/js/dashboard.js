(() => {
  'use strict';

  const userNameLabel = document.getElementById('user-name-label');
  const planBadge = document.getElementById('plan-badge');
  const usageBadge = document.getElementById('usage-badge');
  const adminPanelLink = document.getElementById('admin-panel-link');
  const quickRoomLink = document.getElementById('quick-room-link');
  const signOutBtn = document.getElementById('sign-out-btn');
  const localDevBanner = document.getElementById('local-dev-banner');
  const infraStatusPill = document.getElementById('infra-status-pill');

  const approvalPendingCard = document.getElementById('approval-pending-card');
  const approvalStatusBadge = document.getElementById('approval-status-badge');
  const approvalHeading = document.getElementById('approval-heading');
  const approvalMessage = document.getElementById('approval-message');
  const pendingEmailText = document.getElementById('pending-email-text');
  const refreshApprovalBtn = document.getElementById('refresh-approval-btn');
  const kpiSection = document.getElementById('kpi-section');
  const dashboardWorkspace = document.getElementById('dashboard-workspace');

  const kpiEventsEl = document.getElementById('kpi-events');
  const kpiLiveEl = document.getElementById('kpi-live');
  const kpiCapacityEl = document.getElementById('kpi-capacity');
  const kpiJoinsEl = document.getElementById('kpi-joins');

  const createEventForm = document.getElementById('create-event-form');
  const createEventBtn = document.getElementById('create-event-btn');
  const maxAudienceInput = document.getElementById('event-max-audience');
  const eventsListEl = document.getElementById('events-list');
  const refreshEventsBtn = document.getElementById('refresh-events-btn');

  const analyticsModal = document.getElementById('analytics-modal');
  const downloadCsvBtn = document.getElementById('download-csv-btn');
  const closeAnalyticsBtn = document.getElementById('close-analytics-btn');
  const analyticsTitle = document.getElementById('analytics-title');
  const analyticsSubtitle = document.getElementById('analytics-subtitle');
  const anSessions = document.getElementById('an-sessions');
  const anJoins = document.getElementById('an-joins');
  const anPeak = document.getElementById('an-peak');
  const anQuestions = document.getElementById('an-questions');
  const anQuestionsBody = document.getElementById('an-questions-body');

  const toastContainer = document.getElementById('toast-container');

  let sessionContext = null;
  let currentEvents = [];
  let activeAnalyticsData = null;

  function showToast(message, type = 'info') {
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.textContent = message;
    toastContainer.appendChild(toast);
    setTimeout(() => toast.remove(), 3600);
  }

  async function copyText(text, label) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`${label} copied.`, 'success');
    } catch (_err) {
      showToast(`Unable to copy ${label.toLowerCase()}.`, 'warn');
    }
  }

  function renderEvents() {
    const maxEvents = sessionContext?.planLimits?.maxEvents || 5;
    usageBadge.textContent = `${currentEvents.length} / ${maxEvents} Events`;
    kpiEventsEl.textContent = String(currentEvents.length);
    kpiLiveEl.textContent = String(currentEvents.filter((e) => e.status === 'live').length);

    eventsListEl.innerHTML = '';
    if (currentEvents.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'queue-empty';
      empty.textContent = 'No events yet. Create your first auditorium room on the left.';
      eventsListEl.appendChild(empty);
      return;
    }

    currentEvents.forEach((ev) => {
      const card = document.createElement('article');
      card.className = 'event-card';

      const top = document.createElement('div');
      top.className = 'event-card-top';

      const info = document.createElement('div');
      const titleEl = document.createElement('strong');
      titleEl.style.fontSize = '1.05rem';
      titleEl.textContent = ev.title;

      const descEl = document.createElement('div');
      descEl.style.fontSize = '0.84rem';
      descEl.style.color = 'var(--text-secondary)';
      descEl.textContent = ev.description || 'Wireless auditorium Q&A room';

      info.appendChild(titleEl);
      info.appendChild(descEl);

      const statusBadge = document.createElement('span');
      if (ev.is_disabled) {
        statusBadge.className = 'badge badge-danger';
        statusBadge.textContent = 'SUSPENDED';
      } else {
        statusBadge.className = ev.status === 'live' ? 'badge badge-live' : 'badge badge-idle';
        statusBadge.textContent = ev.status === 'live' ? 'LIVE NOW' : 'READY';
      }

      top.appendChild(info);
      top.appendChild(statusBadge);

      const meta = document.createElement('div');
      meta.className = 'event-meta-row';

      const codeBadge = document.createElement('span');
      codeBadge.className = 'badge badge-cyan mono';
      codeBadge.textContent = `CODE: ${ev.room_code}`;
      meta.appendChild(codeBadge);

      if (ev.has_passcode) {
        const pinBadge = document.createElement('span');
        pinBadge.className = 'badge badge-standby';
        pinBadge.textContent = 'PIN LOCKED';
        meta.appendChild(pinBadge);
      }

      const capSpan = document.createElement('span');
      capSpan.textContent = `Max ${ev.max_audience} audience`;
      meta.appendChild(capSpan);

      const timerSpan = document.createElement('span');
      timerSpan.textContent =
        ev.speaker_time_limit_sec > 0 ? `${ev.speaker_time_limit_sec}s timer` : 'Unlimited mic time';
      meta.appendChild(timerSpan);

      const actions = document.createElement('div');
      actions.className = 'event-actions';

      const launchLink = document.createElement('a');
      launchLink.href = ev.is_disabled ? '#' : `/host.html?eventId=${encodeURIComponent(ev.id)}`;
      launchLink.className = ev.is_disabled ? 'btn btn-ghost btn-sm' : 'btn btn-primary btn-sm';
      launchLink.textContent = ev.is_disabled
        ? 'Suspended by Admin'
        : ev.status === 'live'
          ? 'Open Live Console'
          : 'Launch Stage Console';
      if (ev.is_disabled) {
        launchLink.addEventListener('click', (e) => {
          e.preventDefault();
          showToast('This event was suspended by the administrator.', 'error');
        });
      }

      const copyLinkBtn = document.createElement('button');
      copyLinkBtn.type = 'button';
      copyLinkBtn.className = 'btn btn-ghost btn-sm';
      copyLinkBtn.textContent = 'Copy Audience Link';
      copyLinkBtn.addEventListener('click', () => {
        const url = `${window.location.origin}/audience.html?room=${encodeURIComponent(ev.room_code)}`;
        copyText(url, 'Audience join URL');
      });

      const analyticsBtn = document.createElement('button');
      analyticsBtn.type = 'button';
      analyticsBtn.className = 'btn btn-ghost btn-sm';
      analyticsBtn.textContent = 'Analytics';
      analyticsBtn.addEventListener('click', () => openAnalytics(ev));

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'btn btn-danger btn-sm';
      deleteBtn.textContent = 'Delete';
      deleteBtn.addEventListener('click', () => handleDeleteEvent(ev));

      actions.appendChild(launchLink);
      actions.appendChild(copyLinkBtn);
      actions.appendChild(analyticsBtn);
      actions.appendChild(deleteBtn);

      card.appendChild(top);
      card.appendChild(meta);
      card.appendChild(actions);
      eventsListEl.appendChild(card);
    });
  }

  async function loadEvents() {
    try {
      const data = await window.PocketMicAuth.apiFetch('/api/events');
      currentEvents = data.events || [];
      renderEvents();

      // Aggregate total joins across events
      let totalJoins = 0;
      await Promise.all(
        currentEvents.slice(0, 10).map(async (ev) => {
          try {
            const an = await window.PocketMicAuth.apiFetch(`/api/events/${ev.id}/analytics`);
            totalJoins += an.summary?.totalJoins || 0;
          } catch (_err) {
            // ignore per-event failure
          }
        })
      );
      kpiJoinsEl.textContent = String(totalJoins);
    } catch (err) {
      showToast(err.message || 'Failed to load events.', 'error');
    }
  }

  function csvEscape(val) {
    const str = String(val ?? '');
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  function downloadAnalyticsCsv() {
    if (!activeAnalyticsData) return;
    const { event, summary, questions = [] } = activeAnalyticsData;
    const lines = [
      ['Event Title', event.title],
      ['Room Code', event.room_code],
      ['Total Sessions', summary?.totalSessions || 0],
      ['Total Joins', summary?.totalJoins || 0],
      ['Peak Audience', summary?.peakAudience || 0],
      ['Total Questions', summary?.totalQuestions || 0],
      [],
      ['Speaker', 'Topic', 'Status', 'Wait (sec)', 'Talk (sec)', 'Timestamp'],
    ];

    questions.forEach((q) => {
      lines.push([
        q.speaker_name,
        q.topic || 'General question',
        q.status,
        q.wait_seconds || 0,
        q.talk_seconds || 0,
        q.created_at || '',
      ]);
    });

    const csvContent = lines.map((row) => row.map(csvEscape).join(',')).join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(event.room_code || 'pocketmic').toLowerCase()}-report.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('CSV report downloaded.', 'success');
  }

  async function openAnalytics(ev) {
    activeAnalyticsData = null;
    if (downloadCsvBtn) downloadCsvBtn.disabled = true;
    analyticsTitle.textContent = `${ev.title} — Analytics`;
    analyticsSubtitle.textContent = `Room Code: ${ev.room_code}`;
    anQuestionsBody.innerHTML = '<tr><td colspan="5" style="color: var(--text-muted);">Loading...</td></tr>';
    analyticsModal.classList.remove('hidden');

    try {
      const data = await window.PocketMicAuth.apiFetch(`/api/events/${ev.id}/analytics`);
      activeAnalyticsData = data;
      if (downloadCsvBtn) downloadCsvBtn.disabled = false;
      anSessions.textContent = String(data.summary?.totalSessions || 0);
      anJoins.textContent = String(data.summary?.totalJoins || 0);
      anPeak.textContent = String(data.summary?.peakAudience || 0);
      anQuestions.textContent = String(data.summary?.totalQuestions || 0);

      anQuestionsBody.innerHTML = '';
      const rows = data.questions || [];
      if (rows.length === 0) {
        anQuestionsBody.innerHTML =
          '<tr><td colspan="5" style="color: var(--text-muted);">No speaker logs recorded yet.</td></tr>';
        return;
      }

      rows.forEach((q) => {
        const tr = document.createElement('tr');
        const cells = [
          q.speaker_name,
          q.topic || 'General question',
          q.status,
          `${q.wait_seconds || 0}s`,
          `${q.talk_seconds || 0}s`,
        ];
        cells.forEach((val) => {
          const td = document.createElement('td');
          td.textContent = val;
          tr.appendChild(td);
        });
        anQuestionsBody.appendChild(tr);
      });
    } catch (err) {
      showToast(err.message || 'Could not load analytics.', 'error');
    }
  }

  async function handleDeleteEvent(ev) {
    if (!window.confirm(`Delete "${ev.title}" (${ev.room_code}) and its analytics?`)) return;
    try {
      await window.PocketMicAuth.apiFetch(`/api/events/${ev.id}`, { method: 'DELETE' });
      showToast(`Deleted "${ev.title}".`, 'info');
      await loadEvents();
    } catch (err) {
      showToast(err.message || 'Delete failed.', 'error');
    }
  }

  createEventForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    createEventBtn.disabled = true;

    try {
      const payload = {
        title: document.getElementById('event-title').value.trim(),
        description: document.getElementById('event-desc').value.trim(),
        roomCode: document.getElementById('event-code').value.trim(),
        passcode: document.getElementById('event-pin').value.trim(),
        maxAudience: Number(maxAudienceInput.value) || 200,
        speakerTimeLimitSec: Number(document.getElementById('event-speaker-limit').value) || 0,
      };

      const data = await window.PocketMicAuth.apiFetch('/api/events', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      createEventForm.reset();
      maxAudienceInput.value = String(sessionContext?.planLimits?.maxAudience || 200);
      showToast(`Event "${data.event.title}" created (${data.event.room_code}).`, 'success');
      await loadEvents();
    } catch (err) {
      showToast(err.message || 'Failed to create event.', 'error');
    } finally {
      createEventBtn.disabled = false;
    }
  });

  refreshEventsBtn.addEventListener('click', loadEvents);
  if (downloadCsvBtn) downloadCsvBtn.addEventListener('click', downloadAnalyticsCsv);
  closeAnalyticsBtn.addEventListener('click', () => analyticsModal.classList.add('hidden'));
  analyticsModal.addEventListener('click', (e) => {
    if (e.target === analyticsModal) analyticsModal.classList.add('hidden');
  });

  signOutBtn.addEventListener('click', async () => {
    await window.PocketMicAuth.signOut();
    window.location.href = '/login.html';
  });

  if (refreshApprovalBtn) {
    refreshApprovalBtn.addEventListener('click', () => window.location.reload());
  }

  async function init() {
    sessionContext = await window.PocketMicAuth.requireSessionOrRedirect('/dashboard.html');
    if (!sessionContext) return;

    const { user, planLimits } = sessionContext;
    userNameLabel.textContent = user.fullName || user.email;
    planBadge.textContent = (planLimits?.label || user.planTier || 'FREE').toUpperCase();
    if (adminPanelLink) {
      adminPanelLink.classList.toggle('hidden', !user.isAdmin);
    }
    if (quickRoomLink) {
      quickRoomLink.classList.toggle('hidden', !user.isApproved);
    }

    if (!user.isApproved) {
      kpiSection.classList.add('hidden');
      dashboardWorkspace.classList.add('hidden');
      approvalPendingCard.classList.remove('hidden');
      pendingEmailText.textContent = user.email;
      if (user.isExpired) {
        approvalStatusBadge.textContent = 'Access Expired';
        approvalStatusBadge.className = 'badge badge-danger';
        approvalHeading.textContent = 'Organizer Access Pass Expired';
        approvalMessage.textContent =
          'Your temporary hackathon/event pass has expired. Share your email below with the PocketMic admin to extend access.';
      }
      return;
    }

    kpiCapacityEl.textContent = String(planLimits?.maxAudience || 200);
    maxAudienceInput.max = String(planLimits?.maxAudience || 200);
    maxAudienceInput.value = String(Math.min(200, planLimits?.maxAudience || 200));

    if (user.isLocalDev) {
      localDevBanner.classList.remove('hidden');
    }

    try {
      const health = await fetch('/api/health').then((r) => r.json());
      infraStatusPill.textContent =
        health.redis === 'connected' ? 'Redis Connected' : 'In-Memory Live Store';
    } catch (_err) {
      // ignore
    }

    await loadEvents();
  }

  init();
})();
