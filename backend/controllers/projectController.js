const Project = require('../models/Project');
const Client = require('../models/Client');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const { paginationResponse, buildSort, buildSearchQuery } = require('../utils/helpers');
const { buildScopeFilter, canAccessRecord, isAdmin } = require('../utils/scope');

const PROJECT_OWNERSHIP_FIELDS = ['projectManager', 'team.user'];

const stripRemovedProjectFields = (body = {}) => {
  const cleaned = { ...body };
  delete cleaned.service;
  delete cleaned.billingType;
  delete cleaned.technologies;
  delete cleaned.estimatedEndDate;
  if (cleaned.budget && typeof cleaned.budget === 'object') {
    const { estimated, ...restBudget } = cleaned.budget;
    cleaned.budget = restBudget;
  }
  return cleaned;
};

// @desc    Get all projects
// @route   GET /api/projects
// @access  Private
exports.getProjects = asyncHandler(async (req, res, next) => {
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 10;
  const skip = (page - 1) * limit;

  const filter = { isActive: true, ...buildScopeFilter(req.user, PROJECT_OWNERSHIP_FIELDS) };

  if (req.query.status) filter.status = req.query.status;
  if (req.query.client) filter.client = req.query.client;
  if (req.query.projectManager) filter.projectManager = req.query.projectManager;
  if (req.query.priority) filter.priority = req.query.priority;
  if (req.query.health) filter.health = req.query.health;

  // Team member filter
  if (req.query.teamMember) {
    filter['team.user'] = req.query.teamMember;
  }

  if (req.query.search) {
    const searchQuery = buildSearchQuery(req.query.search, ['name', 'code', 'description']);
    Object.assign(filter, searchQuery);
  }

  const sort = buildSort(req.query.sort, req.query.order);

  const [projects, total] = await Promise.all([
    Project.find(filter)
      .populate('client', 'companyName')
      .populate('projectManager', 'firstName lastName avatar')
      .sort(sort)
      .skip(skip)
      .limit(limit),
    Project.countDocuments(filter)
  ]);

  res.status(200).json({
    success: true,
    ...paginationResponse(projects, total, page, limit)
  });
});

