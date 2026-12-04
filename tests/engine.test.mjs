import test from 'node:test';
import assert from 'node:assert/strict';
import {
  THEME_IDS,
  adjustReds,
  applyFoul,
  concludeFrame,
  createInitialState,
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
} from '../src/engine.js';

test('AC-01: 15/10/6红与让分开局初始化、连击得分与单杆/最高单杆计算', () => {
  const s15 = createInitialState({ initialReds: 15, handicaps: [0, 0] });
  assert.equal(getTableMetrics(s15).pointsRemaining, 147);
  assert.equal(s15.redsRemaining, 15);
  assert.equal(s15.players[0].score, 0);

  const s10 = createInitialState({ initialReds: 10, handicaps: [20, 0] });
  assert.equal(getTableMetrics(s10).pointsRemaining, 107);
  assert.equal(s10.players[0].score, 20);
  assert.equal(s10.players[0].currentBreak, 0);
  assert.equal(s10.players[0].highBreak, 0);

  let s6 = createInitialState({ initialReds: 6, handicaps: [0, 15] });
  assert.equal(getTableMetrics(s6).pointsRemaining, 75);
  assert.equal(s6.players[1].score, 15);
  assert.equal(s6.players[1].currentBreak, 0);
  assert.equal(s6.players[1].highBreak, 0);

  // P1 连续录入 红(1)+黑(7)+红(1)+蓝(5) = +14
  s6 = potBall(s6, 'red');
  s6 = potBall(s6, 'black');
  s6 = potBall(s6, 'red');
  s6 = potBall(s6, 'blue');

  assert.equal(s6.players[0].score, 14);
  assert.equal(s6.players[0].currentBreak, 14);
  assert.equal(s6.players[0].highBreak, 14);
  assert.equal(s6.redsRemaining, 4);
  assert.equal(s6.players[1].score, 15);
});

test('AC-02: 台面剩分（含最后一红补彩34分与清彩序列）、分差、延分边界与所需斯诺克数', () => {
  // 构造剩 1 红场景
  let s = createInitialState({ initialReds: 6 });
  for (let i = 0; i < 5; i += 1) {
    s = potBall(s, 'red');
  }
  assert.equal(s.redsRemaining, 1);
  assert.equal(getTableMetrics(s).pointsRemaining, 35); // 1*8 + 27

  // 打进最后一颗红球，未补彩前剩分为 34 (7 + 27)
  s = potBall(s, 'red');
  assert.equal(s.redsRemaining, 0);
  assert.equal(s.canPotFreeColorAfterLastRed, true);
  assert.equal(getTableMetrics(s).pointsRemaining, 34);

  // 补打黑球后进入清彩序列：27 -> 25 -> 22 -> 18 -> 13 -> 7 -> 0
  s = potBall(s, 'black');
  assert.equal(s.canPotFreeColorAfterLastRed, false);
  const expectedSequence = [
    ['yellow', 27, 25],
    ['green', 25, 22],
    ['brown', 22, 18],
    ['blue', 18, 13],
    ['pink', 13, 7],
    ['black', 7, 0],
  ];
  for (const [color, beforeRem, afterRem] of expectedSequence) {
    assert.equal(getTableMetrics(s).pointsRemaining, beforeRem, `before ${color}`);
    s = potBall(s, color);
    assert.equal(getTableMetrics(s).pointsRemaining, afterRem, `after ${color}`);
  }

  // 验证延分边界（diff == pointsRemaining 不算已超分）与超分 5 分（需 2 杆斯诺克）
  const tieLimit = createInitialState({ initialReds: 6, handicaps: [75, 0] });
  const mTie = getTableMetrics(tieLimit);
  assert.equal(mTie.pointsRemaining, 75);
  assert.equal(mTie.diff, 75);
  assert.equal(mTie.isSnookersRequired, false);
  assert.equal(mTie.snookersRequired, 0);

  const over5 = createInitialState({ initialReds: 6, handicaps: [80, 0] });
  const mOver5 = getTableMetrics(over5);
  assert.equal(mOver5.diff, 80);
  assert.equal(mOver5.isSnookersRequired, true);
  assert.equal(mOver5.snookersRequired, 2); // ceil((80-75)/4) = 2
  assert.equal(mOver5.leader, 0);

  // 超分 4 分刚好需 1 杆斯诺克
  const over4 = createInitialState({ initialReds: 6, handicaps: [79, 0] });
  assert.equal(getTableMetrics(over4).snookersRequired, 1);
});

