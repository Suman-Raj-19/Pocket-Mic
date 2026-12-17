const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { env, PLAN_LIMITS } = require('../config/env');
const { supabaseAdmin } = require('../config/supabase');
const { generateRoomCode } = require('./roomStore');

const LOCAL_DB_PATH = path.resolve(process.cwd(), 'data', 'local-db.json');

function ensureLocalDb() {
  const dir = path.dirname(LOCAL_DB_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  if (!fs.existsSync(LOCAL_DB_PATH)) {
    fs.writeFileSync(
      LOCAL_DB_PATH,
      JSON.stringify({ events: [], sessions: [], questionLogs: [] }, null, 2),
      'utf8'
    );
  }
}

function readLocalDb() {
  ensureLocalDb();
  try {
    return JSON.parse(fs.readFileSync(LOCAL_DB_PATH, 'utf8'));
  } catch (_err) {
    return { events: [], sessions: [], questionLogs: [] };
  }
}

function writeLocalDb(db) {
  ensureLocalDb();
  fs.writeFileSync(LOCAL_DB_PATH, JSON.stringify(db, null, 2), 'utf8');
}

function sanitizeEventForClient(row) {
  if (!row) return null;
  const { passcode_hash: _omit, ...rest } = row;
  return rest;
}

function normalizeRoomCode(code) {
  return typeof code === 'string' ? code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) : '';
}

async function generateUniqueRoomCode() {
  for (let i = 0; i < 8; i += 1) {
    const candidate = generateRoomCode(6);
    const existing = await getEventByRoomCode(candidate);
    if (!existing) return candidate;
  }
  return generateRoomCode(6);
}

async function listEvents(ownerId) {
  if (env.isSupabaseConfigured) {
    const { data, error } = await supabaseAdmin
      .from('events')
      .select('id, owner_id, title, description, room_code, has_passcode, status, is_disabled, max_audience, speaker_time_limit_sec, scheduled_at, created_at, updated_at')
      .eq('owner_id', ownerId)
      .order('created_at', { ascending: false });

    if (error) throw new Error(error.message);
    return data || [];
  }

  const db = readLocalDb();
  return db.events
    .filter((e) => e.owner_id === ownerId)
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
    .map(sanitizeEventForClient);
}

async function getEventById(eventId, ownerId = null) {
  if (!eventId) return null;

  if (env.isSupabaseConfigured) {
    let query = supabaseAdmin
      .from('events')
      .select('*')
      .eq('id', eventId);
    if (ownerId) query = query.eq('owner_id', ownerId);
    const { data, error } = await query.maybeSingle();
    if (error) throw new Error(error.message);
    return data;
  }

  const db = readLocalDb();
  const found = db.events.find(
    (e) => e.id === eventId && (!ownerId || e.owner_id === ownerId)
  );
  return found || null;
}

async function getEventByRoomCode(rawCode) {
  const roomCode = normalizeRoomCode(rawCode);
  if (!roomCode) return null;

  if (env.isSupabaseConfigured) {
    const { data, error } = await supabaseAdmin
      .from('events')
      .select('*')
      .eq('room_code', roomCode)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data;
  }

  const db = readLocalDb();
  return db.events.find((e) => e.room_code === roomCode) || null;
}

async function createEvent(owner, payload) {
  const title = typeof payload.title === 'string' ? payload.title.trim().slice(0, 100) : '';
  if (!title) {
    const err = new Error('Event title is required.');
    err.statusCode = 400;
    throw err;
  }

  const description =
    typeof payload.description === 'string' ? payload.description.trim().slice(0, 300) : '';
  const limits = PLAN_LIMITS[owner.planTier] || PLAN_LIMITS.free;

  const existing = await listEvents(owner.id);
  if (existing.length >= limits.maxEvents) {
    const err = new Error(`Plan limit reached (${limits.maxEvents} events on ${limits.label} plan).`);
    err.statusCode = 403;
    throw err;
  }

  const requestedMax = Number(payload.maxAudience) || limits.maxAudience;
  const maxAudience = Math.max(10, Math.min(requestedMax, limits.maxAudience));
  const speakerTimeLimitSec = Math.max(0, Math.min(Number(payload.speakerTimeLimitSec) || 0, 600));

  const passcode = typeof payload.passcode === 'string' ? payload.passcode.trim() : '';
  const passcodeHash = passcode ? await bcrypt.hash(passcode, 8) : null;
  const hasPasscode = Boolean(passcodeHash);

  let roomCode = normalizeRoomCode(payload.roomCode);
  if (roomCode.length >= 4 && roomCode.length <= 8) {
    const clash = await getEventByRoomCode(roomCode);
    if (clash) {
      const err = new Error(`Room code ${roomCode} is already in use.`);
      err.statusCode = 409;
      throw err;
    }
  } else {
    roomCode = await generateUniqueRoomCode();
  }

  const scheduledAt = payload.scheduledAt ? new Date(payload.scheduledAt).toISOString() : null;

  if (env.isSupabaseConfigured) {
    const { data, error } = await supabaseAdmin
      .from('events')
      .insert({
        owner_id: owner.id,
        title,
        description,
        room_code: roomCode,
        passcode_hash: passcodeHash,
        has_passcode: hasPasscode,
        status: 'scheduled',
        max_audience: maxAudience,
        speaker_time_limit_sec: speakerTimeLimitSec,
        scheduled_at: scheduledAt,
      })
      .select('id, owner_id, title, description, room_code, has_passcode, status, is_disabled, max_audience, speaker_time_limit_sec, scheduled_at, created_at, updated_at')
      .single();

    if (error) throw new Error(error.message);
    return data;
  }

  const db = readLocalDb();
  const now = new Date().toISOString();
  const record = {
    id: crypto.randomUUID(),
    owner_id: owner.id,
    title,
    description,
    room_code: roomCode,
    passcode_hash: passcodeHash,
    has_passcode: hasPasscode,
    status: 'scheduled',
    is_disabled: false,
    max_audience: maxAudience,
    speaker_time_limit_sec: speakerTimeLimitSec,
    scheduled_at: scheduledAt,
    created_at: now,
    updated_at: now,
  };
  db.events.push(record);
  writeLocalDb(db);
  return sanitizeEventForClient(record);
}