// @desc    Get single project
// @route   GET /api/projects/:id
// @access  Private
exports.getProject = asyncHandler(async (req, res, next) => {
  const project = await Project.findById(req.params.id)
    .populate('client', 'companyName contacts')
    .populate('quote', 'quoteNumber title totalAmount')
    .populate('projectManager', 'firstName lastName email avatar phone')
    .populate('team.user', 'firstName lastName email avatar skills')
    .populate('activities.user', 'firstName lastName avatar')
    .populate('timeEntries.user', 'firstName lastName');

  if (!project) {
    return next(new AppError('Project not found', 404));
  }

  if (!canAccessRecord(req.user, project, PROJECT_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to access this project', 403));
  }

  res.status(200).json({
    success: true,
    data: project
  });
});

// @desc    Create project
// @route   POST /api/projects
// @access  Private
exports.createProject = asyncHandler(async (req, res, next) => {
  const payload = stripRemovedProjectFields(req.body);

  // Non-admins can only create projects with themselves as project manager
  if (!isAdmin(req.user)) {
    payload.projectManager = req.user._id;
  }

  const project = await Project.create(payload);

  // Update client's project count
  if (project.client) {
    await Client.findByIdAndUpdate(project.client, {
      $inc: { projectsCount: 1, activeProjectsCount: 1 }
    });
  }

  // Add activity
  project.activities.push({
    type: 'status_change',
    description: 'Project created',
    user: req.user._id
  });
  await project.save();

  res.status(201).json({
    success: true,
    data: project
  });
});

// @desc    Update project
// @route   PUT /api/projects/:id
// @access  Private
exports.updateProject = asyncHandler(async (req, res, next) => {
  let project = await Project.findById(req.params.id);

  if (!project) {
    return next(new AppError('Project not found', 404));
  }

  if (!canAccessRecord(req.user, project, PROJECT_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to update this project', 403));
  }

  const previousStatus = project.status;
  const payload = stripRemovedProjectFields(req.body);

  project = await Project.findByIdAndUpdate(req.params.id, payload, {
    new: true,
    runValidators: true
  });

  // Track status change
  if (payload.status && payload.status !== previousStatus) {
    project.activities.push({
      type: 'status_change',
      description: `Status changed from ${previousStatus} to ${payload.status}`,
      user: req.user._id,
      metadata: { previousStatus, newStatus: payload.status }
    });

    // Update client's active project count
    if (project.client) {
      if (payload.status === 'completed' || payload.status === 'cancelled') {
        await Client.findByIdAndUpdate(project.client, {
          $inc: { activeProjectsCount: -1 }
        });
      } else if (previousStatus === 'completed' || previousStatus === 'cancelled') {
        await Client.findByIdAndUpdate(project.client, {
          $inc: { activeProjectsCount: 1 }
        });
      }
    }

    await project.save();
  }

  res.status(200).json({
    success: true,
    data: project
  });
});

// @desc    Add milestone
// @route   POST /api/projects/:id/milestones
// @access  Private
exports.addMilestone = asyncHandler(async (req, res, next) => {
  const project = await Project.findById(req.params.id);

  if (!project) {
    return next(new AppError('Project not found', 404));
  }

  if (!canAccessRecord(req.user, project, PROJECT_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to modify this project', 403));
  }

  const order = project.milestones.length;
  project.milestones.push({ ...req.body, order });

  project.activities.push({
    type: 'milestone_update',
    description: `Milestone added: ${req.body.name}`,
    user: req.user._id
  });

  await project.save();

  res.status(200).json({
    success: true,
    data: project
  });
});

// @desc    Update milestone
// @route   PUT /api/projects/:id/milestones/:milestoneId
// @access  Private
exports.updateMilestone = asyncHandler(async (req, res, next) => {
  const project = await Project.findById(req.params.id);

  if (!project) {
    return next(new AppError('Project not found', 404));
  }

  if (!canAccessRecord(req.user, project, PROJECT_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to modify this project', 403));
  }

  const milestone = project.milestones.id(req.params.milestoneId);
  if (!milestone) {
    return next(new AppError('Milestone not found', 404));
  }

  const previousStatus = milestone.status;
  Object.assign(milestone, req.body);

  if (req.body.status === 'completed' && previousStatus !== 'completed') {
    milestone.completedDate = new Date();
  }

  project.activities.push({
    type: 'milestone_update',
    description: `Milestone updated: ${milestone.name}`,
    user: req.user._id
  });

  await project.save();

  res.status(200).json({
    success: true,
    data: project
  });
});

// @desc    Delete milestone
// @route   DELETE /api/projects/:id/milestones/:milestoneId
// @access  Private
exports.deleteMilestone = asyncHandler(async (req, res, next) => {
  const project = await Project.findById(req.params.id);

  if (!project) {
    return next(new AppError('Project not found', 404));
  }

  if (!canAccessRecord(req.user, project, PROJECT_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to modify this project', 403));
  }

  const milestone = project.milestones.id(req.params.milestoneId);
  if (!milestone) {
    return next(new AppError('Milestone not found', 404));
  }

  milestone.deleteOne();
  await project.save();

  res.status(200).json({
    success: true,
    data: project
  });
});

// @desc    Add team member
// @route   POST /api/projects/:id/team
// @access  Private
exports.addTeamMember = asyncHandler(async (req, res, next) => {
  const project = await Project.findById(req.params.id);

  if (!project) {
    return next(new AppError('Project not found', 404));
  }

  if (!canAccessRecord(req.user, project, PROJECT_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to modify this project', 403));
  }

  // Check if user already in team
  const exists = project.team.find(m => m.user.toString() === req.body.user);
  if (exists) {
    return next(new AppError('User is already in the team', 400));
  }

  project.team.push(req.body);

  project.activities.push({
    type: 'team_change',
    description: 'Team member added',
    user: req.user._id
  });

  await project.save();

  res.status(200).json({
    success: true,
    data: project
  });
});

// @desc    Update team member
// @route   PUT /api/projects/:id/team/:memberId
// @access  Private
exports.updateTeamMember = asyncHandler(async (req, res, next) => {
  const project = await Project.findById(req.params.id);

  if (!project) {
    return next(new AppError('Project not found', 404));
  }

  if (!canAccessRecord(req.user, project, PROJECT_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to modify this project', 403));
  }

  const member = project.team.id(req.params.memberId);
  if (!member) {
    return next(new AppError('Team member not found', 404));
  }

  Object.assign(member, req.body);
  await project.save();

  res.status(200).json({
    success: true,
    data: project
  });
});

// @desc    Remove team member
// @route   DELETE /api/projects/:id/team/:memberId
// @access  Private
exports.removeTeamMember = asyncHandler(async (req, res, next) => {
  const project = await Project.findById(req.params.id);

  if (!project) {
    return next(new AppError('Project not found', 404));
  }

  if (!canAccessRecord(req.user, project, PROJECT_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to modify this project', 403));
  }

  const member = project.team.id(req.params.memberId);
  if (!member) {
    return next(new AppError('Team member not found', 404));
  }

  member.deleteOne();

  project.activities.push({
    type: 'team_change',
    description: 'Team member removed',
    user: req.user._id
  });

  await project.save();

  res.status(200).json({
    success: true,
    data: project
  });
});

// @desc    Add time entry
// @route   POST /api/projects/:id/time-entries
// @access  Private
exports.addTimeEntry = asyncHandler(async (req, res, next) => {
  const project = await Project.findById(req.params.id);

  if (!project) {
    return next(new AppError('Project not found', 404));
  }

  if (!canAccessRecord(req.user, project, PROJECT_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to log time on this project', 403));
  }

  project.timeEntries.push({
    ...req.body,
    user: req.user._id
  });

  // Update team member's logged hours
  const teamMember = project.team.find(m => m.user.toString() === req.user._id.toString());
  if (teamMember) {
    teamMember.hoursLogged += req.body.hours;
  }

  // Update actual budget
  project.updateActualBudget();

  project.activities.push({
    type: 'time_entry',
    description: `${req.body.hours} hours logged`,
    user: req.user._id
  });

  await project.save();

  res.status(200).json({
    success: true,
    data: project
  });
});

// @desc    Delete project (soft delete)
// @route   DELETE /api/projects/:id
// @access  Private/Admin
exports.deleteProject = asyncHandler(async (req, res, next) => {
  const project = await Project.findById(req.params.id);

  if (!project) {
    return next(new AppError('Project not found', 404));
  }

  if (!canAccessRecord(req.user, project, PROJECT_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to delete this project', 403));
  }

  // Update client's project counts
  if (project.client) {
    await Client.findByIdAndUpdate(project.client, {
      $inc: { activeProjectsCount: -1 }
    });
  }

  if (req.user.role === 'superadmin') {
    await Project.findByIdAndDelete(req.params.id);
  } else {
    project.isActive = false;
    project.status = 'cancelled';
    await project.save();
  }

  res.status(200).json({
    success: true,
    message: 'Project deleted successfully'
  });
});

// @desc    Get project statistics
// @route   GET /api/projects/stats
// @access  Private
exports.getProjectStats = asyncHandler(async (req, res, next) => {
  const baseMatch = { isActive: true, ...buildScopeFilter(req.user, PROJECT_OWNERSHIP_FIELDS) };

  const stats = await Project.aggregate([
    { $match: baseMatch },
    {
      $group: {
        _id: '$status',
        count: { $sum: 1 },
        totalActual: { $sum: '$budget.actual' }
      }
    }
  ]);

  const healthStats = await Project.aggregate([
    { $match: { ...baseMatch, status: { $in: ['planning', 'in_progress', 'review'] } } },
    {
      $group: {
        _id: '$health',
        count: { $sum: 1 }
      }
    }
  ]);

  res.status(200).json({
    success: true,
    data: {
      byStatus: stats,
      byHealth: healthStats
    }
  });
});

// @desc    Get project timeline (Gantt data)
// @route   GET /api/projects/:id/timeline
// @access  Private
exports.getProjectTimeline = asyncHandler(async (req, res, next) => {
  const project = await Project.findById(req.params.id)
    .select('name startDate actualEndDate milestones projectManager team');

  if (!project) {
    return next(new AppError('Project not found', 404));
  }

  if (!canAccessRecord(req.user, project, PROJECT_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to access this project', 403));
  }

  const timeline = {
    project: {
      id: project._id,
      name: project.name,
      start: project.startDate,
      end: project.actualEndDate || null
    },
    milestones: project.milestones.map(m => ({
      id: m._id,
      name: m.name,
      start: project.startDate,
      end: m.dueDate,
      status: m.status,
      progress: m.status === 'completed' ? 100 : m.status === 'in_progress' ? 50 : 0
    }))
  };

  res.status(200).json({
    success: true,
    data: timeline
  });
});
