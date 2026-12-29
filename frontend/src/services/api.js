import axios from 'axios';
import toast from 'react-hot-toast';

const defaultBaseURL =
  process.env.NODE_ENV === 'production'
    ? '/api'
    : 'http://localhost:5002/api';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || defaultBaseURL,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json'
  }
});

// Request interceptor
api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    if (typeof FormData !== 'undefined' && config.data instanceof FormData) {
      delete config.headers['Content-Type'];
    }
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// Response interceptor
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      // 401 from the login endpoint = wrong credentials. Don't hijack it —
      // let Login.js show the real "Invalid credentials" message.
      const isLoginAttempt = (error.config?.url || '').endsWith('/auth/login');
      if (!isLoginAttempt) {
        localStorage.removeItem('token');
        const loginPath = '/admin/login';
        window.location.href = loginPath;
        toast.error('Session expired. Please login again.');
      }
    } else if (error.response?.status === 403) {
      toast.error('You do not have permission to perform this action');
    } else if (error.response?.status === 404) {
      toast.error('Resource not found');
    } else if (error.response?.status >= 500) {
      toast.error('Server error. Please try again later.');
    }

    return Promise.reject(error);
  }
);

// API endpoints
export const authAPI = {
  login: (data) => api.post('/auth/login', data),
  logout: () => api.post('/auth/logout'),
  getMe: () => api.get('/auth/me'),
  updateDetails: (data) => api.put('/auth/updatedetails', data),
  updatePassword: (data) => api.put('/auth/updatepassword', data),
  updatePreferences: (data) => api.put('/auth/preferences', data)
};

export const leadAPI = {
  getAll: (params) => api.get('/leads', { params }),
  getOne: (id) => api.get(`/leads/${id}`),
  create: (data) => api.post('/leads', data),
  update: (id, data) => api.put(`/leads/${id}`, data),
  updateStage: (id, data) => api.put(`/leads/${id}/stage`, data),
  addActivity: (id, data) => api.post(`/leads/${id}/activities`, data),
  convert: (id) => api.post(`/leads/${id}/convert`),
  delete: (id) => api.delete(`/leads/${id}`),
  getStats: () => api.get('/leads/stats'),
  getFlagCounts: (params) => api.get('/leads/flag-counts', { params }),
  importRows: (data) => api.post('/leads/import', data),
  setFollowUp: (id, nextFollowUpDate) => api.put(`/leads/${id}/follow-up`, { nextFollowUpDate }),
  updateActivity: (id, activityId, data) => api.put(`/leads/${id}/activities/${activityId}`, data),
  deleteActivity: (id, activityId) => api.delete(`/leads/${id}/activities/${activityId}`),
  dismissDuplicate: (id, otherLeadId) => api.post(`/leads/${id}/duplicates/dismiss`, { otherLeadId }),
  uploadProposalFile: (id, formData, onUploadProgress) => api.post(`/leads/${id}/proposal/file`, formData, { onUploadProgress }),
  getEmailActivity: (id, params) => api.get(`/leads/${id}/email-activity`, { params }),
  addDocumentation: (id, data) => api.post(`/leads/${id}/documentation`, data),
  updateDocumentation: (id, docId, data) => api.put(`/leads/${id}/documentation/${docId}`, data),
  deleteDocumentation: (id, docId) => api.delete(`/leads/${id}/documentation/${docId}`),
  uploadDocumentationFile: (id, formData, onUploadProgress) => api.post(`/leads/${id}/documentation/file`, formData, { onUploadProgress }),
  downloadDocumentationFile: (id, docId, { inline = false } = {}) =>
    api.get(`/leads/${id}/documentation/${docId}/file`, { params: inline ? { disposition: 'inline' } : undefined, responseType: 'blob' })
};

export const documentsAPI = {
  getUsage: () => api.get('/documents/usage')
};

export const investorAPI = {
  getAll: (params) => api.get('/investors', { params }),
  getOne: (id) => api.get(`/investors/${id}`),
  create: (data) => api.post('/investors', data),
  update: (id, data) => api.put(`/investors/${id}`, data),
  addActivity: (id, data) => api.post(`/investors/${id}/activities`, data),
  getEmailActivity: (id, params) => api.get(`/investors/${id}/email-activity`, { params }),
  delete: (id) => api.delete(`/investors/${id}`)
};

