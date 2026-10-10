const Lead = require('../models/Lead');
const Client = require('../models/Client');
const Project = require('../models/Project');
const Card = require('../models/Card');
const { calculateDeadlineHealth, getHealthStatus } = require('../utils/deadlineHealth');
const Quote = require('../models/Quote');
const Invoice = require('../models/Invoice');
const User = require('../models/User');
const AuditLog = require('../models/AuditLog');
const { asyncHandler } = require('../middleware/errorHandler');
const { buildScopeFilter, isAdmin } = require('../utils/scope');
const { BILLING_ENABLED } = require('../utils/featureFlags');


const LEAD_FIELDS = ['assignedTo'];
const CLIENT_FIELDS = ['accountManager'];
const PROJECT_FIELDS = ['projectManager', 'team.user'];
const INVOICE_FIELDS = ['createdBy'];

// @desc    Get dashboard overview
// @route   GET /api/dashboard
// @access  Private
exports.getDashboard = asyncHandler(async (req, res, next) => {
  const [
    leadStats,
    clientStats,
    projectStats,
    invoiceStats,
    recentActivities
  ] = await Promise.all([
    getLeadStats(req.user),
    getClientStats(req.user),
    getProjectStats(req.user),
    getInvoiceStats(req.user),
    getRecentActivities(req.user)
  ]);

  res.status(200).json({
    success: true,
    data: {
      leads: leadStats,
      clients: clientStats,
      projects: projectStats,
      invoices: invoiceStats,
      recentActivities
    }
  });
});

// @desc    Cards and projects assigned to the logged-in user
// @route   GET /api/dashboard/my-work
// @access  Private
// Always keyed off req.user: there is deliberately no way to ask for another user's work.
exports.getMyWork = asyncHandler(async (req, res, next) => {
  const userId = req.user._id;

  const projects = await Project.find({
    isActive: true,
    status: { $in: ['planning', 'in_progress', 'review', 'on_hold'] },
    $or: [{ projectManager: userId }, { 'team.user': userId }]
  })
    .populate('client', 'companyName')
    .select('name code status client')
    .sort({ updatedAt: -1 })
    .limit(50);

  const projectIds = projects.map((p) => p._id);
  const projectCards = await Card.find({ project: { $in: projectIds } }).select('project status deadline');
  const cardsByProject = {};
  projectCards.forEach((c) => {
    const pid = c.project.toString();
    if (!cardsByProject[pid]) cardsByProject[pid] = [];
    cardsByProject[pid].push(c);
  });

  const projectsWithHealth = projects.map((p) => {
    const deadlineHealth = calculateDeadlineHealth(cardsByProject[p._id.toString()] || []);
    return { ...p.toObject(), deadlineHealth, healthStatus: getHealthStatus(deadlineHealth) };
  });

  // Open cards only (a finished card is no longer something to act on), nearest deadline first.
  const cards = await Card.find({ assignees: userId, status: { $in: ['todo', 'in_progress'] } })
    .populate({ path: 'project', select: 'name code isActive', match: { isActive: true } })
    .select('title description status deadline project')
    .limit(100);

  const myCards = cards
    .filter((c) => c.project)
    .sort((a, b) => {
      if (!a.deadline && !b.deadline) return 0;
      if (!a.deadline) return 1;
      if (!b.deadline) return -1;
      return new Date(a.deadline) - new Date(b.deadline);
    });

  res.status(200).json({
    success: true,
    data: { cards: myCards, projects: projectsWithHealth }
  });
});

