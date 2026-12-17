const express = require('express');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const {
  listAllUsersAdmin,
  updateUserAccessAdmin,
  listAllEventsAdmin,
  setEventDisabledAdmin,
} = require('../services/eventService');
const { getLocalRoomCount } = require('../services/roomStore');
const { terminateRoom } = require('../sockets/roomHelpers');

const router = express.Router();

router.use(requireAuth, requireAdmin);

router.get('/overview', async (_req, res) => {
  try {
    const [users, events] = await Promise.all([
      listAllUsersAdmin(),
      listAllEventsAdmin(),
    ]);
    res.json({
      users,
      events,
      activeRoomsCount: getLocalRoomCount(),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.patch('/users/:id', async (req, res) => {
  try {
    if (req.params.id === req.user.id && req.body?.isApproved === false) {
      return res.status(400).json({ error: 'You cannot revoke your own admin approval.' });
    }
    const updated = await updateUserAccessAdmin(req.params.id, req.body || {});
    return res.json({ user: updated });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.patch('/events/:id', async (req, res) => {
  try {
    const isDisabled = Boolean(req.body?.isDisabled);
    const updated = await setEventDisabledAdmin(req.params.id, isDisabled);
    if (!updated) {
      return res.status(404).json({ error: 'Event not found.' });
    }

    if (isDisabled && updated.room_code) {
      const io = req.app.get('io');
      if (io) {
        await terminateRoom(io, updated.room_code, 'This event was suspended by the platform admin.');
      }
    }

    return res.json({ event: updated });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

module.exports = router;
