const mongoose = require('mongoose');
const Project = require('../models/Project');
const Client = require('../models/Client');
const Card = require('../models/Card');
const CardCompletion = require('../models/CardCompletion');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const { paginationResponse, buildSort, buildSearchQuery } = require('../utils/helpers');
const { buildScopeFilter, canAccessRecord, isAdmin } = require('../utils/scope');
const { notifyCardAssignment } = require('../utils/notifications');
const { calculateDeadlineHealth, getHealthStatus, MIN_HEALTH } = require('../utils/deadlineHealth');
const { parseProjectName, deriveNameClientPart, deriveCodeClientPrefix, validateMotive, deriveCodePrefix, escapeRegex, lettersOnly } = require('../utils/projectNaming');

const PROJECT_OWNERSHIP_FIELDS = ['projectManager', 'team.user'];

// KPI ledger: Done cards are hard-deleted after 10 days, so each completion is recorded the moment it happens.
// Idempotent, and a failure here must never fail the card request.
const recordCardCompletion = async (card) => {
  try {
    await CardCompletion.record(card, card.doneAt || new Date());
  } catch (err) {
    console.error('[kpi] Could not record card completion:', err.message);
  }
};

const nextProjectCode = async (prefix, excludeId = null) => {
  const codeFilter = { code: new RegExp(`^${escapeRegex(prefix)}-\\d+$`, 'i') };
  if (excludeId) codeFilter._id = { $ne: excludeId };
  const existing = await Project.find(codeFilter).select('code');
  let maxSeq = 0;
  existing.forEach((p) => {
    const match = (p.code || '').match(/-(\d+)$/);
    if (match) maxSeq = Math.max(maxSeq, parseInt(match[1], 10));
  });
  return `${prefix}-${String(maxSeq + 1).padStart(3, '0')}`;
};

const assertUniqueProjectName = async (name, excludeId = null) => {
  const nameFilter = { name: new RegExp(`^${escapeRegex(name.trim())}$`, 'i') };
  if (excludeId) nameFilter._id = { $ne: excludeId };
  const existing = await Project.findOne(nameFilter);
  if (existing) {
    return new AppError(
      'A project with this name already exists. Please use a different project name.',
      400
    );
  }
  return null;
};

/**
 * Resolve name + code prefix from either the new { client, motive } shape
 * or the legacy { name } shape (MCP / direct API).
 */
const resolveProjectNaming = async ({ motive, name, clientId, fallbackClientId = null }) => {
  if (motive !== undefined) {
    const resolvedClientId = clientId || fallbackClientId;
    if (!resolvedClientId) {
      return { error: new AppError('Client is required to derive the project name.', 400) };
    }

    const client = await Client.findById(resolvedClientId);
    if (!client) {
      return { error: new AppError('Client not found', 400) };
    }

    const nameClientPart = deriveNameClientPart(client.companyName);
    const codeClientPrefix = deriveCodeClientPrefix(client.companyName);
    if (codeClientPrefix.length < 3) {
      return {
        error: new AppError(
          'The selected client company name does not contain enough letters to build a project code.',
          400
        )
      };
    }

    const motiveResult = validateMotive(motive);
    if (!motiveResult.valid) {
      return { error: new AppError(motiveResult.error, 400) };
    }

    return {
      name: `${nameClientPart}-${motiveResult.motive}`,
      prefix: `${codeClientPrefix}-${lettersOnly(motiveResult.motive).toUpperCase().slice(0, 3)}`
    };
  }

  if (name !== undefined && name !== null && String(name).length > 0) {
    const parsed = parseProjectName(name);
    if (!parsed.valid) {
      return { error: new AppError(parsed.error, 400) };
    }
    return {
      name: parsed.normalizedName,
      prefix: deriveCodePrefix(parsed.clientPart, parsed.motivePart)
    };
  }

  return { error: new AppError('Project name or motive is required.', 400) };
};

/** Next occurrence calendar date, anchored on completion day. Time is applied separately. */
const computeNextOccurrenceDate = (recurrence, fromDate = new Date()) => {
  const today = new Date(fromDate);
  today.setHours(0, 0, 0, 0);

  if (recurrence.type === 'daily') {
    const next = new Date(today);
    next.setDate(next.getDate() + 1);
    return next;
  }

  if (recurrence.type === 'weekly') {
    const days = recurrence.daysOfWeek || [];
    for (let offset = 1; offset <= 7; offset++) {
      const candidate = new Date(today);
      candidate.setDate(candidate.getDate() + offset);
      if (days.includes(candidate.getDay())) return candidate;
    }
    const fallback = new Date(today);
    fallback.setDate(fallback.getDate() + 7);
    return fallback;
  }

  if (recurrence.type === 'monthly') {
    const dayOfMonth = recurrence.dayOfMonth;
    const targetMonth = today.getMonth() + 1;
    const targetYear = today.getFullYear() + Math.floor(targetMonth / 12);
    const normalizedMonth = targetMonth % 12;
    const lastDayOfTarget = new Date(targetYear, normalizedMonth + 1, 0).getDate();
    const clampedDay = Math.min(dayOfMonth, lastDayOfTarget);
    return new Date(targetYear, normalizedMonth, clampedDay);
  }

  return null;
};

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

