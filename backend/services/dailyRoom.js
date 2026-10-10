const crypto = require('crypto');

// Daily.co video rooms (https://docs.daily.co/reference/rest-api/rooms). One server-side API key, no OAuth,
// nothing for individual users to connect. The key is read from the environment here and nowhere else.

const BASE_URL = () => (process.env.DAILY_API_URL || 'https://api.daily.co/v1').replace(/\/$/, '');
const ROOM_EXPIRY_AFTER_END_MS = 3 * 60 * 60 * 1000; // the room stops working a few hours after the meeting ends

function providerError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.isOperational = true;
  return err;
}

const isConfigured = () => Boolean(process.env.DAILY_API_KEY);

async function call(method, path, body) {
  const key = process.env.DAILY_API_KEY;
  if (!key) throw providerError(503, 'Video meetings are not set up yet (DAILY_API_KEY is missing on the server).');
  let res;
  try {
    res = await fetch(`${BASE_URL()}${path}`, {
      method,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: body ? JSON.stringify(body) : undefined
    });
  } catch (e) {
    throw providerError(502, 'Could not reach the video service. Please try again.');
  }
  if (!res.ok) {
    // Log the provider detail server-side; the user gets a plain message
    let detail = '';
    try { detail = (await res.text()).slice(0, 300); } catch (_) { /* ignore */ }
    console.error(`Daily.co ${method} ${path} failed (${res.status}): ${detail}`);
    if (res.status === 401 || res.status === 403) throw providerError(502, 'The video service rejected our credentials. Ask an administrator to check DAILY_API_KEY.');
    throw providerError(502, 'The video service could not create the meeting link. Please try again.');
  }
  return res.status === 204 ? null : res.json();
}

// Creates a room that expires a few hours after `endTime`. Returns { url, name }.
async function createRoom({ endTime }) {
  const name = `flare-${crypto.randomBytes(6).toString('hex')}`;
  const exp = Math.floor((new Date(endTime).getTime() + ROOM_EXPIRY_AFTER_END_MS) / 1000);
  const room = await call('POST', '/rooms', { name, privacy: 'public', properties: { exp, enable_chat: true } });
  return { url: room.url, name: room.name || name };
}

// Keeps the room alive until a few hours after the NEW end time (best effort: the link still works until the old expiry)
async function updateRoomExpiry(name, endTime) {
  if (!name || !isConfigured()) return;
  try {
    const exp = Math.floor((new Date(endTime).getTime() + ROOM_EXPIRY_AFTER_END_MS) / 1000);
    await call('POST', `/rooms/${encodeURIComponent(name)}`, { properties: { exp } });
  } catch (e) { console.error('Could not update Daily room expiry', name, e.message); }
}

// Best effort: a room that can't be deleted just expires on its own.
async function deleteRoom(name) {
  if (!name || !isConfigured()) return;
  try { await call('DELETE', `/rooms/${encodeURIComponent(name)}`); } catch (e) { console.error('Could not delete Daily room', name, e.message); }
}

module.exports = { isConfigured, createRoom, updateRoomExpiry, deleteRoom };
