const express = require('express');
const { requireAuth, requireApprovedOrganizer } = require('../middleware/auth');
const {
  listEvents,
  getEventById,
  getEventByRoomCode,
  createEvent,
  updateEvent,
  deleteEvent,
  getEventAnalytics,
  sanitizeEventForClient,
} = require('../services/eventService');

const router = express.Router();

// Public lookup by room code (shows title + whether PIN is required before joining)
router.get('/public/:roomCode', async (req, res) => {
  try {
    const event = await getEventByRoomCode(req.params.roomCode);
    if (!event) {
      return res.status(404).json({ error: 'Room not found.' });
    }
    if (event.is_disabled) {
      return res.status(403).json({ error: 'This event has been suspended by the administrator.' });
    }
    return res.json({
      title: event.title,
      roomCode: event.room_code,
      hasPasscode: Boolean(event.has_passcode),
      status: event.status,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// All organizer routes below require authentication
router.use(requireAuth);

router.get('/', async (req, res) => {
  try {
    const events = await listEvents(req.user.id);
    res.json({ events });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/', requireApprovedOrganizer, async (req, res) => {
  try {
    const event = await createEvent(req.user, req.body || {});
    res.status(201).json({ event });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const event = await getEventById(req.params.id, req.user.id);
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    return res.json({ event: sanitizeEventForClient(event) });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.patch('/:id', requireApprovedOrganizer, async (req, res) => {
  try {
    const event = await updateEvent(req.params.id, req.user, req.body || {});
    res.json({ event });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.delete('/:id', requireApprovedOrganizer, async (req, res) => {
  try {
    const deleted = await deleteEvent(req.params.id, req.user.id);
    if (!deleted) return res.status(404).json({ error: 'Event not found.' });
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.get('/:id/analytics', async (req, res) => {
  try {
    const analytics = await getEventAnalytics(req.params.id, req.user.id);
    res.json(analytics);
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

module.exports = router;