export const clientAPI = {
  getAll: (params) => api.get('/clients', { params }),
  getOne: (id) => api.get(`/clients/${id}`),
  create: (data) => api.post('/clients', data),
  update: (id, data) => api.put(`/clients/${id}`, data),
  addContact: (id, data) => api.post(`/clients/${id}/contacts`, data),
  updateContact: (id, contactId, data) => api.put(`/clients/${id}/contacts/${contactId}`, data),
  deleteContact: (id, contactId) => api.delete(`/clients/${id}/contacts/${contactId}`),
  addCommunication: (id, data) => api.post(`/clients/${id}/communications`, data),
  addDocumentation: (id, data) => api.post(`/clients/${id}/documentation`, data),
  updateDocumentation: (id, docId, data) => api.put(`/clients/${id}/documentation/${docId}`, data),
  deleteDocumentation: (id, docId) => api.delete(`/clients/${id}/documentation/${docId}`),
  downloadDocumentationFile: (id, docId, { inline = false } = {}) =>
    api.get(`/clients/${id}/documentation/${docId}/file`, { params: inline ? { disposition: 'inline' } : undefined, responseType: 'blob' }),
  addContract: (id, data) => api.post(`/clients/${id}/contracts`, data),
  delete: (id) => api.delete(`/clients/${id}`),
  getStats: () => api.get('/clients/stats'),
  getBudgetSummary: (id) => api.get(`/clients/${id}/budget-summary`)
};

export const credentialFolderAPI = {
  getAll: (clientId) => api.get(`/clients/${clientId}/credential-folders`),
  getOne: (clientId, folderId) => api.get(`/clients/${clientId}/credential-folders/${folderId}`),
  create: (clientId, data) => api.post(`/clients/${clientId}/credential-folders`, data),
  update: (clientId, folderId, data) => api.put(`/clients/${clientId}/credential-folders/${folderId}`, data),
  delete: (clientId, folderId) => api.delete(`/clients/${clientId}/credential-folders/${folderId}`),
  addCredential: (clientId, folderId, data) => api.post(`/clients/${clientId}/credential-folders/${folderId}/credentials`, data),
  updateCredential: (clientId, folderId, credentialId, data) => api.put(`/clients/${clientId}/credential-folders/${folderId}/credentials/${credentialId}`, data),
  deleteCredential: (clientId, folderId, credentialId) => api.delete(`/clients/${clientId}/credential-folders/${folderId}/credentials/${credentialId}`)
};

export const boardAPI = {
  getAll: (params) => api.get('/boards', { params }),
  getOne: (id) => api.get(`/boards/${id}`),
  create: (data) => api.post('/boards', data),
  update: (id, data) => api.put(`/boards/${id}`, data),
  archive: (id) => api.post(`/boards/${id}/archive`),
  restore: (id) => api.post(`/boards/${id}/restore`),
  delete: (id) => api.delete(`/boards/${id}`),
  getArchived: (id, params) => api.get(`/boards/${id}/archived`, { params }),
  getActivity: (id, params) => api.get(`/boards/${id}/activity`, { params }),
  addMember: (id, data) => api.post(`/boards/${id}/members`, data),
  updateMember: (id, userId, data) => api.put(`/boards/${id}/members/${userId}`, data),
  removeMember: (id, userId) => api.delete(`/boards/${id}/members/${userId}`),
  createLabel: (id, data) => api.post(`/boards/${id}/labels`, data),
  updateLabel: (id, labelId, data) => api.put(`/boards/${id}/labels/${labelId}`, data),
  deleteLabel: (id, labelId) => api.delete(`/boards/${id}/labels/${labelId}`),
  star: (id) => api.post(`/boards/${id}/star`),
  unstar: (id) => api.delete(`/boards/${id}/star`),
  createList: (id, data) => api.post(`/boards/${id}/lists`, data)
};

