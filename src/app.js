import {
  COLOR_SEQUENCE,
  STORAGE_KEY,
  THEMES,
  adjustReds,
  applyFoul,
  concludeFrame,
  cycleTheme,
  deserializeState,
  getTableMetrics,
  potBall,
  potFreeBall,
  resetMatch,
  restartFrame,
  serializeState,
  switchTurn,
  undo,
  updateSettings,
} from './engine.js';

const THEME_META_COLORS = Object.freeze({
  'bright-green': '#127042',
  'light-fresh': '#dff0e6',
  'masters-teal': '#0e736d',
  'giro-pink': '#141118',
  'royal-gold': '#133461',
});

let state = loadState();
let portraitDismissed = false;
let wakeLockSentinel = null;
let wakeLockPreferred = true;
let toastTimer = null;

// Modal draft state
let foulDraft = { points: 4, redsPotted: 0, keepTurn: false };
let settingsDraftReds = state.config.initialReds;

const el = {
  metaThemeColor: document.getElementById('meta-theme-color'),
  wings: [document.getElementById('wing-0'), document.getElementById('wing-1')],
  names: [document.getElementById('p0-name'), document.getElementById('p1-name')],
  frames: [document.getElementById('p0-frames'), document.getElementById('p1-frames')],
  scores: [document.getElementById('p0-score'), document.getElementById('p1-score')],
  breaks: [document.getElementById('p0-break'), document.getElementById('p1-break')],
  highs: [document.getElementById('p0-high'), document.getElementById('p1-high')],

  statusBlock: document.getElementById('status-block'),
  statusRedDot: document.getElementById('status-red-dot'),
  statusRedsLabel: document.getElementById('status-reds-label'),
  statusMetrics: document.getElementById('status-metrics'),
  btnRedsDec: document.getElementById('btn-reds-dec'),
  btnRedsInc: document.getElementById('btn-reds-inc'),
  btnWake: document.getElementById('btn-wake'),
  btnTheme: document.getElementById('btn-theme'),

  ballRed: document.getElementById('ball-red'),
  capRed: document.getElementById('cap-red'),
  ballButtons: Array.from(document.querySelectorAll('[data-ball]')),
  btnFreeBall: document.getElementById('btn-free-ball'),
  btnSwitchTurn: document.getElementById('btn-switch-turn'),
  btnFoul: document.getElementById('btn-foul'),
  btnUndo: document.getElementById('btn-undo'),
  undoCount: document.getElementById('undo-count'),
  btnFrameMenu: document.getElementById('btn-frame-menu'),
  btnSettings: document.getElementById('btn-settings'),

  toast: document.getElementById('toast'),
  portraitGuard: document.getElementById('portrait-guard'),
  btnDismissPortrait: document.getElementById('btn-dismiss-portrait'),

  modalFoul: document.getElementById('modal-foul'),
  foulSummary: document.getElementById('foul-summary'),
  foulPointsGrid: document.getElementById('foul-points-grid'),
  foulRedsPills: document.getElementById('foul-reds-pills'),
  foulKeepTurn: document.getElementById('foul-keep-turn'),
  btnFoulConfirm: document.getElementById('btn-foul-confirm'),

  modalFrame: document.getElementById('modal-frame'),
  frameNormalActions: document.getElementById('frame-normal-actions'),
  concludeFrameTitle: document.getElementById('conclude-frame-title'),
  concludeFrameSub: document.getElementById('conclude-frame-sub'),
  btnConcludeFrame: document.getElementById('btn-conclude-frame'),
  btnRestartFrame: document.getElementById('btn-restart-frame'),
  frameTiePicker: document.getElementById('frame-tie-picker'),
  tieName0: document.getElementById('tie-name-0'),
  tieName1: document.getElementById('tie-name-1'),
  btnTieWin0: document.getElementById('btn-tie-win-0'),
  btnTieWin1: document.getElementById('btn-tie-win-1'),

  modalSettings: document.getElementById('modal-settings'),
  settingsThemeLabel: document.getElementById('settings-theme-label'),
  inputP0Name: document.getElementById('input-p0-name'),
  inputP1Name: document.getElementById('input-p1-name'),
  inputP0Handicap: document.getElementById('input-p0-handicap'),
  inputP1Handicap: document.getElementById('input-p1-handicap'),
  settingsRedsPills: document.getElementById('settings-reds-pills'),
  settingsApplyReset: document.getElementById('settings-apply-reset'),
  btnResetMatch: document.getElementById('btn-reset-match'),
  btnSettingsSave: document.getElementById('btn-settings-save'),

  modalResetConfirm: document.getElementById('modal-reset-confirm'),
  btnResetMatchConfirm: document.getElementById('btn-reset-match-confirm'),
};

