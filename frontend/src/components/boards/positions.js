// Client-side twin of between() in backend/services/boards/positions.js. Only used to place an item locally while a
// move is in flight; the server computes the real position from the neighbour ids and its answer replaces this one.
export const STEP = 1024;

export function between(prev, next) {
  if (prev == null && next == null) return STEP;
  if (prev == null) return next - STEP;
  if (next == null) return prev + STEP;
  return (prev + next) / 2;
}