async function updateEvent(eventId, owner, payload) {
  const existing = await getEventById(eventId, owner.id);
  if (!existing) {
    const err = new Error('Event not found.');
    err.statusCode = 404;
    throw err;
  }

  const limits = PLAN_LIMITS[owner.planTier] || PLAN_LIMITS.free;
  const updates = {
    updated_at: new Date().toISOString(),
  };

  if (typeof payload.title === 'string' && payload.title.trim()) {
    updates.title = payload.title.trim().slice(0, 100);
  }
  if (typeof payload.description === 'string') {
    updates.description = payload.description.trim().slice(0, 300);
  }
  if (payload.maxAudience !== undefined) {
    const val = Number(payload.maxAudience) || limits.maxAudience;
    updates.max_audience = Math.max(10, Math.min(val, limits.maxAudience));
  }
  if (payload.speakerTimeLimitSec !== undefined) {
    updates.speaker_time_limit_sec = Math.max(0, Math.min(Number(payload.speakerTimeLimitSec) || 0, 600));
  }
  if (payload.clearPasscode) {
    updates.passcode_hash = null;
    updates.has_passcode = false;
  } else if (typeof payload.passcode === 'string' && payload.passcode.trim()) {
    updates.passcode_hash = await bcrypt.hash(payload.passcode.trim(), 8);
    updates.has_passcode = true;
  }
  if (payload.scheduledAt !== undefined) {
    updates.scheduled_at = payload.scheduledAt ? new Date(payload.scheduledAt).toISOString() : null;
  }

  if (env.isSupabaseConfigured) {
    const { data, error } = await supabaseAdmin
      .from('events')
      .update(updates)
      .eq('id', eventId)
      .eq('owner_id', owner.id)
      .select('id, owner_id, title, description, room_code, has_passcode, status, max_audience, speaker_time_limit_sec, scheduled_at, created_at, updated_at')
      .single();

    if (error) throw new Error(error.message);
    return data;
  }

  const db = readLocalDb();
  const idx = db.events.findIndex((e) => e.id === eventId && e.owner_id === owner.id);
  db.events[idx] = { ...db.events[idx], ...updates };
  writeLocalDb(db);
  return sanitizeEventForClient(db.events[idx]);
}

async function deleteEvent(eventId, ownerId) {
  if (env.isSupabaseConfigured) {
    const { error } = await supabaseAdmin
      .from('events')
      .delete()
      .eq('id', eventId)
      .eq('owner_id', ownerId);
    if (error) throw new Error(error.message);
    return true;
  }

  const db = readLocalDb();
  const prevLen = db.events.length;
  db.events = db.events.filter((e) => !(e.id === eventId && e.owner_id === ownerId));
  db.sessions = db.sessions.filter((s) => s.event_id !== eventId);
  db.questionLogs = db.questionLogs.filter((q) => q.event_id !== eventId);
  writeLocalDb(db);
  return db.events.length !== prevLen;
}

async function verifyEventPasscode(event, rawPasscode) {
  if (!event?.has_passcode || !event?.passcode_hash) return true;
  if (typeof rawPasscode !== 'string' || !rawPasscode.trim()) return false;
  return bcrypt.compare(rawPasscode.trim(), event.passcode_hash);
}