function loadState() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return deserializeState(raw);
  } catch {
    return deserializeState(null);
  }
}

function saveState(nextState) {
  try {
    window.localStorage.setItem(STORAGE_KEY, serializeState(nextState));
  } catch {
    // Ignore storage quota or private-mode errors gracefully
  }
}

function commitState(nextState, { flashPlayer = null } = {}) {
  state = nextState;
  saveState(state);
  render();
  if (flashPlayer === 0 || flashPlayer === 1) {
    const wing = el.wings[flashPlayer];
    wing.classList.remove('score-flash');
    void wing.offsetWidth;
    wing.classList.add('score-flash');
  }
}

function showToast(message) {
  el.toast.textContent = message;
  el.toast.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.toast.hidden = true;
  }, 1600);
}

function getThemeName(themeId) {
  return THEMES.find((t) => t.id === themeId)?.name ?? THEMES[0].name;
}

function applyScoreSizing(scoreEl, score) {
  const digits = String(score).length;
  scoreEl.classList.toggle('three-digits', digits === 3);
  scoreEl.classList.toggle('four-digits', digits >= 4);
}

function render() {
  const metrics = getTableMetrics(state);

  // Theme
  document.body.dataset.theme = state.theme;
  if (el.metaThemeColor) {
    el.metaThemeColor.setAttribute('content', THEME_META_COLORS[state.theme] ?? '#127042');
  }
  el.btnTheme.title = `当前皮肤：${getThemeName(state.theme)}（点按切换）`;

  // Player wings
  for (let i = 0; i < 2; i += 1) {
    const p = state.players[i];
    el.wings[i].classList.toggle('active', state.activePlayer === i);
    el.names[i].textContent = p.name;
    el.frames[i].textContent = String(p.frames);
    el.scores[i].textContent = String(p.score);
    applyScoreSizing(el.scores[i], p.score);
    el.breaks[i].textContent = String(p.currentBreak);
    el.highs[i].textContent = String(p.highBreak);
  }

  // Top status bar
  el.statusBlock.classList.toggle('alert', metrics.isSnookersRequired);
  el.statusRedDot.classList.toggle('empty', state.redsRemaining === 0);

  if (state.redsRemaining > 0) {
    el.statusRedsLabel.innerHTML = `红 <strong id="reds-count">${state.redsRemaining}</strong>`;
  } else if (state.canPotFreeColorAfterLastRed) {
    el.statusRedsLabel.innerHTML = `补彩 <strong id="reds-count">0</strong>`;
  } else {
    el.statusRedsLabel.innerHTML = `清彩 · 剩 <strong id="reds-count">${metrics.pointsRemaining}</strong>`;
  }

  el.btnRedsDec.disabled = state.redsRemaining <= 0;
  el.btnRedsInc.disabled = state.redsRemaining >= state.config.initialReds;

  if (metrics.isSnookersRequired && metrics.leader !== -1) {
    const leaderName = state.players[metrics.leader].name;
    el.statusMetrics.innerHTML = `<span>${escapeHtml(leaderName)}已超分 · 需 <strong>${metrics.snookersRequired}</strong> 杆斯诺克</span>`;
  } else {
    const tieLabel = metrics.diff === metrics.pointsRemaining && metrics.diff > 0 ? '延分' : '未超分';
    el.statusMetrics.innerHTML =
      `<span>台面剩 <strong id="points-remaining">${metrics.pointsRemaining}</strong></span>`
      + `<span>·</span>`
      + `<span>分差 <strong id="score-diff">${metrics.diff}</strong></span>`
      + `<span>·</span>`
      + `<span id="snooker-status">${tieLabel}</span>`;
  }

  // Balls pad
  el.ballRed.disabled = state.redsRemaining <= 0;
  el.capRed.textContent = state.redsRemaining > 0 ? '红' : '红(0)';

  for (const color of COLOR_SEQUENCE) {
    const btn = document.getElementById(`ball-${color}`);
    if (!btn) continue;
    const isTarget = metrics.targetColor === color;
    btn.classList.toggle('target', isTarget);
    const badge = btn.querySelector('.mini-target');
    if (badge) badge.hidden = !isTarget;
  }

  // Undo button
  const undoTotal = state.history.length;
  el.undoCount.textContent = String(undoTotal);
  el.btnUndo.disabled = undoTotal === 0;

  // Wake lock chip
  renderWakeChip();
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function renderWakeChip() {
  const supported = Boolean(navigator.wakeLock && typeof navigator.wakeLock.request === 'function');
  if (!supported) {
    el.btnWake.classList.remove('wake-on');
    el.btnWake.textContent = '常亮-';
    el.btnWake.title = '当前浏览器不支持屏幕常亮 API';
    return;
  }
  const active = Boolean(wakeLockSentinel && !wakeLockSentinel.released);
  el.btnWake.classList.toggle('wake-on', active);
  el.btnWake.textContent = active ? '常亮' : '常亮关';
  el.btnWake.title = active ? '屏幕常亮已开启（点击关闭）' : '屏幕常亮已关闭（点击开启）';
}

async function requestWakeLock() {
  if (!wakeLockPreferred) return;
  if (!navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') {
    renderWakeChip();
    return;
  }
  try {
    if (wakeLockSentinel && !wakeLockSentinel.released) return;
    wakeLockSentinel = await navigator.wakeLock.request('screen');
    wakeLockSentinel.addEventListener('release', () => {
      renderWakeChip();
    });
  } catch {
    wakeLockSentinel = null;
  }
  renderWakeChip();
}

async function releaseWakeLock() {
  if (wakeLockSentinel && !wakeLockSentinel.released) {
    try {
      await wakeLockSentinel.release();
    } catch {
      // Ignore release errors
    }
  }
  wakeLockSentinel = null;
  renderWakeChip();
}

function updateOrientationGuard() {
  const isPortrait = window.innerHeight > window.innerWidth;
  if (!isPortrait) {
    portraitDismissed = false;
    el.portraitGuard.hidden = true;
  } else {
    el.portraitGuard.hidden = portraitDismissed;
  }
}

// ==================== Modals ====================
function openModal(modalEl) {
  modalEl.hidden = false;
}

function closeModal(modalEl) {
  modalEl.hidden = true;
}

function openFoulModal() {
  foulDraft = { points: 4, redsPotted: 0, keepTurn: false };
  const offender = state.players[state.activePlayer].name;
  const receiver = state.players[1 - state.activePlayer].name;
  el.foulSummary.textContent = `当前击球：${offender} → 罚分加给「${receiver}」`;
  el.foulKeepTurn.checked = false;
  syncFoulModalUI();
  openModal(el.modalFoul);
}

function syncFoulModalUI() {
  const maxDrop = Math.min(3, state.redsRemaining);
  if (foulDraft.redsPotted > maxDrop) foulDraft.redsPotted = maxDrop;

  el.foulPointsGrid.querySelectorAll('[data-foul-pts]').forEach((btn) => {
    const pts = Number(btn.dataset.foulPts);
    btn.classList.toggle('selected', pts === foulDraft.points);
  });

  el.foulRedsPills.querySelectorAll('[data-foul-reds]').forEach((btn) => {
    const n = Number(btn.dataset.foulReds);
    btn.disabled = n > maxDrop;
    btn.classList.toggle('selected', n === foulDraft.redsPotted);
  });

  el.btnFoulConfirm.textContent = `确认罚 +${foulDraft.points} 分`;
}

function openFrameModal() {
  el.frameTiePicker.hidden = true;
  el.frameNormalActions.hidden = false;
  const s0 = state.players[0].score;
  const s1 = state.players[1].score;
  if (s0 === s1) {
    el.concludeFrameTitle.textContent = '结算本局（当前平分）';
    el.concludeFrameSub.textContent = '将选择获胜方或继续争黑';
  } else {
    const leaderName = s0 > s1 ? state.players[0].name : state.players[1].name;
    el.concludeFrameTitle.textContent = `结算本局（${leaderName} 胜）`;
    el.concludeFrameSub.textContent = `${leaderName} 胜局 +1 并按当前局制开下一局`;
  }
  openModal(el.modalFrame);
}

function openSettingsModal() {
  settingsDraftReds = state.config.initialReds;
  el.settingsThemeLabel.textContent = `当前皮肤：${getThemeName(state.theme)}`;
  el.inputP0Name.value = state.config.names[0];
  el.inputP1Name.value = state.config.names[1];
  el.inputP0Handicap.value = String(state.config.handicaps[0]);
  el.inputP1Handicap.value = String(state.config.handicaps[1]);
  el.settingsApplyReset.checked = false;
  syncSettingsRedsUI();
  openModal(el.modalSettings);
}

function syncSettingsRedsUI() {
  el.settingsRedsPills.querySelectorAll('[data-init-reds]').forEach((btn) => {
    btn.classList.toggle('selected', Number(btn.dataset.initReds) === settingsDraftReds);
  });
}

// ==================== Event Bindings ====================
el.wings.forEach((wing, idx) => {
  wing.addEventListener('click', () => {
    if (state.activePlayer !== idx) {
      commitState(switchTurn(state, idx));
      showToast(`切换球权：${state.players[idx].name}`);
    }
  });
  wing.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      wing.click();
    }
  });
});

