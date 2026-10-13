const express = require('express');

// Projects were replaced by Boards. External callers (the MCP servers) get a clear pointer instead of a silent 404.
const router = express.Router();
router.all('*', (req, res) => {
  res.status(410).json({
    success: false,
    message: 'Projects have been replaced by Boards. Use /api/boards, /api/lists and /api/cards instead.',
    code: 'PROJECTS_REMOVED',
    replacement: '/api/boards'
  });
});

module.exports = router;
