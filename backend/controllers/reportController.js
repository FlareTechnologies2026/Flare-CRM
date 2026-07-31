const Lead = require('../models/Lead');
const Client = require('../models/Client');
const Project = require('../models/Project');
const Quote = require('../models/Quote');
const Invoice = require('../models/Invoice');
const User = require('../models/User');
const { asyncHandler } = require('../middleware/errorHandler');
const { toCSV } = require('../utils/helpers');
const { buildScopeFilter } = require('../utils/scope');

const LEAD_FIELDS = ['assignedTo'];
const CLIENT_FIELDS = ['accountManager'];
const PROJECT_FIELDS = ['projectManager', 'team.user'];
const INVOICE_FIELDS = ['createdBy'];

// @desc    Get sales pipeline report
// @route   GET /api/reports/sales-pipeline
// @access  Private
exports.getSalesPipelineReport = asyncHandler(async (req, res, next) => {
  const { startDate, endDate } = req.query;

  const dateFilter = {};
  if (startDate) dateFilter.$gte = new Date(startDate);
  if (endDate) dateFilter.$lte = new Date(endDate);

  const matchStage = { isActive: true, ...buildScopeFilter(req.user, LEAD_FIELDS) };
  if (Object.keys(dateFilter).length) matchStage.createdAt = dateFilter;

  const pipeline = await Lead.aggregate([
    { $match: matchStage },
    {
      $group: {
        _id: '$stage',
        count: { $sum: 1 },
        totalValue: { $sum: { $ifNull: ['$estimatedBudget.max', 0] } },
        avgScore: { $avg: '$score' }
      }
    }
  ]);

  const bySource = await Lead.aggregate([
    { $match: matchStage },
    {
      $group: {
        _id: '$source',
        count: { $sum: 1 },
        won: { $sum: { $cond: [{ $eq: ['$stage', 'won'] }, 1, 0] } }
      }
    }
  ]);

  const byAssignee = await Lead.aggregate([
    { $match: { ...matchStage, assignedTo: { $ne: null } } },
    {
      $group: {
        _id: '$assignedTo',
        count: { $sum: 1 },
        won: { $sum: { $cond: [{ $eq: ['$stage', 'won'] }, 1, 0] } },
        totalValue: { $sum: { $ifNull: ['$estimatedBudget.max', 0] } }
      }
    },
    {
      $lookup: {
        from: 'users',
        localField: '_id',
        foreignField: '_id',
        as: 'user'
      }
    },
    { $unwind: '$user' },
    {
      $project: {
        userName: { $concat: ['$user.firstName', ' ', '$user.lastName'] },
        count: 1,
        won: 1,
        totalValue: 1,
        conversionRate: {
          $multiply: [{ $divide: ['$won', '$count'] }, 100]
        }
      }
    }
  ]);

  res.status(200).json({
    success: true,
    data: {
      byStage: pipeline,
      bySource,
      byAssignee
    }
  });
});

// @desc    Get revenue by service report
// @route   GET /api/reports/revenue-by-service
// @access  Private
exports.getRevenueByServiceReport = asyncHandler(async (req, res, next) => {
  const { startDate, endDate } = req.query;

  const dateFilter = {};
  if (startDate) dateFilter.$gte = new Date(startDate);
  if (endDate) dateFilter.$lte = new Date(endDate);

  const matchStage = { status: 'paid', ...buildScopeFilter(req.user, INVOICE_FIELDS) };
  if (Object.keys(dateFilter).length) matchStage.paidDate = dateFilter;

  const revenue = await Invoice.aggregate([
    { $match: matchStage },
    { $unwind: '$lineItems' },
    {
      $lookup: {
        from: 'services',
        localField: 'lineItems.service',
        foreignField: '_id',
        as: 'service'
      }
    },
    { $unwind: { path: '$service', preserveNullAndEmptyArrays: true } },
    {
      $group: {
        _id: {
          serviceId: '$service._id',
          serviceName: '$service.name',
          serviceCode: '$service.code'
        },
        revenue: { $sum: '$lineItems.total' },
        invoiceCount: { $addToSet: '$_id' }
      }
    },
    {
      $project: {
        service: '$_id',
        revenue: 1,
        invoiceCount: { $size: '$invoiceCount' }
      }
    },
    { $sort: { revenue: -1 } }
  ]);

  const total = revenue.reduce((sum, r) => sum + r.revenue, 0);

  const revenueWithPercentage = revenue.map(r => ({
    ...r,
    percentage: total > 0 ? Math.round((r.revenue / total) * 10000) / 100 : 0
  }));

  res.status(200).json({
    success: true,
    data: {
      services: revenueWithPercentage,
      totalRevenue: total
    }
  });
});

