import React from 'react';
import { variants } from '../common/Badge';
import { statusMeta } from './kpiStatus';

// Icon + text + colour, so the status never relies on colour alone
const KpiStatusPill = ({ status, className = '' }) => {
  const { label, variant, Icon } = statusMeta(status);
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${variants[variant]} ${className}`}>
      <Icon className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
      {label}
    </span>
  );
};

export default KpiStatusPill;
