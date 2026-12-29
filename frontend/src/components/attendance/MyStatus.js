import React from 'react';
import StatusPicker from './StatusPicker';
import useLiveStatus from './useLiveStatus';

// My own status picker, loading for itself (used on the check-in card while checked in). Nothing shows until it can be set.
const MyStatus = () => {
  const { data, saving, setStatus, clearStatus } = useLiveStatus();
  if (!data?.me?.canSet) return null;
  return <StatusPicker me={data.me} saving={saving} onPick={setStatus} onClear={clearStatus} />;
};

export default MyStatus;
