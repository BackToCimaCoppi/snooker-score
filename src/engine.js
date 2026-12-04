export const STORAGE_KEY = 'snooker_score_state_v1';

export const BALL_VALUES = Object.freeze({
  red: 1,
  yellow: 2,
  green: 3,
  brown: 4,
  blue: 5,
  pink: 6,
  black: 7,
});

export const COLOR_SEQUENCE = Object.freeze([
  'yellow',
  'green',
  'brown',
  'blue',
  'pink',
  'black',
]);

export const CLEARANCE_REMAINING = Object.freeze([27, 25, 22, 18, 13, 7, 0]);

export const VALID_RED_COUNTS = Object.freeze([15, 10, 6]);

export const THEMES = Object.freeze([
  { id: 'bright-green', name: '亮翠台呢' },
  { id: 'light-fresh', name: '白昼赛场' },
  { id: 'masters-teal', name: '翡翠大师' },
  { id: 'giro-pink', name: '环意粉黑' },
  { id: 'royal-gold', name: '皇家蓝金' },
]);

export const THEME_IDS = Object.freeze(THEMES.map((t) => t.id));

const DEFAULT_NAMES = Object.freeze(['阿鲁', '对手']);

function clampInt(val, min, max, fallback = min) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  const rounded = Math.trunc(n);
  if (rounded < min) return min;
  if (rounded > max) return max;
  return rounded;
}

function normalizeInitialReds(val) {
  const n = Number(val);
  return VALID_RED_COUNTS.includes(n) ? n : 15;
}

function normalizeTheme(theme) {
  return THEME_IDS.includes(theme) ? theme : THEME_IDS[0];
}

function normalizeName(name, index) {
  if (typeof name !== 'string') return DEFAULT_NAMES[index];
  const trimmed = name.trim();
  return trimmed.length > 0 ? trimmed.slice(0, 16) : DEFAULT_NAMES[index];
}

function cloneSnapshot(state) {
  return {
    config: {
      initialReds: state.config.initialReds,
      handicaps: [state.config.handicaps[0], state.config.handicaps[1]],
      names: [state.config.names[0], state.config.names[1]],
    },
    players: state.players.map((p) => ({
      name: p.name,
      frames: p.frames,
      score: p.score,
      currentBreak: p.currentBreak,
      highBreak: p.highBreak,
    })),
    activePlayer: state.activePlayer,
    redsRemaining: state.redsRemaining,
    canPotFreeColorAfterLastRed: state.canPotFreeColorAfterLastRed,
    clearanceIndex: state.clearanceIndex,
  };
}

function withUndoSnapshot(state, mutator) {
  const snapshot = cloneSnapshot(state);
  const next = {
    version: 1,
    theme: state.theme,
    ...cloneSnapshot(state),
    history: [...state.history, snapshot],
  };
  mutator(next);
  return next;
}

export function createInitialState(options = {}) {
  const initialReds = normalizeInitialReds(options.initialReds);
  const h0 = clampInt(options.handicaps?.[0], 0, 999, 0);
  const h1 = clampInt(options.handicaps?.[1], 0, 999, 0);
  const n0 = normalizeName(options.names?.[0], 0);
  const n1 = normalizeName(options.names?.[1], 1);
  const theme = normalizeTheme(options.theme);

  return {
    version: 1,
    theme,
    config: {
      initialReds,
      handicaps: [h0, h1],
      names: [n0, n1],
    },
    players: [
      { name: n0, frames: 0, score: h0, currentBreak: 0, highBreak: 0 },
      { name: n1, frames: 0, score: h1, currentBreak: 0, highBreak: 0 },
    ],
    activePlayer: 0,
    redsRemaining: initialReds,
    canPotFreeColorAfterLastRed: false,
    clearanceIndex: 0,
    history: [],
  };
}

export function getTableMetrics(state) {
  let pointsRemaining;
  if (state.redsRemaining > 0) {
    pointsRemaining = state.redsRemaining * 8 + 27;
  } else if (state.canPotFreeColorAfterLastRed) {
    pointsRemaining = 34;
  } else {
    pointsRemaining = CLEARANCE_REMAINING[clampInt(state.clearanceIndex, 0, 6, 0)];
  }

  const s0 = state.players[0].score;
  const s1 = state.players[1].score;
  const diff = Math.abs(s0 - s1);
  const leader = s0 === s1 ? -1 : (s0 > s1 ? 0 : 1);
  const isSnookersRequired = diff > pointsRemaining;
  const snookersRequired = isSnookersRequired
    ? Math.ceil((diff - pointsRemaining) / 4)
    : 0;
  const isClearancePhase = state.redsRemaining === 0 && !state.canPotFreeColorAfterLastRed;
  const targetColor = isClearancePhase && state.clearanceIndex < COLOR_SEQUENCE.length
    ? COLOR_SEQUENCE[state.clearanceIndex]
    : null;

  return {
    pointsRemaining,
    diff,
    leader,
    isSnookersRequired,
    snookersRequired,
    isClearancePhase,
    targetColor,
  };
}

