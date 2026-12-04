const express = require('express');
const router = express.Router();
const { protect, checkPermission } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const v = require('../validators/kpi');
const c = require('../controllers/kpiController');

router.use(protect);

// Any signed-in user: their own KPIs. Ownership and window rules for entries are enforced in the service.
router.get('/meta', c.getMeta);
router.get('/my', c.getMy);
router.get('/assignments/:id', c.getAssignment);
router.post('/assignments/:id/entries', validate(v.entry), c.addEntry);
// A note on a period that ended below target: the owner or kpis.manage (checked in the service)
router.put('/results/:id/retrospective', validate(v.retrospective), c.setRetrospective);
// Chart events: everyone reads them; kpis.manage adds and removes them
router.get('/events', validate(v.eventsQuery, 'query'), c.listEvents);
router.post('/events', checkPermission('kpis.manage'), validate(v.createEvent), c.createEvent);
router.delete('/events/:id', checkPermission('kpis.manage'), c.deleteEvent);
// The monthly leaderboard. Visibility (top 10 + own row, or everyone for kpis.view_all) is decided in the service.
router.get('/leaderboard', validate(v.leaderboardQuery, 'query'), c.getLeaderboard);
// Your own monthly performance reports (never anyone else's: the service checks the owner)
router.get('/my-reports', c.listMyReports);
router.get('/my-reports/:id/pdf', c.myReportPdf);

// Raise / promotion review flags: kpis.review only (Super Admin always). Nobody can decide a flag about themselves.
const review = checkPermission('kpis.review');
router.get('/review-flags', review, validate(v.reviewFlagsQuery, 'query'), c.listReviewFlags);
router.put('/review-flags/:id', review, validate(v.reviewDecision), c.decideReviewFlag);

// Other people's results: kpis.view_all or kpis.manage (the controller also lets a user ask for themselves)
router.get('/results', c.getResults);

// The library: kpis.manage
const manage = checkPermission('kpis.manage');
router.get('/definitions', manage, c.listDefinitions);
router.post('/definitions', manage, validate(v.createDefinition), c.createDefinition);
router.put('/definitions/:id', manage, validate(v.updateDefinition), c.updateDefinition);
router.delete('/definitions/:id', manage, c.deleteDefinition);
router.post('/definitions/:id/archive', manage, c.archiveDefinition);
router.post('/definitions/:id/unarchive', manage, c.unarchiveDefinition);
router.get('/definitions/:id/assignments', manage, c.listDefinitionAssignments);
router.post('/definitions/:id/assignments', manage, validate(v.addAssignment), c.addAssignment);
router.put('/assignments/:id', manage, validate(v.setTarget), c.updateAssignment);
router.delete('/assignments/:id', manage, c.endAssignment);

module.exports = router;