el.ballButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const color = btn.dataset.ball;
    const prevActive = state.activePlayer;
    const next = potBall(state, color);
    if (next !== state) {
      commitState(next, { flashPlayer: prevActive });
    }
  });
});

el.btnFreeBall.addEventListener('click', () => {
  const prevActive = state.activePlayer;
  commitState(potFreeBall(state), { flashPlayer: prevActive });
});

el.btnRedsDec.addEventListener('click', () => {
  const next = adjustReds(state, -1);
  if (next !== state) commitState(next);
});

el.btnRedsInc.addEventListener('click', () => {
  const next = adjustReds(state, 1);
  if (next !== state) commitState(next);
});

el.btnSwitchTurn.addEventListener('click', () => {
  commitState(switchTurn(state));
  showToast(`换人：${state.players[state.activePlayer].name} 击球`);
});

el.btnUndo.addEventListener('click', () => {
  const next = undo(state);
  if (next !== state) {
    commitState(next);
    showToast('已撤销上一步');
  }
});

el.btnTheme.addEventListener('click', () => {
  commitState(cycleTheme(state));
  showToast(`皮肤：${getThemeName(state.theme)}`);
});

el.btnWake.addEventListener('click', async () => {
  if (!navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') {
    showToast('当前浏览器不支持屏幕常亮');
    return;
  }
  if (wakeLockSentinel && !wakeLockSentinel.released) {
    wakeLockPreferred = false;
    await releaseWakeLock();
    showToast('已关闭屏幕常亮');
  } else {
    wakeLockPreferred = true;
    await requestWakeLock();
    showToast(wakeLockSentinel ? '已开启屏幕常亮' : '常亮开启受限');
  }
});

