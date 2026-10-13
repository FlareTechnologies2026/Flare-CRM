const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const {
  getDashboard,
  getRevenueAnalytics,
  getLeadPipeline,
  getActivities,
  getMyWork
} = require('../controllers/dashboardController');

router.use(protect);

router.get('/', getDashboard);
router.get('/revenue', getRevenueAnalytics);
router.get('/pipeline', getLeadPipeline);
router.get('/activities', getActivities);
router.get('/my-work', getMyWork);

module.exports = router;
