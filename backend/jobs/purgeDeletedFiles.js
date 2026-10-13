const Lead = require('../models/Lead');
const Client = require('../models/Client');
const fileStorage = require('../services/fileStorage');
const { limits } = require('../utils/documentLimits');

const isReferenced = async (key) => {
  const q = { 'documentation.file.key': key };
  // Soft-deleted (inactive) leads and clients still count: only an unreferenced file may go.
  return !!(await Lead.exists(q)) || !!(await Client.exists(q));
};

// Permanently removes stored files that were flagged as deleted longer than DOCUMENT_PURGE_DAYS ago,
// but never a file that a lead or client entry still references (that file is un-flagged instead).
async function purgeDeletedFiles({ days = limits().purgeDays, now = new Date() } = {}) {
  const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const candidates = await fileStorage.listDeletedBefore(cutoff);
  let purged = 0;
  let restored = 0;
  for (const file of candidates) {
    if (await isReferenced(file.key)) {
      await fileStorage.unmarkDeleted([{ driver: file.driver, key: file.key }]);
      restored += 1;
      continue;
    }
    await fileStorage.remove({ driver: file.driver, key: file.key });
    purged += 1;
  }
  if (purged || restored) {
    console.log(`[purgeDeletedFiles] Purged ${purged} file(s) deleted more than ${days} days ago; un-flagged ${restored} still referenced`);
  }
  return { purged, restored };
}

module.exports = { purgeDeletedFiles };