// Foul modal events
el.btnFoul.addEventListener('click', openFoulModal);
el.foulPointsGrid.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-foul-pts]');
  if (!btn) return;
  foulDraft.points = Number(btn.dataset.foulPts);
  syncFoulModalUI();
});
el.foulRedsPills.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-foul-reds]');
  if (!btn || btn.disabled) return;
  foulDraft.redsPotted = Number(btn.dataset.foulReds);
  syncFoulModalUI();
});
el.foulKeepTurn.addEventListener('change', () => {
  foulDraft.keepTurn = el.foulKeepTurn.checked;
});
el.btnFoulConfirm.addEventListener('click', () => {
  const receiverIdx = 1 - state.activePlayer;
  commitState(applyFoul(state, foulDraft), { flashPlayer: receiverIdx });
  closeModal(el.modalFoul);
  showToast(`犯规：${state.players[receiverIdx].name} +${foulDraft.points} 分`);
});

// Frame modal events
el.btnFrameMenu.addEventListener('click', openFrameModal);
el.btnConcludeFrame.addEventListener('click', () => {
  const result = concludeFrame(state);
  if (result.needsTieWinner) {
    el.tieName0.textContent = `${state.players[0].name} 获胜`;
    el.tieName1.textContent = `${state.players[1].name} 获胜`;
    el.frameNormalActions.hidden = true;
    el.frameTiePicker.hidden = false;
    return;
  }
  commitState(result.state);
  closeModal(el.modalFrame);
  showToast('本局已结算，新局开始');
});
el.btnTieWin0.addEventListener('click', () => {
  const result = concludeFrame(state, 0);
  commitState(result.state);
  closeModal(el.modalFrame);
  showToast(`${state.players[0].name} 赢下本局`);
});
el.btnTieWin1.addEventListener('click', () => {
  const result = concludeFrame(state, 1);
  commitState(result.state);
  closeModal(el.modalFrame);
  showToast(`${state.players[1].name} 赢下本局`);
});
el.btnRestartFrame.addEventListener('click', () => {
  commitState(restartFrame(state));
  closeModal(el.modalFrame);
  showToast('已重开本局');
});

