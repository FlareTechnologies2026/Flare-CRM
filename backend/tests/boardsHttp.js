// Shared helpers for the Boards HTTP tests (not a test file itself): a mini app with the real boards routes, the
// users every permission test needs, and stubs for the assignment email.
const http = require('http');
const jwt = require('jsonwebtoken');
const fx = require('./kpiFixtures');

const { mkUser } = fx;

const FULL = ['boards.view', 'boards.create', 'boards.edit', 'boards.delete'];

async function startApp() {
  const express = require('express');
  const routes = require('../routes/boards');
  const app = express();
  app.use(express.json());
  app.use('/api/boards', routes.boards);
  app.use('/api/lists', routes.lists);
  app.use('/api/cards', routes.cards);
  app.use('/api/projects', require('../routes/projectsGone'));
  app.use(require('../middleware/errorHandler').errorHandler);
  const srv = http.createServer(app).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}/api`;

  const token = (u) => jwt.sign({ id: u._id }, process.env.JWT_SECRET);
  const api = async (method, url, user, body) => {
    const res = await fetch(base + url, {
      method,
      headers: { 'content-type': 'application/json', ...(user ? { authorization: `Bearer ${token(user)}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const type = res.headers.get('content-type') || '';
    return { status: res.status, body: type.includes('json') ? await res.json() : await res.text() };
  };
  return { srv, api };
}

// boss: superadmin. admin: global admin. boardAdmin / member: normal users with all boards.* keys (their board role
// decides). viewer: boards.view only. nobody: no board permissions at all.
async function makeUsers() {
  return {
    boss: await mkUser('boss@x.com', { role: 'superadmin' }),
    admin: await mkUser('admin@x.com', { role: 'admin', permissions: FULL }),
    boardAdmin: await mkUser('badmin@x.com', { permissions: FULL }),
    member: await mkUser('member@x.com', { permissions: FULL }),
    other: await mkUser('other@x.com', { permissions: FULL }),
    viewer: await mkUser('viewer@x.com', { permissions: ['boards.view'] }),
    nobody: await mkUser('nobody@x.com', { permissions: [] })
  };
}

// Records assignment emails instead of sending them. Returns { sent, restore }.
function stubEmail() {
  const { emailTemplates } = require('../utils/emailService');
  const original = emailTemplates.cardAssigned;
  const sent = [];
  emailTemplates.cardAssigned = async (card, to) => { sent.push({ card: String(card._id), to: String(to._id), board: card.board && card.board.name, list: card.list && card.list.name }); return { success: true }; };
  return { sent, restore: () => { emailTemplates.cardAssigned = original; } };
}

const settle = () => new Promise((r) => setTimeout(r, 50)); // let fire-and-forget emails run

module.exports = { startApp, makeUsers, stubEmail, settle, FULL };
