const express = require('express');
const { getIceConfig } = require('../services/turnService');

const router = express.Router();

router.get('/', async (_req, res) => {
  try {
    const config = await getIceConfig();
    res.json(config);
  } catch (err) {
    res.status(500).json({ error: 'Failed to load ICE configuration.' });
  }
});

module.exports = router;
