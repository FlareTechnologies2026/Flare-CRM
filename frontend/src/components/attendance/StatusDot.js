import React from 'react';
import useLiveStatus from './useLiveStatus';
import { useAttendance } from '../../context/AttendanceContext';
import { useAuth } from '../../context/AuthContext';
import { can } from '../leaves/leaveUtils';
import { LIVE_STATUS } from './attendanceUtils';

// My live status as a dot on the corner of my avatar in the header. Nothing for people who do not check in.
const StatusDot = () => {
  const { user } = useAuth();
  const { enabled } = useAttendance();
  const { data } = useLiveStatus({ enabled: !!enabled && can(user, 'attendance.mark') });
  const status = data?.enabled && LIVE_STATUS[data.me.status];
  if (!status) return null;
  return <span role="img" aria-label={status.label} title={status.label} className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-white dark:border-[#0c0d11] ${status.dot}`} />;
};

export default StatusDot;