// @desc    Get revenue analytics
// @route   GET /api/dashboard/revenue
// @access  Private
exports.getRevenueAnalytics = asyncHandler(async (req, res, next) => {
  // Revenue comes only from paid invoices; with billing disconnected there is nothing to report.
  if (!BILLING_ENABLED) {
    return res.status(200).json({ success: true, data: { totalRevenue: 0, outstanding: { total: 0, count: 0 }, byService: [], monthlyTrend: [] } });
  }
  const period = req.query.period || '12months';

  let dateFilter = {};
  const now = new Date();

  switch (period) {
    case '30days':
      dateFilter = { $gte: new Date(now.setDate(now.getDate() - 30)) };
      break;
    case '90days':
      dateFilter = { $gte: new Date(now.setDate(now.getDate() - 90)) };
      break;
    case '12months':
    default:
      dateFilter = { $gte: new Date(now.setMonth(now.getMonth() - 12)) };
  }

  const invoiceScope = buildScopeFilter(req.user, INVOICE_FIELDS);

  // Revenue by service type
  const revenueByService = await Invoice.aggregate([
    {
      $match: {
        status: 'paid',
        paidDate: dateFilter,
        ...invoiceScope
      }
    },
    { $unwind: '$lineItems' },
    {
      $lookup: {
        from: 'services',
        localField: 'lineItems.service',
        foreignField: '_id',
        as: 'serviceInfo'
      }
    },
    { $unwind: { path: '$serviceInfo', preserveNullAndEmptyArrays: true } },
    {
      $group: {
        _id: '$serviceInfo.name',
        revenue: { $sum: '$lineItems.total' },
        count: { $sum: 1 }
      }
    },
    { $sort: { revenue: -1 } }
  ]);

  // Monthly revenue trend
  const monthlyRevenue = await Invoice.aggregate([
    {
      $match: {
        status: 'paid',
        paidDate: dateFilter,
        ...invoiceScope
      }
    },
    {
      $group: {
        _id: {
          year: { $year: '$paidDate' },
          month: { $month: '$paidDate' }
        },
        revenue: { $sum: '$totalAmount' },
        count: { $sum: 1 }
      }
    },
    { $sort: { '_id.year': 1, '_id.month': 1 } }
  ]);

  // Total revenue
  const totalRevenue = await Invoice.aggregate([
    {
      $match: {
        status: 'paid',
        paidDate: dateFilter,
        ...invoiceScope
      }
    },
    {
      $group: {
        _id: null,
        total: { $sum: '$totalAmount' }
      }
    }
  ]);

  // Outstanding invoices
  const outstanding = await Invoice.aggregate([
    {
      $match: {
        status: { $in: ['sent', 'viewed', 'partially_paid', 'overdue'] },
        ...invoiceScope
      }
    },
    {
      $group: {
        _id: null,
        total: { $sum: '$balanceDue' },
        count: { $sum: 1 }
      }
    }
  ]);

  res.status(200).json({
    success: true,
    data: {
      totalRevenue: totalRevenue[0]?.total || 0,
      outstanding: outstanding[0] || { total: 0, count: 0 },
      byService: revenueByService,
      monthlyTrend: monthlyRevenue
    }
  });
});

// @desc    Get lead pipeline
// @route   GET /api/dashboard/pipeline
// @access  Private
exports.getLeadPipeline = asyncHandler(async (req, res, next) => {
  const pipeline = await Lead.aggregate([
    { $match: { isActive: true, ...buildScopeFilter(req.user, LEAD_FIELDS) } },
    {
      $group: {
        _id: '$stage',
        count: { $sum: 1 },
        totalBudget: {
          $sum: {
            $ifNull: ['$estimatedBudget.max', 0]
          }
        }
      }
    }
  ]);

  // Order stages properly
  const stageOrder = ['new', 'qualified', 'proposal', 'negotiation', 'won', 'lost'];
  const orderedPipeline = stageOrder.map(stage => {
    const found = pipeline.find(p => p._id === stage);
    return {
      stage,
      count: found?.count || 0,
      totalBudget: found?.totalBudget || 0
    };
  });

  // Calculate conversion rates
  const totalLeads = orderedPipeline.reduce((sum, p) => sum + p.count, 0);
  const wonLeads = orderedPipeline.find(p => p.stage === 'won')?.count || 0;
  const conversionRate = totalLeads > 0 ? (wonLeads / totalLeads) * 100 : 0;

  res.status(200).json({
    success: true,
    data: {
      pipeline: orderedPipeline,
      totalLeads,
      conversionRate: Math.round(conversionRate * 100) / 100
    }
  });
});

