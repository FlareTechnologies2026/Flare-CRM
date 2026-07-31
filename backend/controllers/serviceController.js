const Service = require('../models/Service');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const { paginationResponse, buildSort } = require('../utils/helpers');

// @desc    Get all services
// @route   GET /api/services
// @access  Private
exports.getServices = asyncHandler(async (req, res, next) => {
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 50;
  const skip = (page - 1) * limit;

  const filter = {};
  if (req.query.isActive !== undefined) {
    filter.isActive = req.query.isActive === 'true';
  }
  if (req.query.category) {
    filter.category = req.query.category;
  }

  const sort = buildSort(req.query.sort || 'name', req.query.order || 'asc');

  const [services, total] = await Promise.all([
    Service.find(filter).sort(sort).skip(skip).limit(limit),
    Service.countDocuments(filter)
  ]);

  res.status(200).json({
    success: true,
    ...paginationResponse(services, total, page, limit)
  });
});

// @desc    Get single service
// @route   GET /api/services/:id
// @access  Private
exports.getService = asyncHandler(async (req, res, next) => {
  const service = await Service.findById(req.params.id);

  if (!service) {
    return next(new AppError('Service not found', 404));
  }

  res.status(200).json({
    success: true,
    data: service
  });
});

// @desc    Create service
// @route   POST /api/services
// @access  Private/Admin
exports.createService = asyncHandler(async (req, res, next) => {
  const service = await Service.create(req.body);

  res.status(201).json({
    success: true,
    data: service
  });
});

// @desc    Update service
// @route   PUT /api/services/:id
// @access  Private/Admin
exports.updateService = asyncHandler(async (req, res, next) => {
  let service = await Service.findById(req.params.id);

  if (!service) {
    return next(new AppError('Service not found', 404));
  }

  service = await Service.findByIdAndUpdate(req.params.id, req.body, {
    new: true,
    runValidators: true
  });

  res.status(200).json({
    success: true,
    data: service
  });
});

// @desc    Delete service (soft delete)
// @route   DELETE /api/services/:id
// @access  Private/Admin
exports.deleteService = asyncHandler(async (req, res, next) => {
  const service = await Service.findById(req.params.id);

  if (!service) {
    return next(new AppError('Service not found', 404));
  }

  if (req.user.role === 'superadmin') {
    await Service.findByIdAndDelete(req.params.id);
  } else {
    service.isActive = false;
    await service.save();
  }

  res.status(200).json({
    success: true,
    message: 'Service deleted successfully'
  });
});

// @desc    Get active services list
// @route   GET /api/services/active
// @access  Private
exports.getActiveServices = asyncHandler(async (req, res, next) => {
  const services = await Service.find({ isActive: true })
    .select('name code description color icon basePrice priceUnit')
    .sort({ name: 1 });

  res.status(200).json({
    success: true,
    data: services
  });
});
