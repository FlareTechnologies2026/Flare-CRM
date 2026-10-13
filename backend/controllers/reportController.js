const Lead = require('../models/Lead');
const Client = require('../models/Client');
const Board = require('../models/Board');
const Card = require('../models/Card');
const Quote = require('../models/Quote');
const Invoice = require('../models/Invoice');
const User = require('../models/User');
const { asyncHandler } = require('../middleware/errorHandler');
const { toCSV } = require('../utils/helpers');
const { buildScopeFilter } = require('../utils/scope');

const LEAD_FIELDS = ['assignedTo'];
const CLIENT_FIELDS = ['accountManager'];
const INVOICE_FIELDS = ['createdBy'];
const { BILLING_ENABLED } = require('../utils/featureFlags');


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
  if (!BILLING_ENABLED) {
    return res.status(404).json({ success: false, message: 'Revenue reports are unavailable (invoicing is disabled)' });
  }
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

    case 'cards':
      data = (await Card.find({ archivedAt: null })
        .populate('board', 'name')
        .populate('list', 'name')
        .populate('assignees', 'firstName lastName')
        .lean()).map((c) => ({
          board: c.board ? c.board.name : '',
          list: c.list ? c.list.name : '',
          title: c.title,
          members: (c.assignees || []).map((a) => a.firstName + ' ' + a.lastName).join('; '),
          deadline: c.deadline || '',
          completed: c.doneAt || ''
        }));
      headers = [
        { label: 'Board', key: 'board' },
        { label: 'List', key: 'list' },
        { label: 'Card', key: 'title' },
        { label: 'Members', key: 'members' },
        { label: 'Due date', key: 'deadline' },
        { label: 'Completed', key: 'completed' }
      ];
      break;

    case 'boards':
      data = (await Board.find({ archivedAt: null }).populate('client', 'companyName').lean()).map((b) => ({
        name: b.name,
        client: b.client ? b.client.companyName : '',
        members: (b.members || []).length,
        created: b.createdAt
      }));
      headers = [
        { label: 'Board', key: 'name' },
        { label: 'Client', key: 'client' },
        { label: 'Members', key: 'members' },
        { label: 'Created', key: 'created' }
      ];
      break;

    case 'invoices':
      if (!BILLING_ENABLED) {
        return res.status(400).json({ success: false, message: 'Invalid report type' });
      }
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