// @desc    Get team utilization
// @route   GET /api/dashboard/team-utilization
// @access  Private
exports.getTeamUtilization = asyncHandler(async (req, res, next) => {
  // Non-admins only see their own utilization
  const userFilter = isAdmin(req.user)
    ? { isActive: true, role: 'fte' }
    : { _id: req.user._id };

  const users = await User.find(userFilter).select('firstName lastName role skills availability');

  const projectScope = buildScopeFilter(req.user, PROJECT_FIELDS);

  const allocations = await Project.aggregate([
    {
      $match: {
        status: { $in: ['planning', 'in_progress', 'review'] },
        isActive: true,
        ...projectScope
      }
    },
    { $unwind: '$team' },
    { $match: { 'team.isActive': true } },
    {
      $group: {
        _id: '$team.user',
        totalAllocation: { $sum: '$team.allocation' },
        projectCount: { $sum: 1 }
      }
    }
  ]);

  const allocationMap = {};
  allocations.forEach(a => {
    allocationMap[a._id.toString()] = a;
  });

  const teamUtilization = users.map(user => {
    const allocation = allocationMap[user._id.toString()];
    return {
      user: {
        _id: user._id,
        firstName: user.firstName,
        lastName: user.lastName,
        fullName: user.fullName,
        role: user.role,
        skills: user.skills,
        availability: user.availability
      },
      allocation: allocation?.totalAllocation || 0,
      projectCount: allocation?.projectCount || 0,
      status: getUtilizationStatus(allocation?.totalAllocation || 0)
    };
  });

  // Calculate averages
  const avgUtilization = teamUtilization.length > 0
    ? teamUtilization.reduce((sum, t) => sum + t.allocation, 0) / teamUtilization.length
    : 0;

  const utilizationBreakdown = {
    underutilized: teamUtilization.filter(t => t.status === 'underutilized').length,
    optimal: teamUtilization.filter(t => t.status === 'optimal').length,
    overutilized: teamUtilization.filter(t => t.status === 'overutilized').length
  };

  res.status(200).json({
    success: true,
    data: {
      team: teamUtilization,
      averageUtilization: Math.round(avgUtilization),
      breakdown: utilizationBreakdown
    }
  });
});

// @desc    Get recent activities
// @route   GET /api/dashboard/activities
// @access  Private
exports.getActivities = asyncHandler(async (req, res, next) => {
  const limit = parseInt(req.query.limit) || 20;

  // Non-admins only see their own activities
  const activityFilter = { action: { $ne: 'read' } };
  if (!isAdmin(req.user)) {
    activityFilter.user = req.user._id;
  }

  const activities = await AuditLog.find(activityFilter)
    .populate('user', 'firstName lastName avatar')
    .sort({ createdAt: -1 })
    .limit(limit);

  res.status(200).json({
    success: true,
    data: activities
  });
});

// @desc    Get project health summary
// @route   GET /api/dashboard/project-health
// @access  Private
exports.getProjectHealth = asyncHandler(async (req, res, next) => {
  const projects = await Project.find({
    isActive: true,
    status: { $in: ['planning', 'in_progress', 'review'] },
    ...buildScopeFilter(req.user, PROJECT_FIELDS)
  })
    .populate('client', 'companyName')
    .populate('projectManager', 'firstName lastName')
    .select('name code status completionPercentage');

  const projectIds = projects.map(p => p._id);
  const allCards = await Card.find({ project: { $in: projectIds } }).select('project status deadline');
  const cardsByProject = {};
  allCards.forEach(c => {
    const pid = c.project.toString();
    if (!cardsByProject[pid]) cardsByProject[pid] = [];
    cardsByProject[pid].push(c);
  });

  const healthSummary = { perfect: [], good: [], average: [], critical: [] };

  projects.forEach(project => {
    const deadlineHealth = calculateDeadlineHealth(cardsByProject[project._id.toString()] || []);
    const key = getHealthStatus(deadlineHealth);
    healthSummary[key].push({ ...project.toObject(), deadlineHealth });
  });

  res.status(200).json({
    success: true,
    data: {
      summary: {
        perfect: healthSummary.perfect.length,
        good: healthSummary.good.length,
        average: healthSummary.average.length,
        critical: healthSummary.critical.length
      },
      projects: healthSummary
    }
  });
});

