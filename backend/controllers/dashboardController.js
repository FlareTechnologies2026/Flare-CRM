const Lead = require('../models/Lead');
const Client = require('../models/Client');
const Board = require('../models/Board');
const CardCompletion = require('../models/CardCompletion');
const Card = require('../models/Card');
const { openCardFilter } = require('../services/boards/queries');
const { openTrelloCards } = require('../services/trello/openCards');
const Quote = require('../models/Quote');
const Invoice = require('../models/Invoice');
const User = require('../models/User');
const AuditLog = require('../models/AuditLog');
const { asyncHandler } = require('../middleware/errorHandler');
const { STAGE_VALUES, stageExpr, stageQuery } = require('../utils/leadStages');
const { proposalInr, pipelineValue } = require('../services/leadMetrics');
const { getUsdToInr } = require('../utils/exchangeRate');
const { followUpFilter } = require('../utils/followUp');
const { buildScopeFilter, isAdmin } = require('../utils/scope');
const { BILLING_ENABLED } = require('../utils/featureFlags');


const LEAD_FIELDS = ['assignedTo'];
const CLIENT_FIELDS = ['accountManager'];
const INVOICE_FIELDS = ['createdBy'];

// @desc    Get dashboard overview
// @route   GET /api/dashboard
// @access  Private
exports.getDashboard = asyncHandler(async (req, res, next) => {
  const [
    leadStats,
    clientStats,
    cardStats,
    invoiceStats,
    recentActivities
  ] = await Promise.all([
    getLeadStats(req.user),
    getClientStats(req.user),
    getCardStats(req.user),
    getInvoiceStats(req.user),
    getRecentActivities(req.user)
  ]);

  res.status(200).json({
    success: true,
    data: {
      leads: leadStats,
      clients: clientStats,
      cards: cardStats,
      invoices: invoiceStats,
      recentActivities
    }
  });
});

// @desc    Cards and boards for the logged-in user
// @route   GET /api/dashboard/my-work
// @access  Private
// Always keyed off req.user: there is deliberately no way to ask for another user's work.
exports.getMyWork = asyncHandler(async (req, res, next) => {
  const userId = req.user._id;
  const now = new Date();

  // Open cards assigned to me (not complete, not archived, on live boards and lists), nearest due date first
  const cards = await Card.find(await openCardFilter({ assignees: userId }))
    .populate({ path: 'board', select: 'name archivedAt', match: { archivedAt: null } })
    .populate('list', 'name')
    .select('title deadline board list')
    .limit(200)
    .lean();

  const trelloCards = (await openTrelloCards({ assignees: userId })).map((c) => ({
    _id: c._id, title: c.title, deadline: c.deadline, board: { name: c.boardName }, list: null, source: c.source, url: c.url
  }));

  const myCards = [...cards.filter((c) => c.board), ...trelloCards]
    .sort((a, b) => {
      if (!a.deadline && !b.deadline) return 0;
      if (!a.deadline) return 1;
      if (!b.deadline) return -1;
      return new Date(a.deadline) - new Date(b.deadline);
    })
    .slice(0, 100);

  // Boards I am a member of, with my open / overdue counts on each
  const boards = await Board.find({ archivedAt: null, 'members.user': userId })
    .populate('client', 'companyName')
    .select('name color client')
    .sort({ updatedAt: -1 })
    .limit(50)
    .lean();
  const perBoard = new Map();
  for (const c of myCards) {
    if (c.source === 'trello') continue;
    const k = String(c.board._id);
    const r = perBoard.get(k) || { openCards: 0, overdueCards: 0 };
    r.openCards += 1;
    if (c.deadline && new Date(c.deadline) < now) r.overdueCards += 1;
    perBoard.set(k, r);
  }

  res.status(200).json({
    success: true,
    data: {
      cards: myCards,
      boards: boards.map((b) => ({ ...b, ...(perBoard.get(String(b._id)) || { openCards: 0, overdueCards: 0 }) }))
    }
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
  const rate = await getUsdToInr();
  const pipeline = await Lead.aggregate([
    { $match: { isActive: true, ...buildScopeFilter(req.user, LEAD_FIELDS) } },
    {
      $group: {
        _id: stageExpr('$stage'),
        count: { $sum: 1 },
        // Rupee value of the proposals in the stage (a dollar proposal is converted at the current rate)
        totalBudget: { $sum: proposalInr(rate) }
      }
    }
  ]);

  // Order stages properly
  const stageOrder = STAGE_VALUES;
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
  const lostLeads = orderedPipeline.find(p => p.stage === 'lost')?.count || 0;
  // Won / (Won + Lost): the same definition as the lead pipeline report
  const conversionRate = wonLeads + lostLeads > 0 ? (wonLeads / (wonLeads + lostLeads)) * 100 : 0;

  res.status(200).json({
    success: true,
    data: {
      pipeline: orderedPipeline,
      totalLeads,
      conversionRate: Math.round(conversionRate * 100) / 100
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

async function getLeadStats(user) {
  const scope = buildScopeFilter(user, LEAD_FIELDS);
  const rate = await getUsdToInr();
  const [total, newThisMonth, qualified, pipeline, overdueFollowUps] = await Promise.all([
    Lead.countDocuments({ isActive: true, ...scope }),
    Lead.countDocuments({
      isActive: true,
      createdAt: { $gte: new Date(new Date().setDate(1)) },
      ...scope
    }),
    Lead.countDocuments({ isActive: true, stage: stageQuery('contacted'), ...scope }),
    pipelineValue({ isActive: true, ...scope }, rate),
    Lead.countDocuments({ ...followUpFilter('overdue'), ...scope })
  ]);

  return {
    total,
    newThisMonth,
    qualified,
    // Proposal value (rupees) of leads in Proposal Sent and Negotiation, and how many leads that is
    pipelineValue: pipeline.totalInr,
    proposalsPending: pipeline.count,
    overdueFollowUps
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

// My open and overdue cards, completed this month (IST, like the KPIs) and the number of live boards I am on
async function getCardStats(user) {
  const now = new Date();
  const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const monthStart = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - IST_OFFSET_MS);

  const [openCards, overdueCards, completedThisMonth, boards, trello] = await Promise.all([
    Card.countDocuments(await openCardFilter({ assignees: user._id })),
    Card.countDocuments(await openCardFilter({ assignees: user._id, deadline: { $lt: now } })),
    CardCompletion.countDocuments({ assignees: user._id, doneAt: { $gte: monthStart } }),
    Board.countDocuments({ archivedAt: null, 'members.user': user._id }),
    openTrelloCards({ assignees: user._id })
  ]);
  const trelloOverdue = trello.filter((c) => c.deadline && c.deadline < now).length;
  return { openCards: openCards + trello.length, overdueCards: overdueCards + trelloOverdue, completedThisMonth, boards };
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
