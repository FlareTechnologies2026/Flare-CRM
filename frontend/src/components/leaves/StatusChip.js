import React from 'react';
import Badge from '../common/Badge';
import { STATUS } from './leaveUtils';

// Status as a text label plus a symbol, so it never relies on colour alone.
const StatusChip = ({ status, size = 'sm' }) => {
  const s = STATUS[status] || { label: status, variant: 'gray', mark: '•' };
  return <Badge variant={s.variant} size={size}><span aria-hidden="true" className="mr-1">{s.mark}</span>{s.label}</Badge>;
};

export default StatusChip;
