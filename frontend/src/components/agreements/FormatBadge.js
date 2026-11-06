import React from 'react';
import Badge from '../common/Badge';

// "Individual" for the short agreement; "Standard" for the full one. A record made before the short format existed has no
// value and is the full agreement.
const FormatBadge = ({ format }) => (
  <Badge variant={format === 'individual' ? 'info' : 'gray'} size="sm">{format === 'individual' ? 'Individual' : 'Standard'}</Badge>
);

export default FormatBadge;