export const listAPI = {
  update: (id, data) => api.put(`/lists/${id}`, data),
  move: (id, data) => api.post(`/lists/${id}/move`, data),
  archive: (id) => api.post(`/lists/${id}/archive`),
  restore: (id) => api.post(`/lists/${id}/restore`),
  delete: (id) => api.delete(`/lists/${id}`),
  createCard: (id, data) => api.post(`/lists/${id}/cards`, data)
};

export const cardAPI = {
  getOne: (id) => api.get(`/cards/${id}`),
  update: (id, data) => api.put(`/cards/${id}`, data),
  move: (id, data) => api.post(`/cards/${id}/move`, data),
  complete: (id) => api.post(`/cards/${id}/complete`),
  reopen: (id) => api.post(`/cards/${id}/reopen`),
  archive: (id) => api.post(`/cards/${id}/archive`),
  restore: (id) => api.post(`/cards/${id}/restore`),
  delete: (id) => api.delete(`/cards/${id}`),
  addChecklist: (id, data) => api.post(`/cards/${id}/checklists`, data),
  updateChecklist: (id, checklistId, data) => api.put(`/cards/${id}/checklists/${checklistId}`, data),
  deleteChecklist: (id, checklistId) => api.delete(`/cards/${id}/checklists/${checklistId}`),
  addItem: (id, checklistId, data) => api.post(`/cards/${id}/checklists/${checklistId}/items`, data),
  updateItem: (id, checklistId, itemId, data) => api.put(`/cards/${id}/checklists/${checklistId}/items/${itemId}`, data),
  deleteItem: (id, checklistId, itemId) => api.delete(`/cards/${id}/checklists/${checklistId}/items/${itemId}`),
  addLink: (id, data) => api.post(`/cards/${id}/links`, data),
  updateLink: (id, linkId, data) => api.put(`/cards/${id}/links/${linkId}`, data),
  deleteLink: (id, linkId) => api.delete(`/cards/${id}/links/${linkId}`),
  getFeed: (id, params) => api.get(`/cards/${id}/comments`, { params }),
  addComment: (id, data) => api.post(`/cards/${id}/comments`, data),
  updateComment: (id, commentId, data) => api.put(`/cards/${id}/comments/${commentId}`, data),
  deleteComment: (id, commentId) => api.delete(`/cards/${id}/comments/${commentId}`)
};

export const quoteAPI = {
  getAll: (params) => api.get('/quotes', { params }),
  getOne: (id) => api.get(`/quotes/${id}`),
  create: (data) => api.post('/quotes', data),
  update: (id, data) => api.put(`/quotes/${id}`, data),
  createVersion: (id, data) => api.post(`/quotes/${id}/version`, data),
  send: (id, data) => api.post(`/quotes/${id}/send`, data),
  updateStatus: (id, data) => api.put(`/quotes/${id}/status`, data),
  convertToBoard: (id, data) => api.post(`/quotes/${id}/convert-to-board`, data),
  getPDF: (id) => api.get(`/quotes/${id}/pdf`, { responseType: 'blob' }),
  delete: (id) => api.delete(`/quotes/${id}`),
  getStats: () => api.get('/quotes/stats')
};

export const invoiceAPI = {
  getAll: (params) => api.get('/invoices', { params }),
  getOne: (id) => api.get(`/invoices/${id}`),
  create: (data) => api.post('/invoices', data),
  update: (id, data) => api.put(`/invoices/${id}`, data),
  send: (id) => api.post(`/invoices/${id}/send`),
  addPayment: (id, data) => api.post(`/invoices/${id}/payments`, data),
  markPaid: (id, data) => api.post(`/invoices/${id}/mark-paid`, data),
  sendReminder: (id) => api.post(`/invoices/${id}/reminder`),
  getPDF: (id) => api.get(`/invoices/${id}/pdf`, { responseType: 'blob' }),
  cancel: (id, data) => api.post(`/invoices/${id}/cancel`, data),
  delete: (id) => api.delete(`/invoices/${id}`),
  getStats: () => api.get('/invoices/stats'),
  getOverdue: () => api.get('/invoices/overdue')
};

