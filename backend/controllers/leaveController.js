const Leave = require('../models/Leave');
const User = require('../models/User');
const { AppError, asyncHandler } = require('../middleware/errorHandler');
const { notifyLeaveApplication } = require('../utils/notifications');
const {
  countBusinessDays,
  attributedMonthKey,
  MONTHLY_PAID_ALLOWANCE
} = require('../utils/leaveDays');

const POPULATE_USER = 'firstName lastName email role';
const POPULATE_REVIEWER = 'firstName lastName';

const canManageLeaves = (user) =>
  user.role === 'superadmin' || (user.permissions || []).includes('leaves.manage');

const monthRange = (startDate) => {
  const key = attributedMonthKey(startDate);
  const [year, month] = key.split('-').map(Number);
  return {
    key,
    start: new Date(year, month - 1, 1),
    next: new Date(year, month, 1)
  };
};

const getUsedApproved = async (userId, startDate, excludeId) => {
  const { start, next } = monthRange(startDate);
  const query = {
    user: userId,
    leaveType: 'monthly_paid',
    status: 'Approved',
    isActive: true,
    startDate: { $gte: start, $lt: next }
  };
  if (excludeId) query._id = { $ne: excludeId };
  const leaves = await Leave.find(query).select('days');
  return leaves.reduce((sum, l) => sum + (l.days || 0), 0);
};

const populateLeave = (id) =>
  Leave.findById(id)
    .populate('user', POPULATE_USER)
    .populate('reviewedBy', POPULATE_REVIEWER);

// @desc    Get leaves (own, or all if leaves.manage)
// @route   GET /api/leaves
// @access  Private
const getLeaves = asyncHandler(async (req, res) => {
  const page = parseInt(req.query.page, 10) || 1;
  const limit = parseInt(req.query.limit, 10) || 20;
  const skip = (page - 1) * limit;
  const manage = canManageLeaves(req.user);

  const query = { isActive: true };
  if (!manage) {
    query.user = req.user._id;
  } else if (req.query.user) {
    query.user = req.query.user;
  }

  if (req.query.status) query.status = req.query.status;
  if (req.query.leaveType) query.leaveType = req.query.leaveType;

  if (req.query.search) {
    const term = req.query.search.trim();
    const or = [
      { reason: { $regex: term, $options: 'i' } },
      { leaveType: { $regex: term.replace(/\s+/g, '_'), $options: 'i' } }
    ];
    if (manage) {
      const nameParts = term.split(/\s+/).filter(Boolean);
      const nameQuery = nameParts.length > 1
        ? {
            $and: [
              { firstName: { $regex: nameParts[0], $options: 'i' } },
              { lastName: { $regex: nameParts.slice(1).join(' '), $options: 'i' } }
            ]
          }
        : {
            $or: [
              { firstName: { $regex: term, $options: 'i' } },
              { lastName: { $regex: term, $options: 'i' } }
            ]
          };
      const matchingUsers = await User.find(nameQuery).select('_id');
      if (matchingUsers.length) {
        or.push({ user: { $in: matchingUsers.map(u => u._id) } });
      }
    }
    query.$or = or;
  }

  const total = await Leave.countDocuments(query);
  const leaves = await Leave.find(query)
    .populate('user', POPULATE_USER)
    .populate('reviewedBy', POPULATE_REVIEWER)
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit);

  res.status(200).json({
    success: true,
    data: leaves,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  });
});

// @desc    Current-month monthly-paid balance
// @route   GET /api/leaves/balance
// @access  Private
const getMyBalance = asyncHandler(async (req, res) => {
  const manage = canManageLeaves(req.user);
  const userId = (manage && req.query.userId) ? req.query.userId : req.user._id;
  const now = new Date();
  const { key } = monthRange(now);
  const usedApproved = await getUsedApproved(userId, now);
  const remaining = Math.max(0, MONTHLY_PAID_ALLOWANCE - usedApproved);

  res.status(200).json({
    success: true,
    data: {
      month: key,
      allowance: MONTHLY_PAID_ALLOWANCE,
      usedApproved,
      remaining
    }
  });
});

// @desc    Apply for leave
// @route   POST /api/leaves
// @access  Private
const createLeave = asyncHandler(async (req, res) => {
  const { leaveType, startDate, endDate, reason } = req.body;

  const start = new Date(startDate);
  const end = new Date(endDate);
  start.setHours(0, 0, 0, 0);
  end.setHours(0, 0, 0, 0);

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  if (end < start) {
    throw new AppError('End date cannot be before start date', 400);
  }
  if (start < today) {
    throw new AppError('Start date cannot be in the past', 400);
  }

  const days = countBusinessDays(start, end);
  if (days < 1) {
    throw new AppError('Leave must cover at least one working day', 400);
  }

  if (leaveType === 'monthly_paid') {
    const usedApproved = await getUsedApproved(req.user._id, start);
    if (usedApproved + days > MONTHLY_PAID_ALLOWANCE) {
      const remaining = Math.max(0, MONTHLY_PAID_ALLOWANCE - usedApproved);
      const month = attributedMonthKey(start);
      throw new AppError(
        `This exceeds your 2 paid days for ${month} — you have ${remaining} left`,
        400
      );
    }
  }

  const leave = await Leave.create({
    user: req.user._id,
    leaveType,
    startDate: start,
    endDate: end,
    days,
    reason,
    status: 'Pending'
  });

  notifyLeaveApplication(leave._id)
    .catch(err => console.error('[notifications] Leave application email failed:', err));

  const populated = await populateLeave(leave._id);

  res.status(201).json({
    success: true,
    data: populated,
    message: 'Leave request submitted'
  });
});

// @desc    Approve or reject a pending leave
// @route   PATCH /api/leaves/:id/status
// @access  Private (leaves.manage)
const updateLeaveStatus = asyncHandler(async (req, res) => {
  const { status, adminComments } = req.body;
  const leave = await Leave.findById(req.params.id).populate('user', POPULATE_USER);

  if (!leave || !leave.isActive) {
    throw new AppError('Leave request not found', 404);
  }
  if (leave.status !== 'Pending') {
    throw new AppError('Only pending leave requests can be reviewed', 400);
  }

  if (status === 'Approved' && leave.leaveType === 'monthly_paid') {
    const applicantId = leave.user?._id || leave.user;
    const usedApproved = await getUsedApproved(applicantId, leave.startDate, leave._id);
    if (usedApproved + leave.days > MONTHLY_PAID_ALLOWANCE) {
      const month = attributedMonthKey(leave.startDate);
      const name = leave.user
        ? `${leave.user.firstName} ${leave.user.lastName}`
        : 'this user';
      throw new AppError(
        `Cannot approve — would exceed ${name}'s 2 paid days for ${month}`,
        400
      );
    }
  }

  leave.status = status;
  leave.adminComments = adminComments || '';
  leave.reviewedBy = req.user._id;
  leave.reviewedAt = new Date();
  await leave.save();

  const populated = await populateLeave(leave._id);

  res.status(200).json({
    success: true,
    data: populated,
    message: `Leave ${status.toLowerCase()}`
  });
});

module.exports = {
  getLeaves,
  getMyBalance,
  createLeave,
  updateLeaveStatus
};
