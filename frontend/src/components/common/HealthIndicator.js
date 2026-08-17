import React from 'react';

const HEALTH_CONFIG = {
  perfect: { label: 'Perfect', emoji: '🙂', bar: 'bg-emerald-500', text: 'text-emerald-600 dark:text-emerald-400' },
  good: { label: 'Good', emoji: '🙂', bar: 'bg-green-500', text: 'text-green-600 dark:text-green-400' },
  average: { label: 'Average', emoji: '😐', bar: 'bg-amber-500', text: 'text-amber-600 dark:text-amber-400' },
  critical: { label: 'Critical', emoji: '😟', bar: 'bg-red-500', text: 'text-red-600 dark:text-red-400' },
};

export const getHealthConfig = (status) => HEALTH_CONFIG[status] || HEALTH_CONFIG.average;

// Compact form for table rows
export const HealthCell = ({ percentage, status }) => {
  const cfg = getHealthConfig(status);
  return (
    <div className="flex items-center gap-1.5">
      <span aria-hidden="true">{cfg.emoji}</span>
      <span className={`text-sm font-semibold ${cfg.text}`}>{percentage}%</span>
      <span className="text-xs text-gray-400">{cfg.label}</span>
    </div>
  );
};

export default HEALTH_CONFIG;
