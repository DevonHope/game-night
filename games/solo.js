'use strict';
// Single-player games: static pages under public/solo/<id>/, listed in "Play solo".
// server.js only serves them to signed-in users.
const fs = require('fs');
const path = require('path');

const SOLO = [
  { id: 'transit', name: 'Transit Lines', emoji: '🚇', accent: '#8eb4ec', tagline: 'Draw metro lines across a growing city and keep the passengers moving.' },
  { id: 'wordsprint', name: 'Word Sprint', emoji: '🏁', accent: '#2ec4b6', tagline: 'Find the five-letter word in six guesses: daily, endless or against the clock.' },
  { id: 'quartets', name: 'Quartets', emoji: '🔗', accent: '#c77dff', tagline: 'Sixteen words, four hidden groups of four: daily, endless or against the clock.' },
  { id: 'mines', name: 'Mines', emoji: '💣', accent: '#ffb703', tagline: 'Clear the field using the numbers. One wrong tap and it\'s over.' },
  { id: 'sudoku', name: 'Sudoku', emoji: '🔢', accent: '#4cc9f0', tagline: 'Fill the grid so every row, column and box has 1 to 9.' },
  { id: 'snake', name: 'Snake', emoji: '🐍', accent: '#3ddc97', tagline: 'Eat, grow, and don\'t bite yourself. It only gets faster.' },
  { id: 'slide', name: 'Slide', emoji: '🧩', accent: '#b388ff', tagline: 'Slide the numbered tiles back into order in as few moves as you can.' },
];

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

// Only list games whose page is actually there.
function soloList() {
  return SOLO.filter((g) => fs.existsSync(path.join(PUBLIC_DIR, 'solo', g.id, 'index.html')))
    .map((g) => ({ ...g, url: `/solo/${g.id}/` }));
}

module.exports = { soloList };