async function startSession(eventId) {
  if (!eventId) return null;

  if (env.isSupabaseConfigured) {
    await supabaseAdmin
      .from('events')
      .update({ status: 'live', updated_at: new Date().toISOString() })
      .eq('id', eventId);

    const { data, error } = await supabaseAdmin
      .from('event_sessions')
      .insert({ event_id: eventId })
      .select('id')
      .single();

    if (error) {
      console.warn('[EventService] startSession error:', error.message);
      return null;
    }
    return data.id;
  }

  const db = readLocalDb();
  const ev = db.events.find((e) => e.id === eventId);
  if (ev) {
    ev.status = 'live';
    ev.updated_at = new Date().toISOString();
  }
  const sessionId = crypto.randomUUID();
  db.sessions.push({
    id: sessionId,
    event_id: eventId,
    started_at: new Date().toISOString(),
    ended_at: null,
    peak_audience: 0,
    total_joins: 0,
    total_questions: 0,
  });
  writeLocalDb(db);
  return sessionId;
}

async function endSession(sessionId, eventId, metrics = {}) {
  if (!sessionId && !eventId) return;
  const now = new Date().toISOString();

  if (env.isSupabaseConfigured) {
    if (sessionId) {
      await supabaseAdmin
        .from('event_sessions')
        .update({
          ended_at: now,
          peak_audience: metrics.peakAudience || 0,
          total_joins: metrics.totalJoins || 0,
          total_questions: metrics.totalQuestions || 0,
        })
        .eq('id', sessionId);
    }
    if (eventId) {
      await supabaseAdmin
        .from('events')
        .update({ status: 'scheduled', updated_at: now })
        .eq('id', eventId);
    }
    return;
  }

  const db = readLocalDb();
  if (sessionId) {
    const sess = db.sessions.find((s) => s.id === sessionId);
    if (sess) {
      sess.ended_at = now;
      sess.peak_audience = metrics.peakAudience || 0;
      sess.total_joins = metrics.totalJoins || 0;
      sess.total_questions = metrics.totalQuestions || 0;
    }
  }
  if (eventId) {
    const ev = db.events.find((e) => e.id === eventId);
    if (ev) {
      ev.status = 'scheduled';
      ev.updated_at = now;
    }
  }
  writeLocalDb(db);
}

async function logQuestion({ sessionId, eventId, speakerName, topic, status, waitSeconds = 0, talkSeconds = 0 }) {
  if (!sessionId || !eventId) return;

  if (env.isSupabaseConfigured) {
    const { error } = await supabaseAdmin.from('question_logs').insert({
      session_id: sessionId,
      event_id: eventId,
      speaker_name: speakerName || 'Audience',
      topic: topic || '',
      status,
      wait_seconds: Math.max(0, Math.round(waitSeconds)),
      talk_seconds: Math.max(0, Math.round(talkSeconds)),
    });
    if (error) console.warn('[EventService] logQuestion error:', error.message);
    return;
  }

  const db = readLocalDb();
  db.questionLogs.push({
    id: crypto.randomUUID(),
    session_id: sessionId,
    event_id: eventId,
    speaker_name: speakerName || 'Audience',
    topic: topic || '',
    status,
    wait_seconds: Math.max(0, Math.round(waitSeconds)),
    talk_seconds: Math.max(0, Math.round(talkSeconds)),
    created_at: new Date().toISOString(),
  });
  writeLocalDb(db);
}

async function getEventAnalytics(eventId, ownerId) {
  const event = await getEventById(eventId, ownerId);
  if (!event) {
    const err = new Error('Event not found.');
    err.statusCode = 404;
    throw err;
  }

  let sessions = [];
  let questions = [];

  if (env.isSupabaseConfigured) {
    const [sessRes, qRes] = await Promise.all([
      supabaseAdmin
        .from('event_sessions')
        .select('*')
        .eq('event_id', eventId)
        .order('started_at', { ascending: false })
        .limit(20),
      supabaseAdmin
        .from('question_logs')
        .select('*')
        .eq('event_id', eventId)
        .order('created_at', { ascending: false })
        .limit(50),
    ]);
    sessions = sessRes.data || [];
    questions = qRes.data || [];
  } else {
    const db = readLocalDb();
    sessions = db.sessions
      .filter((s) => s.event_id === eventId)
      .sort((a, b) => new Date(b.started_at) - new Date(a.started_at))
      .slice(0, 20);
    questions = db.questionLogs
      .filter((q) => q.event_id === eventId)
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
      .slice(0, 50);
  }

  const summary = sessions.reduce(
    (acc, s) => ({
      totalSessions: acc.totalSessions + 1,
      totalJoins: acc.totalJoins + (s.total_joins || 0),
      peakAudience: Math.max(acc.peakAudience, s.peak_audience || 0),
      totalQuestions: acc.totalQuestions + (s.total_questions || 0),
    }),
    { totalSessions: 0, totalJoins: 0, peakAudience: 0, totalQuestions: 0 }
  );

  return {
    event: sanitizeEventForClient(event),
    summary,
    sessions,
    questions,
  };
}

