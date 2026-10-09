// Pagination helper
const paginate = (query, page = 1, limit = 10) => {
  const skip = (page - 1) * limit;
  return query.skip(skip).limit(limit);
};

// Create pagination response
const paginationResponse = (data, total, page, limit) => {
  const totalPages = Math.ceil(total / limit);
  return {
    data,
    pagination: {
      total,
      page: parseInt(page),
      limit: parseInt(limit),
      totalPages,
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1
    }
  };
};

// Build sort object from query params
const buildSort = (sortField, sortOrder = 'desc') => {
  const order = sortOrder === 'asc' ? 1 : -1;
  return { [sortField || 'createdAt']: order };
};

// Build filter object from query params
const buildFilter = (query, allowedFields) => {
  const filter = {};

  allowedFields.forEach(field => {
    if (query[field] !== undefined && query[field] !== '') {
      if (field.endsWith('_gte')) {
        const actualField = field.replace('_gte', '');
        filter[actualField] = { ...filter[actualField], $gte: query[field] };
      } else if (field.endsWith('_lte')) {
        const actualField = field.replace('_lte', '');
        filter[actualField] = { ...filter[actualField], $lte: query[field] };
      } else if (field.endsWith('_in')) {
        const actualField = field.replace('_in', '');
        filter[actualField] = { $in: query[field].split(',') };
      } else {
        filter[field] = query[field];
      }
    }
  });

  return filter;
};

// Build search query
const buildSearchQuery = (searchTerm, searchFields) => {
  if (!searchTerm) return {};

  const searchConditions = searchFields.map(field => ({
    [field]: { $regex: searchTerm, $options: 'i' }
  }));

  return { $or: searchConditions };
};

// Escape user input before using it inside a RegExp (search boxes must not be regex injection points)
const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Format currency
const formatCurrency = (amount, currency = 'USD') => {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency
  }).format(amount);
};

// Generate random code
const generateCode = (prefix, length = 6) => {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let code = prefix;
  for (let i = 0; i < length; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
};

// Calculate date difference in days
const dateDiffInDays = (date1, date2) => {
  const d1 = new Date(date1);
  const d2 = new Date(date2);
  const diffTime = Math.abs(d2 - d1);
  return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
};

// Format date for display
const formatDate = (date, format = 'short') => {
  const d = new Date(date);
  const options = format === 'short'
    ? { year: 'numeric', month: 'short', day: 'numeric' }
    : { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' };
  return d.toLocaleDateString('en-US', options);
};

// Sanitize object - remove undefined and null values
const sanitizeObject = (obj) => {
  const sanitized = {};
  Object.keys(obj).forEach(key => {
    if (obj[key] !== undefined && obj[key] !== null && obj[key] !== '') {
      sanitized[key] = obj[key];
    }
  });
  return sanitized;
};

// Deep merge objects
const deepMerge = (target, source) => {
  const result = { ...target };
  for (const key in source) {
    if (source[key] instanceof Object && key in target) {
      result[key] = deepMerge(target[key], source[key]);
    } else {
      result[key] = source[key];
    }
  }
  return result;
};

// Calculate business days between dates
const getBusinessDays = (startDate, endDate) => {
  let count = 0;
  const curDate = new Date(startDate);
  const end = new Date(endDate);

  while (curDate <= end) {
    const dayOfWeek = curDate.getDay();
    if (dayOfWeek !== 0 && dayOfWeek !== 6) {
      count++;
    }
    curDate.setDate(curDate.getDate() + 1);
  }

  return count;
};

// Export data to CSV format
const toCSV = (data, headers) => {
  const headerRow = headers.map(h => h.label).join(',');
  const dataRows = data.map(row =>
    headers.map(h => {
      let value = h.key.split('.').reduce((o, k) => o?.[k], row);
      if (value === null || value === undefined) value = '';
      if (typeof value === 'string' && (value.includes(',') || value.includes('"'))) {
        value = `"${value.replace(/"/g, '""')}"`;
      }
      return value;
    }).join(',')
  ).join('\n');

  return `${headerRow}\n${dataRows}`;
};

// Group by helper
const groupBy = (array, key) => {
  return array.reduce((result, item) => {
    const groupKey = typeof key === 'function' ? key(item) : item[key];
    (result[groupKey] = result[groupKey] || []).push(item);
    return result;
  }, {});
};

// Sum by helper
const sumBy = (array, key) => {
  return array.reduce((sum, item) => {
    const value = typeof key === 'function' ? key(item) : item[key];
    return sum + (parseFloat(value) || 0);
  }, 0);
};

module.exports = {
  paginate,
  paginationResponse,
  buildSort,
  buildFilter,
  buildSearchQuery,
  escapeRegex,
  formatCurrency,
  generateCode,
  dateDiffInDays,
  formatDate,
  sanitizeObject,
  deepMerge,
  getBusinessDays,
  toCSV,
  groupBy,
  sumBy
};
