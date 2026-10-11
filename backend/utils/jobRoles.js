// The job roles KPIs are defined for. Independent of User.role (the access level: superadmin/admin/fte/intern).
// Mirrored in frontend/src/utils/jobRoles.js: keep the two lists identical.
const JOB_ROLES = [
  { key: 'project_manager', label: 'Project Manager' },
  { key: 'social_media_manager', label: 'Social Media Manager' },
  { key: 'graphic_designer', label: 'Graphic Designer' },
  { key: 'performance_marketer', label: 'Performance Marketer' },
  { key: 'web_developer', label: 'Web Developer' },
  { key: 'sde', label: 'Software Development Engineer (SDE)' },
  { key: 'influencer_marketing', label: 'Influencer Marketing' }
];

const JOB_ROLE_KEYS = JOB_ROLES.map((r) => r.key);

const jobRoleLabel = (key) => (JOB_ROLES.find((r) => r.key === key) || {}).label || null;

module.exports = { JOB_ROLES, JOB_ROLE_KEYS, jobRoleLabel };
