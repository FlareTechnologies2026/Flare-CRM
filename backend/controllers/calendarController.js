const mongoose = require('mongoose');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const meetings = require('../services/meetings');

// @desc    Everyone a calendar view can be filtered by
// @route   GET /api/calendar/people
exports.getPeople = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await meetings.people({ date: req.query.date }) });
});

// @route   GET /api/calendar/month?year=&month=&tz=&user=
exports.getMonth = asyncHandler(async (req, res) => {
  const { year, month, tz, user, users } = req.query;
  res.json({ success: true, data: await meetings.month({ year, month, tz, user, users }) });
});

// @route   GET /api/calendar/day?date=YYYY-MM-DD&tz=&user=
exports.getDay = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await meetings.day({ date: req.query.date, tz: req.query.tz, user: req.query.user, users: req.query.users }) });
});

// @desc    Search Leads, Investors and Client contacts for the participant picker (archived records excluded)
// @route   GET /api/calendar/contacts/search?q=
exports.searchContacts = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await meetings.searchContacts({ q: req.query.q }) });
});

// @desc    Generate a Jitsi meeting link before the meeting is saved (instant, no external call)
// @route   POST /api/calendar/room
exports.generateRoom = asyncHandler(async (req, res) => {
  res.json({ success: true, data: meetings.generateRoom() });
});

// @route   POST /api/calendar/events
exports.createEvent = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await meetings.create(req.user, req.body) });
});

// @desc    Edit / reschedule a meeting (re-sends an updated invite for the same calendar event)
// @route   PATCH /api/calendar/events/:id
exports.updateEvent = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('Meeting not found', 404);
  res.json({ success: true, data: await meetings.update(req.user, req.params.id, req.body) });
});

// @route   PATCH /api/calendar/events/:id/cancel
exports.cancelEvent = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('Meeting not found', 404);
  res.json({ success: true, data: await meetings.cancel(req.user, req.params.id) });
});
