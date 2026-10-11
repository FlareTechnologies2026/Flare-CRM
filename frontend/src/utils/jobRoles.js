// The job roles KPIs are defined for. Mirrors backend/utils/jobRoles.js: keep the two lists identical.
// A job role says what someone does; it is independent of their access level (User.role).
export const JOB_ROLES = [
  { key: 'project_manager', label: 'Project Manager' },
  { key: 'social_media_manager', label: 'Social Media Manager' },
  { key: 'graphic_designer', label: 'Graphic Designer' },
  { key: 'performance_marketer', label: 'Performance Marketer' },
  { key: 'web_developer', label: 'Web Developer' },
  { key: 'sde', label: 'Software Development Engineer (SDE)' },
  { key: 'influencer_marketing', label: 'Influencer Marketing' },
];

export const JOB_ROLE_KEYS = JOB_ROLES.map((r) => r.key);

export const jobRoleLabel = (key) => (JOB_ROLES.find((r) => r.key === key) || {}).label || null;
