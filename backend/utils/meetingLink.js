const crypto = require('crypto');
const mongoose = require('mongoose');

// Video meetings use Jitsi Meet's public instance: no account, API key or billing. A room exists the moment someone
// opens its URL, so "creating" a link is just building a string. The room name is the only thing keeping outsiders
// out, so it carries random bytes and is never derived from the title alone.
const JITSI_ORIGIN = 'https://meet.jit.si';
const ROOM_NAME_RE = /^flarecrm-[0-9a-f]{24}-[0-9a-f]{8}$/;

// Returns { url, name }. `meetingId` is the Meeting's _id (a fresh one is used when the meeting isn't saved yet).
function generateMeetingRoom(meetingId = new mongoose.Types.ObjectId()) {
  const name = `flarecrm-${meetingId}-${crypto.randomBytes(4).toString('hex')}`;
  return { url: `${JITSI_ORIGIN}/${name}`, name };
}

// A link supplied by the client must be one we could have generated, otherwise anyone with calendar access could
// put an arbitrary URL into invitation emails sent from our domain.
function isValidMeetingRoom(url, name) {
  try {
    const u = new URL(url);
    return u.origin === JITSI_ORIGIN && u.pathname === `/${name}` && !u.search && !u.hash && ROOM_NAME_RE.test(name);
  } catch (e) { return false; }
}

module.exports = { generateMeetingRoom, isValidMeetingRoom };