test('AC-03: 清彩阶段红球误点保护、非目标彩球不锁死、目标推进与红球手调钳制', () => {
  let s = createInitialState({ initialReds: 6 });
  for (let i = 0; i < 6; i += 1) {
    s = potBall(s, 'red');
  }
  s = switchTurn(s); // 关闭补彩态进入清彩黄球
  assert.equal(getTableMetrics(s).targetColor, 'yellow');
  assert.equal(s.redsRemaining, 0);

  // 红球归零时点击红球被受护忽略
  const beforeScore = s.players[s.activePlayer].score;
  const historyLen = s.history.length;
  const afterRedClick = potBall(s, 'red');
  assert.equal(afterRedClick, s);
  assert.equal(afterRedClick.players[afterRedClick.activePlayer].score, beforeScore);
  assert.equal(afterRedClick.redsRemaining, 0);
  assert.equal(afterRedClick.history.length, historyLen);

  // 跳过黄球直接点黑球：不锁死正常 +7，且当前目标仍保持黄球
  s = potBall(s, 'black');
  assert.equal(s.players[s.activePlayer].score, beforeScore + 7);
  assert.equal(getTableMetrics(s).targetColor, 'yellow');

  // 命中当前目标黄球：+2 且目标推进至绿球
  s = potBall(s, 'yellow');
  assert.equal(s.players[s.activePlayer].score, beforeScore + 9);
  assert.equal(getTableMetrics(s).targetColor, 'green');

  // 红球手动微调 +/- 钳制在 0..initialReds
  let r = adjustReds(s, -1); // 0 - 1 仍为 0
  assert.equal(r.redsRemaining, 0);
  for (let i = 0; i < 10; i += 1) {
    r = adjustReds(r, 1);
  }
  assert.equal(r.redsRemaining, 6); // 钳制在 initialReds=6
});

test('AC-04: 犯规 +4/+5/+6/+7 给对手加分、扣红球、清当前单杆与切球权/保持击球方', () => {
  let s = createInitialState({ initialReds: 15 });
  // P1 先打到 8 分（红1+黑7），此时 redsRemaining=14, currentBreak=8
  s = potBall(s, 'red');
  s = potBall(s, 'black');
  assert.equal(s.activePlayer, 0);
  assert.equal(s.players[0].currentBreak, 8);
  assert.equal(s.redsRemaining, 14);

  // 犯规 +6 扣 1 红，默认切球权给 P2
  s = applyFoul(s, { points: 6, redsPotted: 1, keepTurn: false });
  assert.equal(s.players[1].score, 6);
  assert.equal(s.players[0].currentBreak, 0);
  assert.equal(s.redsRemaining, 13);
  assert.equal(s.activePlayer, 1);

  // P2 犯规 +4 并勾选保持击球方（keepTurn=true）
  s = applyFoul(s, { points: 4, redsPotted: 0, keepTurn: true });
  assert.equal(s.players[0].score, 12);
  assert.equal(s.activePlayer, 1);

  // 验证 +5 与 +7 罚分正确
  s = applyFoul(s, { points: 5, redsPotted: 0, keepTurn: false });
  assert.equal(s.players[0].score, 17);
  assert.equal(s.activePlayer, 0);
  s = applyFoul(s, { points: 7, redsPotted: 2, keepTurn: false });
  assert.equal(s.players[1].score, 13);
  assert.equal(s.redsRemaining, 11);
  assert.equal(s.activePlayer, 1);
});

test('AC-05: 自由球 +1 不扣红球不推进清彩，换人清当前单杆并切球权', () => {
  let s = createInitialState({ initialReds: 6 });
  s = potBall(s, 'red'); // reds=5, p0=1
  s = potFreeBall(s);
  assert.equal(s.players[0].score, 2);
  assert.equal(s.players[0].currentBreak, 2);
  assert.equal(s.players[0].highBreak, 2);
  assert.equal(s.redsRemaining, 5);

  // 换人：清空当前单杆并切换击球方
  s = switchTurn(s);
  assert.equal(s.activePlayer, 1);
  assert.equal(s.players[0].currentBreak, 0);
  assert.equal(s.players[0].highBreak, 2);

  // 清彩阶段打自由球也不推进清彩目标
  for (let i = 0; i < 5; i += 1) {
    s = potBall(s, 'red');
  }
  s = switchTurn(s); // 进入黄球清彩
  assert.equal(getTableMetrics(s).targetColor, 'yellow');
  s = potFreeBall(s);
  assert.equal(getTableMetrics(s).targetColor, 'yellow');
  assert.equal(s.redsRemaining, 0);
});