// Settings modal events
el.btnSettings.addEventListener('click', openSettingsModal);
el.settingsRedsPills.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-init-reds]');
  if (!btn) return;
  settingsDraftReds = Number(btn.dataset.initReds);
  syncSettingsRedsUI();
});
el.btnSettingsSave.addEventListener('click', () => {
  const next = updateSettings(state, {
    names: [el.inputP0Name.value, el.inputP1Name.value],
    initialReds: settingsDraftReds,
    handicaps: [el.inputP0Handicap.value, el.inputP1Handicap.value],
    resetCurrentFrame: el.settingsApplyReset.checked,
  });
  commitState(next);
  closeModal(el.modalSettings);
  showToast(el.settingsApplyReset.checked ? '已按新设置重开本局' : '设置已保存');
});
el.btnResetMatch.addEventListener('click', () => {
  closeModal(el.modalSettings);
  openModal(el.modalResetConfirm);
});
el.btnResetMatchConfirm.addEventListener('click', () => {
  commitState(resetMatch(state));
  closeModal(el.modalResetConfirm);
  showToast('新比赛已开始');
});

// Close modal buttons & backdrop click
document.querySelectorAll('[data-close-modal]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const modal = document.getElementById(btn.dataset.closeModal);
    if (modal) closeModal(modal);
  });
});
[el.modalFoul, el.modalFrame, el.modalSettings, el.modalResetConfirm].forEach((modal) => {
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal(modal);
  });
});

// Portrait guard
el.btnDismissPortrait.addEventListener('click', () => {
  portraitDismissed = true;
  el.portraitGuard.hidden = true;
});
window.addEventListener('resize', updateOrientationGuard);
window.addEventListener('orientationchange', updateOrientationGuard);

// Visibility re-acquire wake lock
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    requestWakeLock();
  }
});

// Register Service Worker for offline play
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // Offline cache is progressive enhancement; ignore registration failure in non-SW environments
    });
  });
}

// Initial render
render();
updateOrientationGuard();
requestWakeLock();
