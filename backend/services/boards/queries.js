const Board = require('../../models/Board');
const BoardList = require('../../models/BoardList');

// The one definition of an "open" card: not complete, not archived, and on a board and list that are not archived.
// Everything that counts or lists open work (KPIs, dashboards, Team, Delivery) goes through here so it cannot drift.
const archivedContainers = async () => {
  const [boards, lists] = await Promise.all([
    Board.find({ archivedAt: { $ne: null } }).distinct('_id'),
    BoardList.find({ archivedAt: { $ne: null } }).distinct('_id')
  ]);
  return { boards, lists };
};

/** Mongo filter for open cards. `extra` is merged in (it may add its own conditions). */
const openCardFilter = async (extra = {}) => {
  const { boards, lists } = await archivedContainers();
  const filter = { doneAt: null, archivedAt: null, ...extra };
  if (boards.length) filter.board = extra.board ? extra.board : { $nin: boards };
  if (lists.length) filter.list = extra.list ? extra.list : { $nin: lists };
  return filter;
};

const isOpen = (card) => !card.doneAt && !card.archivedAt;

module.exports = { archivedContainers, openCardFilter, isOpen };