export function potBall(state, color) {
  const value = BALL_VALUES[color];
  if (!value) return state;

  if (color === 'red') {
    if (state.redsRemaining <= 0) {
      return state;
    }
    return withUndoSnapshot(state, (next) => {
      const player = next.players[next.activePlayer];
      player.score += 1;
      player.currentBreak += 1;
      if (player.currentBreak > player.highBreak) {
        player.highBreak = player.currentBreak;
      }
      next.redsRemaining -= 1;
      if (next.redsRemaining === 0) {
        next.canPotFreeColorAfterLastRed = true;
        next.clearanceIndex = 0;
      }
    });
  }

  return withUndoSnapshot(state, (next) => {
    const player = next.players[next.activePlayer];
    player.score += value;
    player.currentBreak += value;
    if (player.currentBreak > player.highBreak) {
      player.highBreak = player.currentBreak;
    }

    if (next.redsRemaining === 0) {
      if (next.canPotFreeColorAfterLastRed) {
        next.canPotFreeColorAfterLastRed = false;
        next.clearanceIndex = 0;
      } else if (COLOR_SEQUENCE[next.clearanceIndex] === color) {
        next.clearanceIndex = Math.min(COLOR_SEQUENCE.length, next.clearanceIndex + 1);
      }
    }
  });
}

export function potFreeBall(state) {
  return withUndoSnapshot(state, (next) => {
    const player = next.players[next.activePlayer];
    player.score += 1;
    player.currentBreak += 1;
    if (player.currentBreak > player.highBreak) {
      player.highBreak = player.currentBreak;
    }
  });
}

export function adjustReds(state, delta) {
  const step = delta >= 0 ? 1 : -1;
  const target = clampInt(state.redsRemaining + step, 0, state.config.initialReds, state.redsRemaining);
  if (target === state.redsRemaining) {
    return state;
  }
  return withUndoSnapshot(state, (next) => {
    next.redsRemaining = target;
    next.canPotFreeColorAfterLastRed = false;
    next.clearanceIndex = 0;
  });
}

export function applyFoul(state, { points = 4, redsPotted = 0, keepTurn = false } = {}) {
  const penalty = clampInt(points, 4, 7, 4);
  const maxDrop = Math.min(3, state.redsRemaining);
  const droppedReds = clampInt(redsPotted, 0, maxDrop, 0);

  return withUndoSnapshot(state, (next) => {
    const opponentIndex = 1 - next.activePlayer;
    next.players[opponentIndex].score += penalty;
    next.players[0].currentBreak = 0;
    next.players[1].currentBreak = 0;

    if (droppedReds > 0) {
      next.redsRemaining -= droppedReds;
    }
    if (next.redsRemaining === 0) {
      next.canPotFreeColorAfterLastRed = false;
    }
    if (!keepTurn) {
      next.activePlayer = opponentIndex;
    }
  });
}

export function switchTurn(state, targetPlayer = null) {
  const nextPlayer = (targetPlayer === 0 || targetPlayer === 1)
    ? targetPlayer
    : (1 - state.activePlayer);

  if (
    targetPlayer !== null
    && nextPlayer === state.activePlayer
    && state.players[state.activePlayer].currentBreak === 0
    && !state.canPotFreeColorAfterLastRed
  ) {
    return state;
  }

  return withUndoSnapshot(state, (next) => {
    next.players[0].currentBreak = 0;
    next.players[1].currentBreak = 0;
    if (next.redsRemaining === 0 && next.canPotFreeColorAfterLastRed) {
      next.canPotFreeColorAfterLastRed = false;
      next.clearanceIndex = 0;
    }
    next.activePlayer = nextPlayer;
  });
}

function resetFrameFields(next) {
  next.players[0].score = next.config.handicaps[0];
  next.players[1].score = next.config.handicaps[1];
  next.players[0].currentBreak = 0;
  next.players[1].currentBreak = 0;
  next.players[0].highBreak = 0;
  next.players[1].highBreak = 0;
  next.redsRemaining = next.config.initialReds;
  next.canPotFreeColorAfterLastRed = false;
  next.clearanceIndex = 0;
  next.activePlayer = 0;
}

export function concludeFrame(state, winnerOverride = null) {
  let winner = null;
  if (winnerOverride === 0 || winnerOverride === 1) {
    winner = winnerOverride;
  } else if (state.players[0].score > state.players[1].score) {
    winner = 0;
  } else if (state.players[1].score > state.players[0].score) {
    winner = 1;
  } else {
    return { state, needsTieWinner: true };
  }

  const nextState = withUndoSnapshot(state, (next) => {
    next.players[winner].frames += 1;
    resetFrameFields(next);
  });
  return { state: nextState, needsTieWinner: false };
}

