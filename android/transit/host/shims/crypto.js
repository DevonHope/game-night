// Node's crypto for the page: just what lib/ and games/ use, from the browser's secure random.
'use strict';
const random32 = () => globalThis.crypto.getRandomValues(new Uint32Array(1))[0];

/** A uniform whole number in [min, max), like Node's crypto.randomInt. */
function randomInt(min, max) {
  if (max === undefined) { max = min; min = 0; }
  const range = max - min;
  if (!Number.isSafeInteger(range) || range <= 0 || range > 2 ** 32) throw new RangeError('randomInt: bad range');
  const limit = Math.floor(2 ** 32 / range) * range; // reject the tail so every value is equally likely
  let x;
  do x = random32(); while (x >= limit);
  return min + (x % range);
}

/** n random bytes; only .toString('hex') is used (room tokens). */
function randomBytes(n) {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(n));
  return {
    toString(encoding) {
      if (encoding !== 'hex') throw new Error('randomBytes: only hex is supported here');
      return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    },
  };
}

module.exports = { randomInt, randomBytes };
