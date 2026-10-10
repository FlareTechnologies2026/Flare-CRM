const express = require('express');
const router = express.Router();
const { protect, checkPermission } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { createMeeting, updateMeeting, generateRoom: generateRoomSchema } = require('../validators/calendar');
const { getMonth, getDay, searchContacts, generateRoom, createEvent, updateEvent, cancelEvent } = require('../controllers/calendarController');

router.use(protect);

// Everyone with calendar access sees every meeting.
router.get('/month', checkPermission('calendar.view'), getMonth);
router.get('/day', checkPermission('calendar.view'), getDay);

// The participant picker and link generation are part of creating AND editing a meeting
router.get('/contacts/search', checkPermission('calendar.create', 'calendar.edit'), searchContacts);
router.post('/room', checkPermission('calendar.create', 'calendar.edit'), validate(generateRoomSchema), generateRoom);
router.post('/events', checkPermission('calendar.create'), validate(createMeeting), createEvent);

router.patch('/events/:id', checkPermission('calendar.edit'), validate(updateMeeting), updateEvent);
router.patch('/events/:id/cancel', checkPermission('calendar.delete'), cancelEvent);

module.exports = router;
