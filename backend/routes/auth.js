const express = require('express');
const router = express.Router();
const { protect, authorize } = require('../middleware/auth');
const { validate, schemas } = require('../middleware/validate');
const { authLimiter, passwordResetLimiter } = require('../middleware/rateLimiter');
const {
  register,
  login,
  getMe,
  updateDetails,
  updatePassword,
  updatePreferences,
  logout
} = require('../controllers/authController');

router.post('/register', protect, authorize('superadmin'), validate(schemas.register), register);
router.post('/login', authLimiter, validate(schemas.login), login);
router.get('/me', protect, getMe);
router.put('/updatedetails', protect, updateDetails);
router.put('/updatepassword', protect, passwordResetLimiter, validate(schemas.updatePassword), updatePassword);
router.put('/preferences', protect, validate(schemas.updatePreferences), updatePreferences);
router.post('/logout', protect, logout);

module.exports = router;