export const expenseAPI = {
  getAll: (params) => api.get('/expenses', { params }),
  getCurrentCycleSummary: () => api.get('/expenses/current-cycle-summary'),
  create: (formData) => api.post('/expenses', formData),
  update: (id, formData) => api.put(`/expenses/${id}`, formData),
  delete: (id, data) => api.delete(`/expenses/${id}`, { data }),
  getReceipt: (id) => api.get(`/expenses/${id}/receipt`, { responseType: 'blob' }),
  exportCsv: (params) => api.get('/expenses/export', { params, responseType: 'blob' }),
  getBudgets: (params) => api.get('/expenses/budgets', { params }),
  setBudget: (category, data) => api.put(`/expenses/budgets/${encodeURIComponent(category)}`, data),
  reopen: (id, data) => api.post(`/expenses/${id}/reopen`, data),
  // Superadmin: settlement and the Finance report
  previewSettlement: (params) => api.get('/expenses/settlements/preview', { params }),
  executeSettlement: (data) => api.post('/expenses/settlements', data),
  getSettlements: (params) => api.get('/expenses/settlements', { params }),
  getSettlement: (id) => api.get(`/expenses/settlements/${id}`),
  retrySettlementEmails: (id) => api.post(`/expenses/settlements/${id}/retry-notifications`, {}),
  recoverSettlement: (id) => api.post(`/expenses/settlements/${id}/recover`, {}),
  reopenSettlement: (id, data) => api.post(`/expenses/settlements/${id}/reopen`, data),
  // Superadmin: hide settled expenses from the list (a flag only) and bring them back
  previewHide: (params) => api.get('/expenses/hidden/preview', { params }),
  hideExpenses: (data) => api.post('/expenses/hidden', data),
  hideExpense: (id, data) => api.post(`/expenses/${id}/hide`, data),
  restoreExpense: (id) => api.post(`/expenses/${id}/restore`, {}),
  getFinanceReports: () => api.get('/expenses/finance-reports'),
  sendFinanceReport: () => api.post('/expenses/finance-reports/send', {})
};

export const leaveAPI = {
  getAll: (params) => api.get('/leaves', { params }),
  getBalance: (params) => api.get('/leaves/balance', { params }),
  apply: (data) => api.post('/leaves', data),
  updateStatus: (id, data) => api.patch(`/leaves/${id}/status`, data),
  get: (id) => api.get(`/leaves/${id}`),
  getSummary: () => api.get('/leaves/summary'),
  preview: (data) => api.post('/leaves/preview', data),
  cancel: (id, data) => api.post(`/leaves/${id}/cancel`, data),
  adminCancel: (id, data) => api.post(`/leaves/${id}/admin-cancel`, data),
  remove: (id, data) => api.delete(`/leaves/${id}`, { data }),
  getPolicy: () => api.get('/leaves/policy'),
  updatePolicy: (data) => api.put('/leaves/policy', data),
  getNotificationProblems: () => api.get('/leaves/notifications'),
  retryNotifications: () => api.post('/leaves/notifications/retry', {}),
  getHolidays: (params) => api.get('/leaves/holidays', { params }),
  getBankStatement: (params) => api.get('/leaves/bank/statement', { params }),
  downloadDocument: (id, docId) => api.get(`/leaves/${id}/documents/${docId}`, { responseType: 'blob' })
};

export const attendanceAPI = {
  getToday: () => api.get('/attendance/today'),
  getMonth: (params) => api.get('/attendance/me', { params }),
  getTeam: (params) => api.get('/attendance/team', { params }),
  getLive: () => api.get('/attendance/live'),
  setStatus: (data) => api.put('/attendance/status', data),
  clearStatus: () => api.delete('/attendance/status'),
  getReport: (params) => api.get('/attendance/report', { params }),
  exportReport: (params) => api.get('/attendance/report.csv', { params, responseType: 'blob' }),
  getFlags: (params) => api.get('/attendance/flags', { params }),
  checkIn: (data) => api.post('/attendance/check-in', data),
  checkOut: (data) => api.post('/attendance/check-out', data),
  addNote: (data) => api.post('/attendance/note', data),
  getRequests: (params) => api.get('/attendance/requests', { params }),
  createRequest: (data) => api.post('/attendance/requests', data),
  decideRequest: (id, data) => api.patch(`/attendance/requests/${id}/status`, data),
  cancelRequest: (id) => api.post(`/attendance/requests/${id}/cancel`, {}),
  getWfhDays: () => api.get('/attendance/wfh-days'),
  declareWfh: (data) => api.post('/attendance/wfh-days', data),
  removeWfh: (id, data) => api.delete(`/attendance/wfh-days/${id}`, { data }),
  getPolicy: () => api.get('/attendance/policy'),
  updatePolicy: (data) => api.put('/attendance/policy', data),
  testLocation: (data) => api.post('/attendance/policy/test', data)
};

