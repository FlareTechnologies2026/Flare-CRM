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

const { validate } = require('../middleware/validate');
const v = require('../validators/analytics');
const a = require('../controllers/analyticsReportController');

router.use(protect);

// KPI-driven reports: reports.view plus permission to see everyone's KPIs
router.get('/kpi/review', checkPermission('reports.view'), a.requireKpiViewAll, validate(v.kpiReview, 'query'), a.getKpiReview);
router.get('/kpi/review.csv', exportLimiter, checkPermission('reports.export'), a.requireKpiViewAll, validate(v.kpiReview, 'query'), a.getKpiReviewCsv);
router.get('/kpi/trends', checkPermission('reports.view'), a.requireKpiViewAll, validate(v.kpiTrends, 'query'), a.getKpiTrends);
router.get('/kpi/completeness', checkPermission('reports.view'), a.requireKpiViewAll, validate(v.kpiCompleteness, 'query'), a.getKpiCompleteness);
router.get('/delivery', checkPermission('reports.view'), checkPermission('projects.view'), validate(v.delivery, 'query'), a.getDelivery);
router.get('/leads', checkPermission('reports.view'), checkPermission('leads.view'), validate(v.leads, 'query'), a.getLeadFlow);

router.get('/sales-pipeline', checkPermission('reports.view'), getSalesPipelineReport);
router.get('/revenue-by-service', checkPermission('reports.view'), getRevenueByServiceReport);
router.get('/project-profitability', checkPermission('reports.view'), getProjectProfitabilityReport);
router.get('/team-performance', checkPermission('reports.view'), getTeamPerformanceReport);
router.get('/client-acquisition', checkPermission('reports.view'), getClientAcquisitionReport);
router.get('/export/:type', exportLimiter, checkPermission('reports.export'), exportReport);

module.exports = router;
