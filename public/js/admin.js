(() => {
  'use strict';

  const adminEmailBadge = document.getElementById('admin-email-badge');
  const refreshBtn = document.getElementById('admin-refresh-btn');
  const signOutBtn = document.getElementById('admin-signout-btn');

  const kpiUsers = document.getElementById('ad-kpi-users');
  const kpiApproved = document.getElementById('ad-kpi-approved');
  const kpiPending = document.getElementById('ad-kpi-pending');
  const kpiRooms = document.getElementById('ad-kpi-rooms');

  const usersListEl = document.getElementById('admin-users-list');
  const eventsBodyEl = document.getElementById('admin-events-body');
  const toastContainer = document.getElementById('toast-container');

  function showToast(message, type = 'info') {
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.textContent = message;
    toastContainer.appendChild(toast);
    setTimeout(() => toast.remove(), 3600);
  }

  function isUserExpired(u) {
    return u.role !== 'admin' && Boolean(u.access_expires_at && new Date(u.access_expires_at).getTime() < Date.now());
  }

  function formatExpiry(iso) {
    if (!iso) return 'No expiry';
    const d = new Date(iso);
    return `Expires ${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  }

  async function updateUser(userId, payload, successMsg) {
    try {
      await window.PocketMicAuth.apiFetch(`/api/admin/users/${encodeURIComponent(userId)}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      showToast(successMsg, 'success');
      await loadOverview();
    } catch (err) {
      showToast(err.message || 'Update failed.', 'error');
    }
  }

  async function toggleEvent(ev) {
    const nextDisabled = !ev.is_disabled;
    try {
      await window.PocketMicAuth.apiFetch(`/api/admin/events/${encodeURIComponent(ev.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ isDisabled: nextDisabled }),
      });
      showToast(
        nextDisabled ? `Suspended "${ev.title}" (${ev.room_code}).` : `Restored "${ev.title}".`,
        nextDisabled ? 'warn' : 'success'
      );
      await loadOverview();
    } catch (err) {
      showToast(err.message || 'Action failed.', 'error');
    }
  }

  function renderUsers(users = []) {
    const approvedCount = users.filter((u) => u.role === 'admin' || (u.is_approved && !isUserExpired(u))).length;
    const pendingCount = users.filter((u) => u.role !== 'admin' && (!u.is_approved || isUserExpired(u))).length;

    kpiUsers.textContent = String(users.length);
    kpiApproved.textContent = String(approvedCount);
    kpiPending.textContent = String(pendingCount);

    usersListEl.innerHTML = '';
    if (users.length === 0) {
      usersListEl.innerHTML = '<div class="queue-empty">No users found.</div>';
      return;
    }

    users.forEach((u) => {
      const expired = isUserExpired(u);
      const active = u.role === 'admin' || (u.is_approved && !expired);

      const card = document.createElement('div');
      card.className = 'event-card';

      const top = document.createElement('div');
      top.className = 'event-card-top';

      const info = document.createElement('div');
      const emailEl = document.createElement('strong');
      emailEl.textContent = u.email;
      const metaEl = document.createElement('div');
      metaEl.style.fontSize = '0.82rem';
      metaEl.style.color = 'var(--text-secondary)';
      metaEl.textContent = `${u.full_name || 'No name'} · ${u.eventsCount || 0} events · ${formatExpiry(u.access_expires_at)}`;
      info.appendChild(emailEl);
      info.appendChild(metaEl);

      const statusBadge = document.createElement('span');
      if (u.role === 'admin') {
        statusBadge.className = 'badge badge-live';
        statusBadge.textContent = 'ADMIN';
      } else if (expired) {
        statusBadge.className = 'badge badge-danger';
        statusBadge.textContent = 'EXPIRED';
      } else if (u.is_approved) {
        statusBadge.className = 'badge badge-live';
        statusBadge.textContent = 'APPROVED';
      } else {
        statusBadge.className = 'badge badge-standby';
        statusBadge.textContent = 'PENDING';
      }

      top.appendChild(info);
      top.appendChild(statusBadge);
      card.appendChild(top);

      if (u.role !== 'admin') {
        const controls = document.createElement('div');
        controls.className = 'event-actions';

        const planSelect = document.createElement('select');
        planSelect.className = 'select-input';
        planSelect.style.width = 'auto';
        [
          ['free', 'Free (200)'],
          ['pro', 'Pro (2,000)'],
          ['enterprise', 'Enterprise (10k)'],
        ].forEach(([val, label]) => {
          const opt = document.createElement('option');
          opt.value = val;
          opt.textContent = label;
          if (u.plan_tier === val) opt.selected = true;
          planSelect.appendChild(opt);
        });

        const notesInput = document.createElement('input');
        notesInput.type = 'text';
        notesInput.className = 'text-input';
        notesInput.style.maxWidth = '240px';
        notesInput.placeholder = 'Hackathon / Org note';
        notesInput.value = u.notes || '';

        const approveBtn = document.createElement('button');
        approveBtn.type = 'button';
        approveBtn.className = 'btn btn-success btn-sm';
        approveBtn.textContent = 'Approve (Unlimited)';
        approveBtn.addEventListener('click', () => {
          updateUser(
            u.id,
            {
              isApproved: true,
              accessExpiresAt: null,
              planTier: planSelect.value,
              notes: notesInput.value,
            },
            `Approved ${u.email}`
          );
        });

        const pass24Btn = document.createElement('button');
        pass24Btn.type = 'button';
        pass24Btn.className = 'btn btn-primary btn-sm';
        pass24Btn.textContent = '24h Pass';
        pass24Btn.addEventListener('click', () => {
          const exp = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
          updateUser(
            u.id,
            {
              isApproved: true,
              accessExpiresAt: exp,
              planTier: planSelect.value,
              notes: notesInput.value,
            },
            `Granted 24h hackathon pass to ${u.email}`
          );
        });

        const pass7dBtn = document.createElement('button');
        pass7dBtn.type = 'button';
        pass7dBtn.className = 'btn btn-ghost btn-sm';
        pass7dBtn.textContent = '7-Day Pass';
        pass7dBtn.addEventListener('click', () => {
          const exp = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
          updateUser(
            u.id,
            {
              isApproved: true,
              accessExpiresAt: exp,
              planTier: planSelect.value,
              notes: notesInput.value,
            },
            `Granted 7-day pass to ${u.email}`
          );
        });

        const revokeBtn = document.createElement('button');
        revokeBtn.type = 'button';
        revokeBtn.className = 'btn btn-danger btn-sm';
        revokeBtn.textContent = active ? 'Revoke' : 'Keep Blocked';
        revokeBtn.disabled = !active;
        revokeBtn.addEventListener('click', () => {
          updateUser(
            u.id,
            { isApproved: false, notes: notesInput.value },
            `Revoked access for ${u.email}`
          );
        });

        controls.appendChild(planSelect);
        controls.appendChild(notesInput);
        controls.appendChild(approveBtn);
        controls.appendChild(pass24Btn);
        controls.appendChild(pass7dBtn);
        controls.appendChild(revokeBtn);
        card.appendChild(controls);
      }

      usersListEl.appendChild(card);
    });
  }

  function renderEvents(events = []) {
    eventsBodyEl.innerHTML = '';
    if (events.length === 0) {
      eventsBodyEl.innerHTML = '<tr><td colspan="6" style="color: var(--text-muted);">No events created yet.</td></tr>';
      return;
    }

    events.forEach((ev) => {
      const tr = document.createElement('tr');

      const tdTitle = document.createElement('td');
      tdTitle.textContent = ev.title;

      const tdOwner = document.createElement('td');
      tdOwner.textContent = ev.ownerEmail || '--';

      const tdCode = document.createElement('td');
      tdCode.className = 'mono';
      tdCode.textContent = ev.room_code;

      const tdStatus = document.createElement('td');
      const badge = document.createElement('span');
      if (ev.is_disabled) {
        badge.className = 'badge badge-danger';
        badge.textContent = 'SUSPENDED';
      } else {
        badge.className = ev.status === 'live' ? 'badge badge-live' : 'badge badge-idle';
        badge.textContent = ev.status === 'live' ? 'LIVE' : 'READY';
      }
      tdStatus.appendChild(badge);

      const tdCap = document.createElement('td');
      tdCap.textContent = String(ev.max_audience || 200);

      const tdCtrl = document.createElement('td');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = ev.is_disabled ? 'btn btn-success btn-sm' : 'btn btn-danger btn-sm';
      btn.textContent = ev.is_disabled ? 'Restore' : 'Suspend';
      btn.addEventListener('click', () => toggleEvent(ev));
      tdCtrl.appendChild(btn);

      tr.appendChild(tdTitle);
      tr.appendChild(tdOwner);
      tr.appendChild(tdCode);
      tr.appendChild(tdStatus);
      tr.appendChild(tdCap);
      tr.appendChild(tdCtrl);
      eventsBodyEl.appendChild(tr);
    });
  }

  async function loadOverview() {
    try {
      const data = await window.PocketMicAuth.apiFetch('/api/admin/overview');
      kpiRooms.textContent = String(data.activeRoomsCount || 0);
      renderUsers(data.users || []);
      renderEvents(data.events || []);
    } catch (err) {
      showToast(err.message || 'Failed to load admin overview.', 'error');
    }
  }

  refreshBtn.addEventListener('click', loadOverview);
  signOutBtn.addEventListener('click', async () => {
    await window.PocketMicAuth.signOut();
    window.location.href = '/login.html';
  });

  async function init() {
    const session = await window.PocketMicAuth.requireSessionOrRedirect('/admin.html');
    if (!session) return;

    if (!session.user?.isAdmin) {
      window.location.href = '/dashboard.html';
      return;
    }

    adminEmailBadge.textContent = `ADMIN · ${session.user.email}`;
    await loadOverview();
  }

  init();
})();
