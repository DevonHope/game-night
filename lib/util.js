'use strict';
const crypto = require('crypto');

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Free text from a player: strip control characters, collapse whitespace, cap length.
function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  return Array.from(value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim())
    .slice(0, max).join('').trim();
}

function singular(word) {
  if (word.length > 4 && word.endsWith('ies')) return word.slice(0, -3) + 'y';
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

// Loose comparison key: case, accents, punctuation, leading articles and plurals ignored.
function normalize(text) {
  const words = String(text).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ').split(' ').filter(Boolean);
  if (words.length > 1 && ['a', 'an', 'the'].includes(words[0])) words.shift();
  return words.map(singular).join(' ');
}

module.exports = { shuffle, cleanText, normalize };