// ========================
// Super-Admin Management Helpers
// ========================
async function listAllUsersAdmin() {
  if (env.isSupabaseConfigured) {
    const [{ data: profiles, error }, { data: events }] = await Promise.all([
      supabaseAdmin
        .from('profiles')
        .select('id, email, full_name, organization_name, plan_tier, role, is_approved, access_expires_at, notes, created_at')
        .order('created_at', { ascending: false }),
      supabaseAdmin.from('events').select('id, owner_id'),
    ]);
    if (error) throw new Error(error.message);
    const counts = new Map();
    (events || []).forEach((ev) => {
      counts.set(ev.owner_id, (counts.get(ev.owner_id) || 0) + 1);
    });
    return (profiles || []).map((p) => ({
      ...p,
      eventsCount: counts.get(p.id) || 0,
    }));
  }

  const db = readLocalDb();
  return [
    {
      id: '00000000-0000-0000-0000-000000000001',
      email: 'organizer@pocketmic.local',
      full_name: 'Local Organizer',
      organization_name: 'Local Dev Workspace',
      plan_tier: 'pro',
      role: 'admin',
      is_approved: true,
      access_expires_at: null,
      notes: 'Local dev admin',
      created_at: new Date().toISOString(),
      eventsCount: db.events.length,
    },
  ];
}

async function updateUserAccessAdmin(userId, payload = {}) {
  const updates = {
    updated_at: new Date().toISOString(),
  };

  if (typeof payload.isApproved === 'boolean') {
    updates.is_approved = payload.isApproved;
  }
  if (['free', 'pro', 'enterprise'].includes(payload.planTier)) {
    updates.plan_tier = payload.planTier;
  }
  if (['organizer', 'admin'].includes(payload.role)) {
    updates.role = payload.role;
  }
  if (payload.accessExpiresAt !== undefined) {
    updates.access_expires_at = payload.accessExpiresAt
      ? new Date(payload.accessExpiresAt).toISOString()
      : null;
  }
  if (typeof payload.notes === 'string') {
    updates.notes = payload.notes.trim().slice(0, 200);
  }

  if (env.isSupabaseConfigured) {
    const { data, error } = await supabaseAdmin
      .from('profiles')
      .update(updates)
      .eq('id', userId)
      .select('id, email, full_name, organization_name, plan_tier, role, is_approved, access_expires_at, notes, created_at')
      .single();
    if (error) throw new Error(error.message);
    return data;
  }

  return { id: userId, ...updates };
}

async function listAllEventsAdmin() {
  if (env.isSupabaseConfigured) {
    const [{ data: events, error }, { data: profiles }] = await Promise.all([
      supabaseAdmin
        .from('events')
        .select('id, owner_id, title, room_code, has_passcode, status, is_disabled, max_audience, speaker_time_limit_sec, created_at')
        .order('created_at', { ascending: false })
        .limit(100),
      supabaseAdmin.from('profiles').select('id, email, full_name'),
    ]);
    if (error) throw new Error(error.message);
    const ownerMap = new Map((profiles || []).map((p) => [p.id, p]));
    return (events || []).map((ev) => ({
      ...ev,
      ownerEmail: ownerMap.get(ev.owner_id)?.email || '--',
    }));
  }

  const db = readLocalDb();
  return db.events.map((ev) => ({
    ...sanitizeEventForClient(ev),
    ownerEmail: 'organizer@pocketmic.local',
  }));
}

async function setEventDisabledAdmin(eventId, isDisabled) {
  if (env.isSupabaseConfigured) {
    const { data, error } = await supabaseAdmin
      .from('events')
      .update({
        is_disabled: Boolean(isDisabled),
        updated_at: new Date().toISOString(),
      })
      .eq('id', eventId)
      .select('id, owner_id, title, room_code, status, is_disabled')
      .single();
    if (error) throw new Error(error.message);
    return data;
  }

  const db = readLocalDb();
  const ev = db.events.find((e) => e.id === eventId);
  if (!ev) return null;
  ev.is_disabled = Boolean(isDisabled);
  ev.updated_at = new Date().toISOString();
  writeLocalDb(db);
  return sanitizeEventForClient(ev);
}

module.exports = {
  listEvents,
  getEventById,
  getEventByRoomCode,
  createEvent,
  updateEvent,
  deleteEvent,
  verifyEventPasscode,
  startSession,
  endSession,
  logQuestion,
  getEventAnalytics,
  sanitizeEventForClient,
  listAllUsersAdmin,
  updateUserAccessAdmin,
  listAllEventsAdmin,
  setEventDisabledAdmin,
};
