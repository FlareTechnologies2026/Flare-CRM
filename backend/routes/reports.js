const express = require('express');
const router = express.Router();
const { protect, authorize } = require('../middleware/auth');
const { exportLimiter } = require('../middleware/rateLimiter');
const {
  getSalesPipelineReport,
  getRevenueByServiceReport,
  getProjectProfitabilityReport,
  getTeamPerformanceReport,
  getClientAcquisitionReport,
  exportReport
} = require('../controllers/reportController');

router.use(protect);

router.get('/sales-pipeline', getSalesPipelineReport);
router.get('/revenue-by-service', getRevenueByServiceReport);
router.get('/project-profitability', authorize('admin', 'project_manager'), getProjectProfitabilityReport);
router.get('/team-performance', authorize('admin', 'project_manager'), getTeamPerformanceReport);
router.get('/client-acquisition', getClientAcquisitionReport);
router.get('/export/:type', exportLimiter, exportReport);

module.exports = router;