// Helper functions
async function getLeadStats(user) {
  const scope = buildScopeFilter(user, LEAD_FIELDS);
  const [total, newThisMonth, qualified, pipeline] = await Promise.all([
    Lead.countDocuments({ isActive: true, ...scope }),
    Lead.countDocuments({
      isActive: true,
      createdAt: { $gte: new Date(new Date().setDate(1)) },
      ...scope
    }),
    Lead.countDocuments({ isActive: true, stage: 'qualified', ...scope }),
    Lead.aggregate([
      { $match: { isActive: true, stage: { $nin: ['won', 'lost'] }, ...scope } },
      {
        $group: {
          _id: null,
          totalValue: { $sum: '$estimatedBudget.max' }
        }
      }
    ])
  ]);

  return {
    total,
    newThisMonth,
    qualified,
    pipelineValue: pipeline[0]?.totalValue || 0
  };
}

async function getClientStats(user) {
  const scope = buildScopeFilter(user, CLIENT_FIELDS);
  const [total, active, newThisMonth] = await Promise.all([
    Client.countDocuments({ isActive: true, ...scope }),
    Client.countDocuments({ isActive: true, status: 'active', ...scope }),
    Client.countDocuments({
      isActive: true,
      createdAt: { $gte: new Date(new Date().setDate(1)) },
      ...scope
    })
  ]);

  return { total, active, newThisMonth };
}

async function getProjectStats(user) {
  const scope = buildScopeFilter(user, PROJECT_FIELDS);
  const [total, active, completed] = await Promise.all([
    Project.countDocuments({ isActive: true, ...scope }),
    Project.countDocuments({
      isActive: true,
      status: { $in: ['planning', 'in_progress', 'review'] },
      ...scope
    }),
    Project.countDocuments({
      isActive: true,
      status: 'completed',
      actualEndDate: { $gte: new Date(new Date().setDate(1)) },
      ...scope
    })
  ]);

  return { total, active, completedThisMonth: completed };
}

async function getInvoiceStats(user) {
  if (!BILLING_ENABLED) {
    return { paidThisMonth: { total: 0, count: 0 }, outstanding: { total: 0, count: 0 }, overdue: { total: 0, count: 0 } };
  }
  const scope = buildScopeFilter(user, INVOICE_FIELDS);
  const [paid, outstanding, overdue] = await Promise.all([
    Invoice.aggregate([
      {
        $match: {
          status: 'paid',
          paidDate: { $gte: new Date(new Date().setDate(1)) },
          ...scope
        }
      },
      {
        $group: {
          _id: null,
          total: { $sum: '$totalAmount' },
          count: { $sum: 1 }
        }
      }
    ]),
    Invoice.aggregate([
      {
        $match: {
          status: { $in: ['sent', 'viewed', 'partially_paid'] },
          ...scope
        }
      },
      {
        $group: {
          _id: null,
          total: { $sum: '$balanceDue' },
          count: { $sum: 1 }
        }
      }
    ]),
    Invoice.aggregate([
      { $match: { status: 'overdue', ...scope } },
      {
        $group: {
          _id: null,
          total: { $sum: '$balanceDue' },
          count: { $sum: 1 }
        }
      }
    ])
  ]);

  return {
    paidThisMonth: paid[0] || { total: 0, count: 0 },
    outstanding: outstanding[0] || { total: 0, count: 0 },
    overdue: overdue[0] || { total: 0, count: 0 }
  };
}

async function getRecentActivities(user) {
  const filter = { action: { $ne: 'read' } };
  if (!isAdmin(user)) filter.user = user._id;
  return await AuditLog.find(filter)
    .populate('user', 'firstName lastName avatar')
    .sort({ createdAt: -1 })
    .limit(10);
}

function getUtilizationStatus(allocation) {
  if (allocation < 50) return 'underutilized';
  if (allocation <= 100) return 'optimal';
  return 'overutilized';
}
