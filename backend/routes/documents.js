const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const fileStorage = require('../services/fileStorage');
const { limits } = require('../utils/documentLimits');

router.use(protect);

// @desc    How much of the document storage quota is used (numbers only)
// @route   GET /api/documents/usage
router.get('/usage', asyncHandler(async (req, res) => {
  const { bytes, files } = await fileStorage.usage();
  const lim = limits();
  res.status(200).json({
    success: true,
    data: { usedBytes: bytes, quotaBytes: lim.quotaBytes, files, maxFileBytes: lim.maxFileBytes, maxPerRecord: lim.maxPerRecord }
  });
}));

module.exports = router;