export const broadcastAPI = {
  getAll: () => api.get('/broadcasts'),
  getOne: (id) => api.get(`/broadcasts/${id}`),
  create: (data) => api.post('/broadcasts', data),
  update: (id, data) => api.put(`/broadcasts/${id}`, data),
  delete: (id) => api.delete(`/broadcasts/${id}`),
  // Sending may take up to ~40s server-side while the first batches go out
  send: (id) => api.post(`/broadcasts/${id}/send`, {}, { timeout: 120000 }),
  retry: (id) => api.post(`/broadcasts/${id}/retry`, {}, { timeout: 120000 }),
  // Recipient picker (Leads + Investors) and live de-duplicated summary
  searchRecipients: (params) => api.get('/broadcasts/recipients', { params }),
  matchingRecipients: (params) => api.get('/broadcasts/recipients/matching', { params }),
  previewRecipients: (data) => api.post('/broadcasts/recipients/preview', data),
  downloadAttachment: (id, attId) => api.get(`/broadcasts/${id}/attachments/${attId}`, { responseType: 'blob' })
};

export const calendarAPI = {
  month: (params) => api.get('/calendar/month', { params }),
  day: (params) => api.get('/calendar/day', { params }),
  people: (params) => api.get('/calendar/people', { params }),
  searchContacts: (params) => api.get('/calendar/contacts/search', { params }),
  createRoom: (data) => api.post('/calendar/room', data),
  createEvent: (data) => api.post('/calendar/events', data, { timeout: 60000 }),
  updateEvent: (id, data) => api.patch(`/calendar/events/${id}`, data, { timeout: 60000 }),
  cancel: (id) => api.patch(`/calendar/events/${id}/cancel`, {}, { timeout: 60000 })
};

export const kpiAPI = {
  getMeta: () => api.get('/kpis/meta'),
  getMy: (params) => api.get('/kpis/my', { params }),
  getResults: (params) => api.get('/kpis/results', { params }),
  getAssignment: (id, params) => api.get(`/kpis/assignments/${id}`, { params }),
  addEntry: (id, data) => api.post(`/kpis/assignments/${id}/entries`, data),
  getLeaderboard: (params) => api.get('/kpis/leaderboard', { params }),
  getReviewFlags: (params) => api.get('/kpis/review-flags', { params }),
  decideReviewFlag: (id, data) => api.put(`/kpis/review-flags/${id}`, data),
  getMyReports: () => api.get('/kpis/my-reports'),
  setRetrospective: (resultId, data) => api.put(`/kpis/results/${resultId}/retrospective`, data),
  getEvents: (params) => api.get('/kpis/events', { params }),
  createEvent: (data) => api.post('/kpis/events', data),
  deleteEvent: (id) => api.delete(`/kpis/events/${id}`),
  getMyReportPdf: (id) => api.get(`/kpis/my-reports/${id}/pdf`, { responseType: 'blob' }),
  getDefinitions: (params) => api.get('/kpis/definitions', { params }),
  createDefinition: (data) => api.post('/kpis/definitions', data),
  updateDefinition: (id, data) => api.put(`/kpis/definitions/${id}`, data),
  deleteDefinition: (id) => api.delete(`/kpis/definitions/${id}`),
  archiveDefinition: (id) => api.post(`/kpis/definitions/${id}/archive`),
  unarchiveDefinition: (id) => api.post(`/kpis/definitions/${id}/unarchive`),
  getDefinitionAssignments: (id) => api.get(`/kpis/definitions/${id}/assignments`),
  addAssignment: (id, data) => api.post(`/kpis/definitions/${id}/assignments`, data),
  updateAssignment: (id, data) => api.put(`/kpis/assignments/${id}`, data),
  endAssignment: (id) => api.delete(`/kpis/assignments/${id}`)
};

