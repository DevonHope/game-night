import { h, TEAM_LABEL } from '/common.js';

const KIND_ICON = { alarm: '🚨' };

// 5x5 Word Heist board. `kind` is only present for revealed cards, or for every
// card on a clue-giver's screen (the key).
export function renderBoard(cards, { onTap, selected = -1, interactive = false } = {}) {
  return h('div', { class: 'board' }, cards.map((c, i) => h(interactive && !c.revealed ? 'button' : 'div', {
    class: [
      'tile',
      c.kind ? `k-${c.kind}` : '',
      c.revealed ? 'revealed' : (c.kind ? 'keyed' : ''),
      i === selected ? 'selected' : '',
    ].join(' '),
    type: interactive && !c.revealed ? 'button' : null,
    onclick: interactive && !c.revealed ? () => onTap(i) : null,
  },
    h('span', { class: `tile-word${c.word.length > 11 ? ' xlong' : c.word.length > 8 ? ' long' : ''}` }, c.word),
    c.revealed && KIND_ICON[c.kind] && h('span', { class: 'tile-icon' }, KIND_ICON[c.kind]),
  )));
}

export function scorePills(remaining, turnTeam) {
  return h('div', { class: 'team-pills' }, ['coral', 'teal'].map((t) => h('div', {
    class: `team-pill t-${t}${turnTeam === t ? ' active' : ''}`,
  }, h('b', null, remaining[t]), ` ${TEAM_LABEL[t]} words left`)));
}

export function teamColumns(teams, { myTeam } = {}) {
  return h('div', { class: 'team-cols' }, ['coral', 'teal'].map((t) => h('div', {
    class: `team-col t-${t}${myTeam === t ? ' mine' : ''}`,
  },
    h('h3', null, teams[t].name),
    h('ul', null, teams[t].members.map((m) => h('li', { class: m.connected ? '' : 'away' },
      h('span', { class: 'dot', style: { background: m.color } }),
      h('span', { class: 'name' }, m.name),
      m.captain && h('span', { class: 'badge' }, 'clue-giver'),
    ))),
    !teams[t].members.length && h('p', { class: 'muted' }, 'Nobody yet'),
  )));
}
