const express = require('express');
const router = express.Router();
const { protect, checkPermission } = require('../middleware/auth');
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

router.get('/sales-pipeline', checkPermission('reports.view'), getSalesPipelineReport);
router.get('/revenue-by-service', checkPermission('reports.view'), getRevenueByServiceReport);
router.get('/project-profitability', checkPermission('reports.view'), getProjectProfitabilityReport);
router.get('/team-performance', checkPermission('reports.view'), getTeamPerformanceReport);
router.get('/client-acquisition', checkPermission('reports.view'), getClientAcquisitionReport);
router.get('/export/:type', exportLimiter, checkPermission('reports.export'), exportReport);

module.exports = router;