export const serviceAPI = {
  getAll: (params) => api.get('/services', { params }),
  getActive: () => api.get('/services/active'),
  getOne: (id) => api.get(`/services/${id}`),
  create: (data) => api.post('/services', data),
  update: (id, data) => api.put(`/services/${id}`, data),
  delete: (id) => api.delete(`/services/${id}`)
};

export const userAPI = {
  getAll: (params) => api.get('/users', { params }),
  getOne: (id) => api.get(`/users/${id}`),
  create: (data) => api.post('/users', data),
  update: (id, data) => api.put(`/users/${id}`, data),
  delete: (id) => api.delete(`/users/${id}`),
  getAvailability: (id) => api.get(`/users/${id}/availability`),
  updateAvailability: (id, data) => api.put(`/users/${id}/availability`, data),
  getByRole: (role) => api.get(`/users/by-role/${role}`),
  getAssignable: (params) => api.get('/users/assignable', { params }),
  getStats: () => api.get('/users/stats')
};

export const dashboardAPI = {
  getOverview: () => api.get('/dashboard'),
  getRevenue: (params) => api.get('/dashboard/revenue', { params }),
  getPipeline: () => api.get('/dashboard/pipeline'),
  getActivities: (params) => api.get('/dashboard/activities', { params }),
  getMyWork: () => api.get('/dashboard/my-work')
};

// Client KPIs
export const clientKpiAPI = {
  meta: () => api.get('/client-kpis/meta'),
  list: (params) => api.get('/client-kpis', { params }),
  overview: () => api.get('/client-kpis/overview'),
  detail: (id) => api.get(`/client-kpis/${id}`),
  create: (data) => api.post('/client-kpis', data),
  update: (id, data) => api.put(`/client-kpis/${id}`, data),
  archive: (id) => api.post(`/client-kpis/${id}/archive`),
  unarchive: (id) => api.post(`/client-kpis/${id}/unarchive`),
  addEntry: (id, data) => api.post(`/client-kpis/${id}/entries`, data)
};

// Company and team goals
export const goalAPI = {
  list: (params) => api.get('/goals', { params }),
  options: () => api.get('/goals/options'),
  get: (id) => api.get(`/goals/${id}`),
  create: (data) => api.post('/goals', data),
  update: (id, data) => api.put(`/goals/${id}`, data),
  remove: (id) => api.delete(`/goals/${id}`),
  checkIn: (id, data) => api.post(`/goals/${id}/check-ins`, data),
  close: (id, data) => api.post(`/goals/${id}/close`, data)
};

// Monthly client / employee reports (generated by the monthly job)
export const monthlyReportAPI = {
  list: (params) => api.get('/monthly-reports', { params }),
  getPdf: (id, inline = false) => api.get(`/monthly-reports/${id}/pdf`, { params: inline ? { disposition: 'inline' } : undefined, responseType: 'blob' }),
  send: (id) => api.post(`/monthly-reports/${id}/send`, {})
};

export const reportAPI = {
  getSalesPipeline: (params) => api.get('/reports/sales-pipeline', { params }),
  getRevenueByService: (params) => api.get('/reports/revenue-by-service', { params }),
  getClientAcquisition: (params) => api.get('/reports/client-acquisition', { params }),
  export: (type) => api.get(`/reports/export/${type}`, { responseType: 'blob' }),
  getKpiReview: (params) => api.get('/reports/kpi/review', { params }),
  getKpiReviewCsv: (params) => api.get('/reports/kpi/review.csv', { params, responseType: 'blob' }),
  getKpiTrends: (params) => api.get('/reports/kpi/trends', { params }),
  getKpiCompleteness: (params) => api.get('/reports/kpi/completeness', { params }),
  getDelivery: (params) => api.get('/reports/delivery', { params }),
  getLeadFlow: (params) => api.get('/reports/leads', { params }),
  getLeadMetrics: (params) => api.get('/reports/lead-metrics', { params })
};