// @desc    Get project profitability report
// @route   GET /api/reports/project-profitability
// @access  Private
exports.getProjectProfitabilityReport = asyncHandler(async (req, res, next) => {
  const projects = await Project.find({
    isActive: true,
    status: { $in: ['completed', 'in_progress', 'review'] },
    ...buildScopeFilter(req.user, PROJECT_FIELDS)
  })
    .populate('service', 'name code')
    .populate('client', 'companyName')
    .select('name code budget status completionPercentage');

  const profitability = projects.map(project => {
    const estimated = project.budget?.estimated || 0;
    const actual = project.budget?.actual || 0;
    const variance = estimated - actual;
    const profitMargin = estimated > 0 ? (variance / estimated) * 100 : 0;

    return {
      project: {
        _id: project._id,
        name: project.name,
        code: project.code,
        status: project.status
      },
      service: project.service,
      client: project.client,
      estimated,
      actual,
      variance,
      profitMargin: Math.round(profitMargin * 100) / 100,
      completionPercentage: project.completionPercentage
    };
  });

  // Summary
  const summary = {
    totalEstimated: profitability.reduce((sum, p) => sum + p.estimated, 0),
    totalActual: profitability.reduce((sum, p) => sum + p.actual, 0),
    avgProfitMargin: profitability.length > 0
      ? profitability.reduce((sum, p) => sum + p.profitMargin, 0) / profitability.length
      : 0,
    profitableProjects: profitability.filter(p => p.variance >= 0).length,
    unprofitableProjects: profitability.filter(p => p.variance < 0).length
  };

  res.status(200).json({
    success: true,
    data: {
      projects: profitability.sort((a, b) => b.profitMargin - a.profitMargin),
      summary
    }
  });
});

// @desc    Get team performance report
// @route   GET /api/reports/team-performance
// @access  Private
exports.getTeamPerformanceReport = asyncHandler(async (req, res, next) => {
  const { startDate, endDate } = req.query;

  const dateFilter = {};
  if (startDate) dateFilter.$gte = new Date(startDate);
  if (endDate) dateFilter.$lte = new Date(endDate);

  // Get project completion by team member
  const projectMetrics = await Project.aggregate([
    { $match: { isActive: true, ...buildScopeFilter(req.user, PROJECT_FIELDS) } },
    { $unwind: '$team' },
    {
      $group: {
        _id: '$team.user',
        projectsWorkedOn: { $sum: 1 },
        completedProjects: {
          $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] }
        },
        totalHoursLogged: { $sum: '$team.hoursLogged' }
      }
    },
    {
      $lookup: {
        from: 'users',
        localField: '_id',
        foreignField: '_id',
        as: 'user'
      }
    },
    { $unwind: '$user' },
    {
      $project: {
        user: {
          _id: '$user._id',
          fullName: { $concat: ['$user.firstName', ' ', '$user.lastName'] },
          role: '$user.role',
          skills: '$user.skills'
        },
        projectsWorkedOn: 1,
        completedProjects: 1,
        totalHoursLogged: 1
      }
    }
  ]);

  // Get sales performance for sales reps
  const salesMetrics = await Lead.aggregate([
    { $match: { isActive: true, assignedTo: { $ne: null }, ...buildScopeFilter(req.user, LEAD_FIELDS) } },
    {
      $group: {
        _id: '$assignedTo',
        totalLeads: { $sum: 1 },
        wonLeads: { $sum: { $cond: [{ $eq: ['$stage', 'won'] }, 1, 0] } },
        lostLeads: { $sum: { $cond: [{ $eq: ['$stage', 'lost'] }, 1, 0] } },
        totalValue: { $sum: { $ifNull: ['$estimatedBudget.max', 0] } }
      }
    },
    {
      $lookup: {
        from: 'users',
        localField: '_id',
        foreignField: '_id',
        as: 'user'
      }
    },
    { $unwind: '$user' },
    { $match: { 'user.role': 'sales' } },
    {
      $project: {
        user: {
          _id: '$user._id',
          fullName: { $concat: ['$user.firstName', ' ', '$user.lastName'] }
        },
        totalLeads: 1,
        wonLeads: 1,
        lostLeads: 1,
        totalValue: 1,
        conversionRate: {
          $multiply: [{ $divide: ['$wonLeads', '$totalLeads'] }, 100]
        }
      }
    }
  ]);

  res.status(200).json({
    success: true,
    data: {
      projectMetrics,
      salesMetrics
    }
  });
});

