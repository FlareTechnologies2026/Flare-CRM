const express = require('express');
const router = express.Router();
const { protect, checkPermission, superadminOnly } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { exportLimiter, punchLimiter, attendanceRequestLimiter, presenceLimiter } = require('../middleware/rateLimiter');
const v = require('../validators/attendance');
const c = require('../controllers/attendanceController');
const presenceV = require('../validators/attendancePresence');
const presence = require('../controllers/attendancePresenceController');

// Service accounts are not people: they have no attendance.
const peopleOnly = (req, res, next) => (req.user.isServiceAccount
  ? res.status(403).json({ success: false, message: 'Service accounts do not have attendance' })
  : next());

router.use(protect, peopleOnly);

router.get('/today', checkPermission('attendance.view'), c.getToday);
router.get('/me', checkPermission('attendance.view'), validate(v.monthQuery, 'query'), c.getMyMonth);
router.get('/live', checkPermission('attendance.view'), presence.getLive);
router.put('/status', checkPermission('attendance.mark'), presenceLimiter, validate(presenceV.setStatus), presence.setStatus);
router.delete('/status', checkPermission('attendance.mark'), presenceLimiter, presence.clearStatus);
router.get('/team', checkPermission('attendance.manage'), validate(v.teamQuery, 'query'), c.getTeam);
router.get('/report', checkPermission('attendance.manage'), validate(v.reportQuery, 'query'), c.getReport);
router.get('/report.csv', checkPermission('attendance.manage'), checkPermission('reports.export'), exportLimiter, validate(v.monthQuery, 'query'), c.exportReport);
router.get('/flags', checkPermission('attendance.manage'), validate(v.flagsQuery, 'query'), c.getFlags);
router.post('/check-in', checkPermission('attendance.mark'), punchLimiter, validate(v.punch), c.checkIn);
router.post('/check-out', checkPermission('attendance.mark'), punchLimiter, validate(v.punch), c.checkOut);
router.post('/note', checkPermission('attendance.mark'), punchLimiter, validate(v.note), c.addNote);
router.route('/requests')
  .get(checkPermission('attendance.view', 'attendance.manage'), validate(v.listRequests, 'query'), c.getRequests)
  .post(checkPermission('attendance.mark'), attendanceRequestLimiter, validate(v.createRequest), c.createRequest);
router.patch('/requests/:id/status', checkPermission('attendance.manage'), validate(v.decideRequest), c.decideRequest);
router.post('/requests/:id/cancel', checkPermission('attendance.mark'), validate(v.noBody), c.cancelRequest);
router.route('/wfh-days')
  .get(checkPermission('attendance.view'), c.getWfhDays)
  .post(superadminOnly, validate(v.declareWfh), c.declareWfh);
router.delete('/wfh-days/:id', superadminOnly, validate(v.removeWfh), c.removeWfh);
router.route('/policy')
  .get(checkPermission('attendance.view'), c.getPolicy)
  .put(superadminOnly, validate(v.updatePolicy), c.updatePolicy);
router.post('/policy/test', superadminOnly, validate(v.testLocation), c.testLocation);

module.exports = router;