export const teamAPI = {
  getOverview: (params) => api.get('/team/overview', { params }),
  getMembers: (params) => api.get('/team/members', { params }),
  getMember: (id, params) => api.get(`/team/members/${id}`, { params })
};

export const roleAPI = {
  getAll: () => api.get('/admin/roles'),
  create: (data) => api.post('/admin/roles', data),
  update: (key, data) => api.put(`/admin/roles/${key}`, data),
  remove: (key, data) => api.delete(`/admin/roles/${key}`, { data })
};

export const jobRoleAPI = {
  getAll: () => api.get('/admin/job-roles'),
  create: (data) => api.post('/admin/job-roles', data),
  rename: (key, data) => api.put(`/admin/job-roles/${key}`, data),
  remove: (key, data) => api.delete(`/admin/job-roles/${key}`, { data })
};

// Settings -> Trello (superadmin)
export const trelloAPI = {
  getStatus: () => api.get('/integrations/trello'),
  lookupBoard: (url) => api.post('/integrations/trello/boards/lookup', { url }),
  linkBoard: (data) => api.post('/integrations/trello/boards', data),
  updateBoard: (id, data) => api.patch(`/integrations/trello/boards/${id}`, data),
  unlinkBoard: (id) => api.delete(`/integrations/trello/boards/${id}`),
  setMember: (trelloMemberId, user) => api.put(`/integrations/trello/members/${trelloMemberId}`, { user }),
  sync: () => api.post('/integrations/trello/sync', {})
};

export const adminAPI = {
  getMcpCredentials: () => api.get('/admin/mcp-credentials'),
  issueMcpCredential: (data) => api.post('/admin/mcp-credentials', data),
  revokeMcpCredential: (id) => api.post(`/admin/mcp-credentials/${id}/revoke`),
  getMcpActivity: () => api.get('/admin/mcp-credentials/activity'),
  getUsers: (params) => api.get('/admin/users', { params }),
  updateUserRole: (id, data) => api.put(`/admin/users/${id}/role`, data),
  resetPermissions: (id) => api.put(`/admin/users/${id}/reset-permissions`),
  updatePermissions: (id, data) => api.put(`/admin/users/${id}/permissions`, data),
  updateUserStatus: (id, data) => api.put(`/admin/users/${id}/status`, data),
  getEmailTemplates: (params) => api.get('/admin/email-templates', { params }),
  getEmailTemplate: (id) => api.get(`/admin/email-templates/${id}`),
  createEmailTemplate: (data) => api.post('/admin/email-templates', data),
  updateEmailTemplate: (id, data) => api.put(`/admin/email-templates/${id}`, data),
  deleteEmailTemplate: (id) => api.delete(`/admin/email-templates/${id}`),
  getSettings: (params) => api.get('/admin/settings', { params }),
  updateSettings: (data) => api.put('/admin/settings', data),
  getPublicSettings: () => api.get('/admin/settings/public'),
  getAuditLogs: (params) => api.get('/admin/audit-logs', { params }),
  getStats: () => api.get('/admin/stats')
};

// Agreements: the PDF is fetched with the user's token (an <iframe> or link cannot send it), so it comes back as a blob.
export const agreementAPI = {
  getConfig: () => api.get('/agreements/config'),
  getProfile: () => api.get('/agreements/company-profile'),
  updateProfile: (data) => api.put('/agreements/company-profile', data),
  getAll: (params) => api.get('/agreements', { params }),
  getOne: (id) => api.get(`/agreements/${id}`),
  preview: (data, signal) => api.post('/agreements/preview', data, { signal }),
  create: (data) => api.post('/agreements', data),
  getPdf: (id) => api.get(`/agreements/${id}/pdf`, { responseType: 'blob' }),
  void: (id, reason) => api.post(`/agreements/${id}/void`, { reason })
};

export default api;