test('AC-06: 无限步撤销精准回退（含撤回结算本局）、空栈保护、重开本局与新比赛', () => {
  let s = createInitialState({ initialReds: 6, handicaps: [5, 0] });
  const initScore0 = s.players[0].score;
  s = potBall(s, 'red'); // p0=6, reds=5
  s = potBall(s, 'black'); // p0=13, reds=5
  s = applyFoul(s, { points: 4, redsPotted: 1, keepTurn: false }); // p1=4, reds=4, active=1

  const beforeConclude = s;
  const concluded = concludeFrame(s);
  assert.equal(concluded.needsTieWinner, false);
  s = concluded.state;
  assert.equal(s.players[0].frames, 1);
  assert.equal(s.players[0].score, 5); // 恢复让分
  assert.equal(s.players[1].score, 0);
  assert.equal(s.redsRemaining, 6);

  // 撤销结算本局 -> 精确回到结算前
  s = undo(s);
  assert.equal(s.players[0].frames, 0);
  assert.equal(s.players[0].score, beforeConclude.players[0].score);
  assert.equal(s.players[1].score, beforeConclude.players[1].score);
  assert.equal(s.redsRemaining, beforeConclude.redsRemaining);
  assert.equal(s.activePlayer, beforeConclude.activePlayer);

  // 继续撤销到空栈
  s = undo(s); // 撤犯规
  assert.equal(s.players[1].score, 0);
  assert.equal(s.redsRemaining, 5);
  s = undo(s); // 撤黑球
  assert.equal(s.players[0].score, 6);
  s = undo(s); // 撤红球 -> 回初始
  assert.equal(s.players[0].score, initScore0);
  assert.equal(s.redsRemaining, 6);
  assert.equal(s.history.length, 0);

  // 空栈再次撤销安全无异常无副作用
  const afterEmptyUndo = undo(s);
  assert.equal(afterEmptyUndo, s);

  // 平分结算应要求指定胜者；指定胜者后胜局+1
  const tie = createInitialState({ initialReds: 6 });
  assert.equal(concludeFrame(tie).needsTieWinner, true);
  let won = concludeFrame(tie, 1).state;
  assert.equal(won.players[1].frames, 1);

  // 重开本局不改胜局数
  won = potBall(won, 'red');
  won = restartFrame(won);
  assert.equal(won.players[1].frames, 1);
  assert.equal(won.players[0].score, 0);
  assert.equal(won.redsRemaining, 6);

  // 新比赛清零胜局数与台面
  const fresh = resetMatch(won);
  assert.equal(fresh.players[0].frames, 0);
  assert.equal(fresh.players[1].frames, 0);
  assert.equal(fresh.redsRemaining, 6);
});

test('AC-07 (unit): 序列化/反序列化完整保留昵称/胜局/比分/剩红/撤销栈/5套皮肤，损坏JSON安全回退', () => {
  let s = createInitialState({ initialReds: 10, handicaps: [10, 0], names: ['奥沙利文', '特鲁姆普'] });
  s = potBall(s, 'red');
  s = potBall(s, 'pink');
  s = concludeFrame(s).state;
  s = potBall(s, 'red');

  // 循环切换全部 5 套皮肤
  const visited = [s.theme];
  for (let i = 0; i < THEME_IDS.length; i += 1) {
    s = cycleTheme(s);
    visited.push(s.theme);
  }
  assert.equal(visited.length, 6);
  assert.deepEqual(visited.slice(0, 5), [...THEME_IDS]);
  assert.equal(visited[5], THEME_IDS[0]);

  // 切到第 4 套环意粉黑皮肤并序列化
  s = cycleTheme(cycleTheme(cycleTheme(s))); // bright-green -> light-fresh -> masters-teal -> giro-pink
  assert.equal(s.theme, 'giro-pink');

  const restored = deserializeState(serializeState(s));
  assert.equal(restored.theme, 'giro-pink');
  assert.equal(restored.players[0].name, '奥沙利文');
  assert.equal(restored.players[1].name, '特鲁姆普');
  assert.equal(restored.players[0].frames, 1);
  assert.equal(restored.players[0].score, 11);
  assert.equal(restored.redsRemaining, 9);
  assert.equal(restored.history.length, s.history.length);

  // 损坏 JSON 与非法结构均安全回退默认 15 红 + 默认皮肤
  for (const bad of ['{bad', '', 'null', '{"players":[]}', '123']) {
    const fb = deserializeState(bad);
    assert.equal(fb.config.initialReds, 15);
    assert.equal(fb.redsRemaining, 15);
    assert.equal(fb.theme, THEME_IDS[0]);
    assert.equal(fb.players[0].score, 0);
  }
});

test('updateSettings 支持改名、改局制与可选重开本局', () => {
  let s = createInitialState({ initialReds: 15 });
  s = updateSettings(s, {
    names: ['阿鲁', '丁俊晖'],
    initialReds: 6,
    handicaps: [10, 0],
    resetCurrentFrame: true,
  });
  assert.equal(s.players[0].name, '阿鲁');
  assert.equal(s.players[1].name, '丁俊晖');
  assert.equal(s.config.initialReds, 6);
  assert.equal(s.redsRemaining, 6);
  assert.equal(s.players[0].score, 10);
});
