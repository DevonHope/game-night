'use strict';
const planck = require('planck');

// The physics games run on the server: it works out the whole motion at once, and every screen
// plays back the same recording. A recording ("run") has a track per thing: a flat list of
// whole numbers, a few per frame, FPS frames a second. Screens fill in between frames.
const STEP = 1 / 60;

/** Steps the world until `each(step)` returns true or `seconds` run out, sampling every frame. */
function record(world, { seconds, fps, each, sample }) {
  const every = Math.round(60 / fps);
  const steps = Math.round(seconds * 60);
  sample(0);
  let step = 0;
  while (step < steps) {
    step += 1;
    world.step(STEP, 8, 4);
    const done = each(step);
    if (step % every === 0) sample(step / every);
    if (done) break;
  }
  return step * STEP;
}

/** A finite number within limits, or null for anything else a client may send. */
function num(value, min, max) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : null;
}

module.exports = { planck, record, num };