// @desc    Get client acquisition report
// @route   GET /api/reports/client-acquisition
// @access  Private
exports.getClientAcquisitionReport = asyncHandler(async (req, res, next) => {
  const { startDate, endDate } = req.query;

  const dateFilter = {};
  if (startDate) dateFilter.$gte = new Date(startDate);
  if (endDate) dateFilter.$lte = new Date(endDate);

  const matchStage = { isActive: true, ...buildScopeFilter(req.user, CLIENT_FIELDS) };
  if (Object.keys(dateFilter).length) matchStage.createdAt = dateFilter;

  // Clients by source
  const bySource = await Client.aggregate([
    { $match: matchStage },
    {
      $group: {
        _id: '$source',
        count: { $sum: 1 },
        totalRevenue: { $sum: '$totalRevenue' }
      }
    }
  ]);

  // Clients by month
  const byMonth = await Client.aggregate([
    { $match: matchStage },
    {
      $group: {
        _id: {
          year: { $year: '$createdAt' },
          month: { $month: '$createdAt' }
        },
        count: { $sum: 1 }
      }
    },
    { $sort: { '_id.year': 1, '_id.month': 1 } }
  ]);

  // Lead to client conversion
  const conversionStats = await Lead.aggregate([
    { $match: { isActive: true, ...buildScopeFilter(req.user, LEAD_FIELDS) } },
    {
      $group: {
        _id: null,
        totalLeads: { $sum: 1 },
        convertedLeads: {
          $sum: { $cond: [{ $ne: ['$convertedToClient', null] }, 1, 0] }
        }
      }
    },
    {
      $project: {
        conversionRate: {
          $multiply: [{ $divide: ['$convertedLeads', '$totalLeads'] }, 100]
        }
      }
    }
  ]);

  // Average time to convert
  const avgConversionTime = await Lead.aggregate([
    { $match: { convertedToClient: { $ne: null }, ...buildScopeFilter(req.user, LEAD_FIELDS) } },
    {
      $project: {
        conversionDays: {
          $divide: [
            { $subtract: ['$wonDate', '$createdAt'] },
            1000 * 60 * 60 * 24
          ]
        }
      }
    },
    {
      $group: {
        _id: null,
        avgDays: { $avg: '$conversionDays' }
      }
    }
  ]);

  res.status(200).json({
    success: true,
    data: {
      bySource,
      byMonth,
      conversionRate: conversionStats[0]?.conversionRate || 0,
      avgConversionDays: Math.round(avgConversionTime[0]?.avgDays || 0)
    }
  });
});

// @desc    Export report to CSV
// @route   GET /api/reports/export/:type
// @access  Private
exports.exportReport = asyncHandler(async (req, res, next) => {
  const { type } = req.params;

  let data = [];
  let headers = [];

  switch (type) {
    case 'leads':
      data = await Lead.find({ isActive: true, ...buildScopeFilter(req.user, LEAD_FIELDS) })
        .populate('assignedTo', 'firstName lastName')
        .lean();
      headers = [
        { label: 'Name', key: 'firstName' },
        { label: 'Last Name', key: 'lastName' },
        { label: 'Email', key: 'email' },
        { label: 'Company', key: 'company' },
        { label: 'Stage', key: 'stage' },
        { label: 'Score', key: 'score' },
        { label: 'Source', key: 'source' },
        { label: 'Created', key: 'createdAt' }
      ];
      break;

    case 'clients':
      data = await Client.find({ isActive: true, ...buildScopeFilter(req.user, CLIENT_FIELDS) }).lean();
      headers = [
        { label: 'Company', key: 'companyName' },
        { label: 'Industry', key: 'industry' },
        { label: 'Status', key: 'status' },
        { label: 'Tier', key: 'tier' },
        { label: 'Total Revenue', key: 'totalRevenue' },
        { label: 'Created', key: 'createdAt' }
      ];
      break;

    case 'projects':
      data = await Project.find({ isActive: true, ...buildScopeFilter(req.user, PROJECT_FIELDS) })
        .populate('service', 'name')
        .populate('client', 'companyName')
        .lean();
      headers = [
        { label: 'Name', key: 'name' },
        { label: 'Code', key: 'code' },
        { label: 'Client', key: 'client.companyName' },
        { label: 'Service', key: 'service.name' },
        { label: 'Status', key: 'status' },
        { label: 'Budget', key: 'budget.estimated' },
        { label: 'Start Date', key: 'startDate' },
        { label: 'End Date', key: 'estimatedEndDate' }
      ];
      break;

    case 'invoices':
      data = await Invoice.find({ isActive: true, ...buildScopeFilter(req.user, INVOICE_FIELDS) })
        .populate('client', 'companyName')
        .lean();
      headers = [
        { label: 'Invoice #', key: 'invoiceNumber' },
        { label: 'Client', key: 'client.companyName' },
        { label: 'Status', key: 'status' },
        { label: 'Total', key: 'totalAmount' },
        { label: 'Paid', key: 'paidAmount' },
        { label: 'Balance', key: 'balanceDue' },
        { label: 'Due Date', key: 'dueDate' },
        { label: 'Issue Date', key: 'issueDate' }
      ];
      break;

    default:
      return res.status(400).json({
        success: false,
        message: 'Invalid report type'
      });
  }

  const csv = toCSV(data, headers);

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename=${type}_report_${Date.now()}.csv`);
  res.send(csv);
});
