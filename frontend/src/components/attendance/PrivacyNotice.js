import React from 'react';
import Modal from '../common/Modal';

// What is recorded, why, who sees it and for how long. Shown before the first check-in, and from a link afterwards.
const PrivacyNotice = ({ isOpen, today, onAccept, onClose }) => (
  <Modal isOpen={isOpen} onClose={onClose} title="What attendance records" size="md">
    <div className="space-y-4 text-sm text-gray-700 dark:text-gray-300">
      <p>Your location is read only at the moment you tap Check in or Check out. Nothing runs in the background, and you are not tracked during the day.</p>
      <dl className="space-y-3">
        <div>
          <dt className="font-medium text-gray-900 dark:text-white">What is recorded</dt>
          <dd>The time, your location at that moment{today.ipCheckEnabled ? ', whether you were on the office network (yes or no)' : ''}, any note you add, and the status you choose while checked in (for example Away or On a call).</dd>
        </div>
        <div>
          <dt className="font-medium text-gray-900 dark:text-white">Why</dt>
          <dd>{today.mode === 'office' ? `To confirm you were at the office (within ${today.radiusMeters} m of it).` : 'To record your working day. You work away from the office, so your location is not checked.'}</dd>
        </div>
        <div>
          <dt className="font-medium text-gray-900 dark:text-white">Who can see it</dt>
          <dd>You and the people who manage attendance see your record. Colleagues with attendance access see your live status only, including when a calendar meeting shows you as in a meeting. They do not see times or location.</dd>
        </div>
        <div>
          <dt className="font-medium text-gray-900 dark:text-white">How long it is kept</dt>
          <dd>{today.locationCleanupEnabled
            ? `Exact locations are cleared after ${today.locationRetentionDays} days.`
            : `The plan is to clear exact locations after ${today.locationRetentionDays} days. That automatic clean-up is not switched on yet, so for now they are kept.`} The time and the result stay on your record.</dd>
        </div>
      </dl>
      <p>You can still check in without sharing your location.{today.mode === 'office' ? ' It is then marked as unverified.' : ''}</p>
      <div className="flex justify-end gap-3 pt-2">
        {onAccept ? (
          <>
            <button type="button" className="btn btn-secondary" onClick={onClose}>Not now</button>
            <button type="button" className="btn btn-primary" onClick={onAccept}>Got it, check in</button>
          </>
        ) : <button type="button" className="btn btn-primary" onClick={onClose}>Close</button>}
      </div>
    </div>
  </Modal>
);

export default PrivacyNotice;