/** Eligible card assignees: project.team users + projectManager (if set). */
const getEligibleAssigneeIds = (project) => {
  const ids = new Set();
  (project.team || []).forEach((m) => {
    const id = m.user?._id || m.user;
    if (id) ids.add(id.toString());
  });
  if (project.projectManager) {
    const pmId = project.projectManager._id || project.projectManager;
    ids.add(pmId.toString());
  }
  return ids;
};

const assertAssigneesEligible = (assigneeIds, eligibleIds) => {
  const invalid = assigneeIds.some((id) => !eligibleIds.has(id.toString()));
  if (invalid) {
    return new AppError(
      "One or more assignees are not members of this project's team.",
      400
    );
  }
  return null;
};

// @desc    Clients that have at least one active project, with project counts
// @route   GET /api/projects/clients
// @access  Private
exports.getProjectClients = asyncHandler(async (req, res) => {
  // Same scope as getProjects, so users only see clients that have a project they can view.
  const filter = { isActive: true, client: { $ne: null }, ...buildScopeFilter(req.user, PROJECT_OWNERSHIP_FIELDS) };
  const projects = await Project.find(filter).select('client');

  const counts = new Map();
  projects.forEach((p) => {
    const id = p.client.toString();
    counts.set(id, (counts.get(id) || 0) + 1);
  });

  const clients = await Client.find({ _id: { $in: [...counts.keys()] } }).select('companyName');
  const data = clients
    .map((c) => ({ _id: c._id, companyName: c.companyName, projectCount: counts.get(c._id.toString()) }))
    .sort((a, b) => (a.companyName || '').localeCompare(b.companyName || ''));

  res.status(200).json({ success: true, data });
});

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

  // Team member filter
  if (req.query.teamMember) {
    filter['team.user'] = req.query.teamMember;
  }

  if (req.query.search) {
    const searchQuery = buildSearchQuery(req.query.search, ['name', 'code', 'description']);
    Object.assign(filter, searchQuery);
  }

  const total = await Project.countDocuments(filter);
  const explicitSort = !!req.query.sort;

  let projects;
  if (explicitSort) {
    const sort = buildSort(req.query.sort, req.query.order);
    projects = await Project.find(filter)
      .populate('client', 'companyName')
      .populate('projectManager', 'firstName lastName avatar')
      .sort(sort)
      .skip(skip)
      .limit(limit);
  } else {
    projects = await Project.find(filter)
      .populate('client', 'companyName')
      .populate('projectManager', 'firstName lastName avatar');
  }

  const projectIds = projects.map(p => p._id);
  const allCards = await Card.find({ project: { $in: projectIds } }).select('project status deadline');
  const cardsByProject = {};
  allCards.forEach(c => {
    const pid = c.project.toString();
    if (!cardsByProject[pid]) cardsByProject[pid] = [];
    cardsByProject[pid].push(c);
  });

  let projectsWithHealth = projects.map(p => {
    const deadlineHealth = calculateDeadlineHealth(cardsByProject[p._id.toString()] || []);
    return {
      ...p.toObject(),
      deadlineHealth,
      healthStatus: getHealthStatus(deadlineHealth)
    };
  });

  if (!explicitSort) {
    projectsWithHealth.sort((a, b) => a.deadlineHealth - b.deadlineHealth);
    projectsWithHealth = projectsWithHealth.slice(skip, skip + limit);
  }

  res.status(200).json({
    success: true,
    ...paginationResponse(projectsWithHealth, total, page, limit)
  });
});