export function restartFrame(state) {
  return withUndoSnapshot(state, (next) => {
    resetFrameFields(next);
  });
}

export function resetMatch(state) {
  return createInitialState({
    initialReds: state.config.initialReds,
    handicaps: state.config.handicaps,
    names: state.config.names,
    theme: state.theme,
  });
}

export function updateSettings(state, { names, initialReds, handicaps, resetCurrentFrame = false } = {}) {
  const nextReds = initialReds !== undefined
    ? normalizeInitialReds(initialReds)
    : state.config.initialReds;
  const nextHandicaps = [
    handicaps?.[0] !== undefined ? clampInt(handicaps[0], 0, 999, state.config.handicaps[0]) : state.config.handicaps[0],
    handicaps?.[1] !== undefined ? clampInt(handicaps[1], 0, 999, state.config.handicaps[1]) : state.config.handicaps[1],
  ];
  const nextNames = [
    names?.[0] !== undefined ? normalizeName(names[0], 0) : state.config.names[0],
    names?.[1] !== undefined ? normalizeName(names[1], 1) : state.config.names[1],
  ];

  return withUndoSnapshot(state, (next) => {
    next.config.initialReds = nextReds;
    next.config.handicaps = nextHandicaps;
    next.config.names = nextNames;
    next.players[0].name = nextNames[0];
    next.players[1].name = nextNames[1];

    if (resetCurrentFrame) {
      resetFrameFields(next);
    } else if (next.redsRemaining > nextReds) {
      next.redsRemaining = nextReds;
    }
  });
}

export function cycleTheme(state) {
  const currentIdx = THEME_IDS.indexOf(state.theme);
  const nextIdx = currentIdx >= 0 ? (currentIdx + 1) % THEME_IDS.length : 0;
  return {
    ...state,
    theme: THEME_IDS[nextIdx],
  };
}

export function setTheme(state, themeId) {
  return {
    ...state,
    theme: normalizeTheme(themeId),
  };
}

export function undo(state) {
  if (!Array.isArray(state.history) || state.history.length === 0) {
    return state;
  }
  const previous = state.history[state.history.length - 1];
  return {
    version: 1,
    theme: state.theme,
    ...cloneSnapshot(previous),
    history: state.history.slice(0, -1),
  };
}

export function serializeState(state) {
  return JSON.stringify(state);
}

function sanitizeSnapshot(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!raw.config || !Array.isArray(raw.players) || raw.players.length !== 2) return null;

  const initialReds = normalizeInitialReds(raw.config.initialReds);
  const handicaps = [
    clampInt(raw.config.handicaps?.[0], 0, 999, 0),
    clampInt(raw.config.handicaps?.[1], 0, 999, 0),
  ];
  const names = [
    normalizeName(raw.config.names?.[0] ?? raw.players[0]?.name, 0),
    normalizeName(raw.config.names?.[1] ?? raw.players[1]?.name, 1),
  ];

  const players = [0, 1].map((idx) => {
    const p = raw.players[idx];
    if (!p || typeof p !== 'object') return null;
    return {
      name: normalizeName(p.name ?? names[idx], idx),
      frames: clampInt(p.frames, 0, 999, 0),
      score: clampInt(p.score, 0, 9999, 0),
      currentBreak: clampInt(p.currentBreak, 0, 9999, 0),
      highBreak: clampInt(p.highBreak, 0, 9999, 0),
    };
  });
  if (players.some((p) => p === null)) return null;

  return {
    config: { initialReds, handicaps, names },
    players,
    activePlayer: raw.activePlayer === 1 ? 1 : 0,
    redsRemaining: clampInt(raw.redsRemaining, 0, initialReds, initialReds),
    canPotFreeColorAfterLastRed: Boolean(raw.canPotFreeColorAfterLastRed),
    clearanceIndex: clampInt(raw.clearanceIndex, 0, COLOR_SEQUENCE.length, 0),
  };
}

export function deserializeState(rawText) {
  if (typeof rawText !== 'string' || rawText.trim().length === 0) {
    return createInitialState();
  }
  try {
    const parsed = JSON.parse(rawText);
    const base = sanitizeSnapshot(parsed);
    if (!base) {
      return createInitialState();
    }
    const history = Array.isArray(parsed.history)
      ? parsed.history.map(sanitizeSnapshot).filter(Boolean)
      : [];
    return {
      version: 1,
      theme: normalizeTheme(parsed.theme),
      ...base,
      history,
    };
  } catch {
    return createInitialState();
  }
}
