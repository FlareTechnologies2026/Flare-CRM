const { AppError } = require('../../middleware/errorHandler');

// Fractional ordering. Clients never send a raw position: they name the neighbours (the item that will sit directly
// before and after the moved one) and the server works out the number from fresh reads.
const STEP = 1024;
const MIN_GAP = 1e-6;

const SORT = { position: 1, _id: 1 };

/** Position for a brand-new item at the end of a container. */
const nextEndPosition = async (Model, filter) => {
  const last = await Model.findOne(filter).sort({ position: -1, _id: -1 }).select('position').lean();
  return last ? last.position + STEP : STEP;
};

/** Reset a container to evenly spaced positions in one bulkWrite. */
const rebalance = async (Model, filter) => {
  const docs = await Model.find(filter).sort(SORT).select('_id').lean();
  if (!docs.length) return;
  await Model.bulkWrite(docs.map((d, i) => ({
    updateOne: { filter: { _id: d._id }, update: { $set: { position: (i + 1) * STEP } } }
  })));
};

// Pure maths, exported for tests. prev/next are numbers or null.
const between = (prev, next) => {
  if (prev == null && next == null) return STEP;
  if (prev == null) return next - STEP;
  if (next == null) return prev + STEP;
  return (prev + next) / 2;
};

/**
 * Work out the position for an item dropped between two neighbours of a container.
 * `filter` selects the container's live items (it must already exclude archived items); `movingId` is excluded so an
 * item dropped next to its own old slot still resolves. A neighbour that is not in the container means the client's
 * view is stale: 409 so it refetches.
 */
const resolvePosition = async (Model, filter, { beforeId = null, afterId = null, movingId = null }) => {
  const base = movingId ? { ...filter, _id: { $ne: movingId } } : { ...filter };

  const load = async (id) => {
    if (!id) return null;
    const doc = await Model.findOne({ ...base, _id: id }).select('position').lean();
    if (!doc) throw new AppError('This board changed while you were editing. Refresh and try again.', 409);
    return doc;
  };

  for (let attempt = 0; attempt < 2; attempt++) {
    let prev = await load(beforeId);
    let next = await load(afterId);

    // Only one neighbour given: find the true one on the other side so the midpoint is correct.
    if (prev && !next && !afterId) {
      next = await Model.findOne({
        ...base,
        $or: [{ position: { $gt: prev.position } }, { position: prev.position, _id: { $gt: prev._id } }]
      }).sort(SORT).select('position').lean();
    } else if (next && !prev && !beforeId) {
      prev = await Model.findOne({
        ...base,
        $or: [{ position: { $lt: next.position } }, { position: next.position, _id: { $lt: next._id } }]
      }).sort({ position: -1, _id: -1 }).select('position').lean();
    } else if (!prev && !next) {
      // Dropped into an empty container (or without neighbours): the end.
      return nextEndPosition(Model, base);
    }

    const a = prev ? prev.position : null;
    const b = next ? next.position : null;
    if (a != null && b != null && b - a < MIN_GAP) {
      await rebalance(Model, base);
      continue;
    }
    return between(a, b);
  }
  throw new AppError('Could not place the item. Refresh and try again.', 409);
};

module.exports = { STEP, MIN_GAP, SORT, between, nextEndPosition, rebalance, resolvePosition };
