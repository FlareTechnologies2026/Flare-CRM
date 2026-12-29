const express = require('express');
const router = express.Router();
const { protect, checkPermission } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { viewQuery, peopleQuery, createMeeting, updateMeeting } = require('../validators/calendar');
const { getPeople, getMonth, getDay, searchContacts, generateRoom, createEvent, updateEvent, cancelEvent } = require('../controllers/calendarController');

router.use(protect);

// Everyone with calendar access sees every meeting.
router.get('/people', checkPermission('calendar.view'), validate(peopleQuery, 'query'), getPeople);
router.get('/month', checkPermission('calendar.view'), validate(viewQuery, 'query'), getMonth);
router.get('/day', checkPermission('calendar.view'), validate(viewQuery, 'query'), getDay);

// The participant picker and link generation are part of creating AND editing a meeting
router.get('/contacts/search', checkPermission('calendar.create', 'calendar.edit'), searchContacts);
router.post('/room', checkPermission('calendar.create', 'calendar.edit'), generateRoom);
router.post('/events', checkPermission('calendar.create'), validate(createMeeting), createEvent);

router.patch('/events/:id', checkPermission('calendar.edit'), validate(updateMeeting), updateEvent);
router.patch('/events/:id/cancel', checkPermission('calendar.delete'), cancelEvent);

module.exports = router;