// @desc    Get single project
// @route   GET /api/projects/:id
// @access  Private
exports.getProject = asyncHandler(async (req, res, next) => {
  const project = await Project.findById(req.params.id)
    .populate('client', 'companyName contacts')
    .populate(require('../utils/featureFlags').BILLING_ENABLED ? [{ path: 'quote', select: 'quoteNumber title totalAmount' }] : [])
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
  const { motive } = payload;
  delete payload.motive;

  const naming = await resolveProjectNaming({
    motive,
    name: payload.name,
    clientId: payload.client
  });
  if (naming.error) return next(naming.error);

  payload.name = naming.name;

  const duplicateError = await assertUniqueProjectName(payload.name);
  if (duplicateError) return next(duplicateError);

  payload.code = await nextProjectCode(naming.prefix);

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

  if (project.status === 'completed') {
    const keys = Object.keys(req.body);
    const isRestarting = keys.length === 1 && keys[0] === 'status' && req.body.status !== 'completed';
    if (!isRestarting) {
      return next(new AppError('This project has ended and is read-only. Restart it before making changes.', 400));
    }
  }

  const previousStatus = project.status;
  const payload = stripRemovedProjectFields(req.body);
  const { motive } = payload;
  delete payload.motive;

  if (motive !== undefined || payload.name !== undefined) {
    const naming = await resolveProjectNaming({
      motive,
      name: payload.name,
      clientId: payload.client,
      fallbackClientId: project.client
    });
    if (naming.error) return next(naming.error);

    payload.name = naming.name;

    const duplicateError = await assertUniqueProjectName(payload.name, req.params.id);
    if (duplicateError) return next(duplicateError);

    payload.code = await nextProjectCode(naming.prefix, req.params.id);
  }

  // Completion date (used by the KPI "projects completed" metric): set on completion, cleared on restart
  if (payload.status && payload.status !== previousStatus) {
    if (payload.status === 'completed') payload.actualEndDate = new Date();
    else if (previousStatus === 'completed') payload.actualEndDate = null;
  }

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

// @desc    Get all cards for a project
// @route   GET /api/projects/:id/cards
// @access  Private
exports.getCards = asyncHandler(async (req, res, next) => {
  const project = await Project.findById(req.params.id);

  if (!project) {
    return next(new AppError('Project not found', 404));
  }

  if (!canAccessRecord(req.user, project, PROJECT_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to access this project', 403));
  }

  const cards = await Card.find({ project: req.params.id })
    .populate('assignees', 'firstName lastName email avatar')
    .populate('createdBy', 'firstName lastName')
    .sort({ createdAt: 1 });

  const deadlineHealth = calculateDeadlineHealth(cards);
  res.status(200).json({
    success: true,
    count: cards.length,
    data: cards,
    deadlineHealth,
    healthStatus: getHealthStatus(deadlineHealth)
  });
});

// @desc    Create a card
// @route   POST /api/projects/:id/cards
// @access  Private
exports.createCard = asyncHandler(async (req, res, next) => {
  const project = await Project.findById(req.params.id);

  if (!project) {
    return next(new AppError('Project not found', 404));
  }

  if (!canAccessRecord(req.user, project, PROJECT_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to modify this project', 403));
  }

  if (project.status === 'completed') {
    return next(new AppError('This project has ended and is read-only. Restart it to add cards.', 400));
  }

  const existingCards = await Card.find({ project: req.params.id });
  if (calculateDeadlineHealth(existingCards) <= MIN_HEALTH) {
    return next(new AppError('Project health is critically low — resolve missed deadlines before creating new cards', 400));
  }

  if (req.body.status === 'in_progress' && !req.body.deadline) {
    return next(new AppError('A deadline is required for an In Progress card', 400));
  }

  const assignees = req.body.assignees || [];
  if (assignees.length > 0) {
    const eligibilityError = assertAssigneesEligible(assignees, getEligibleAssigneeIds(project));
    if (eligibilityError) return next(eligibilityError);
  }

  const recurrence = req.body.recurrence || { type: 'none' };
  const recurrenceSeriesId =
    recurrence.type && recurrence.type !== 'none'
      ? new mongoose.Types.ObjectId()
      : undefined;

  const card = await Card.create({
    title: req.body.title,
    description: req.body.description,
    fileLink: req.body.fileLink || '',
    status: req.body.status || 'todo',
    assignees,
    deadline: req.body.deadline || null,
    doneAt: req.body.status === 'done' ? new Date() : null,
    project: req.params.id,
    createdBy: req.user._id,
    recurrence,
    recurrenceSeriesId
  });

  if (card.status === 'done') await recordCardCompletion(card);

  card.assignees.forEach(userId => {
    notifyCardAssignment({ cardId: card._id, userId, assignedBy: req.user._id })
      .catch(err => console.error('[notifications] Card assignment email failed:', err));
  });

  const populated = await Card.findById(card._id)
    .populate('assignees', 'firstName lastName email avatar')
    .populate('createdBy', 'firstName lastName');

  res.status(201).json({
    success: true,
    data: populated
  });
});

// @desc    Update a card
// @route   PUT /api/projects/:id/cards/:cardId
// @access  Private
exports.updateCard = asyncHandler(async (req, res, next) => {
  const project = await Project.findById(req.params.id);

  if (!project) {
    return next(new AppError('Project not found', 404));
  }

  if (!canAccessRecord(req.user, project, PROJECT_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to modify this project', 403));
  }

  const card = await Card.findOne({ _id: req.params.cardId, project: req.params.id });
  if (!card) {
    return next(new AppError('Card not found', 404));
  }

  if (project.status === 'completed') {
    return next(new AppError('This project has ended and is read-only. Restart it to edit cards.', 400));
  }

  // Done cards are immutable — no field, status, or deadline changes once completed.
  if (card.status === 'done') {
    return next(new AppError('This card is marked Done and can no longer be edited', 400));
  }

  // Moving into In Progress requires a deadline — either already set or provided now.
  if (req.body.status === 'in_progress' && card.status !== 'in_progress') {
    const resolvedDeadline = req.body.deadline || card.deadline;
    if (!resolvedDeadline) {
      return next(new AppError('A deadline is required when moving a card to In Progress', 400));
    }
  }

  if (req.body.assignees !== undefined && req.body.assignees.length === 0 && card.assignees.length > 0) {
    return next(new AppError('A card must have at least one assigned team member.', 400));
  }

  const previousAssignees = card.assignees.map(id => id.toString());
  const transitioningToDone = req.body.status === 'done' && card.status !== 'done';

  if (req.body.assignees !== undefined) {
    const newlyAdded = req.body.assignees
      .map((id) => id.toString())
      .filter((id) => !previousAssignees.includes(id));
    if (newlyAdded.length > 0) {
      const eligibilityError = assertAssigneesEligible(newlyAdded, getEligibleAssigneeIds(project));
      if (eligibilityError) return next(eligibilityError);
    }
  }

  if (req.body.title !== undefined) card.title = req.body.title;
  if (req.body.description !== undefined) card.description = req.body.description;
  if (req.body.fileLink !== undefined) card.fileLink = req.body.fileLink;
  if (req.body.status !== undefined) {
    if (transitioningToDone) {
      card.doneAt = new Date();
    }
    card.status = req.body.status;
  }
  if (req.body.deadline !== undefined) card.deadline = req.body.deadline;
  if (req.body.assignees !== undefined) card.assignees = req.body.assignees;
  if (req.body.recurrence !== undefined) {
    card.recurrence = req.body.recurrence;
    if (req.body.recurrence.type && req.body.recurrence.type !== 'none' && !card.recurrenceSeriesId) {
      card.recurrenceSeriesId = new mongoose.Types.ObjectId();
    }
  }

  await card.save();

  if (transitioningToDone) await recordCardCompletion(card);

  // On first transition into Done, spawn the next occurrence for recurring cards
  if (transitioningToDone && card.recurrence?.type && card.recurrence.type !== 'none') {
    const nextDeadline = computeNextOccurrenceDate(card.recurrence, card.doneAt || new Date());
    if (nextDeadline) {
      if (card.deadline) {
        const src = new Date(card.deadline);
        nextDeadline.setHours(src.getHours(), src.getMinutes(), src.getSeconds(), src.getMilliseconds());
      }
      const nextCard = await Card.create({
        title: card.title,
        description: card.description,
        fileLink: card.fileLink || '',
        project: card.project,
        assignees: card.assignees,
        recurrence: card.recurrence,
        recurrenceSeriesId: card.recurrenceSeriesId,
        status: 'todo',
        deadline: nextDeadline,
        doneAt: null,
        createdBy: card.createdBy
      });

      nextCard.assignees.forEach(userId => {
        notifyCardAssignment({ cardId: nextCard._id, userId, assignedBy: req.user._id })
          .catch(err => console.error('[notifications] Card assignment email failed:', err));
      });
    }
  }

  // Notify only newly-added assignees, not everyone on every save
  const newAssignees = card.assignees
    .map(id => id.toString())
    .filter(id => !previousAssignees.includes(id));

  newAssignees.forEach(userId => {
    notifyCardAssignment({ cardId: card._id, userId, assignedBy: req.user._id })
      .catch(err => console.error('[notifications] Card assignment email failed:', err));
  });

  const populated = await Card.findById(card._id)
    .populate('assignees', 'firstName lastName email avatar')
    .populate('createdBy', 'firstName lastName');

  res.status(200).json({
    success: true,
    data: populated
  });
});

// @desc    Delete a card
// @route   DELETE /api/projects/:id/cards/:cardId
// @access  Private
exports.deleteCard = asyncHandler(async (req, res, next) => {
  const project = await Project.findById(req.params.id);

  if (!project) {
    return next(new AppError('Project not found', 404));
  }

  if (!canAccessRecord(req.user, project, PROJECT_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to modify this project', 403));
  }

  const card = await Card.findOneAndDelete({ _id: req.params.cardId, project: req.params.id });
  if (!card) {
    return next(new AppError('Card not found', 404));
  }

  res.status(200).json({
    success: true,
    data: {}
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
