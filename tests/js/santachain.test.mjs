// Unit tests for web/js/santachain.js (Santa mode team kinematics):  node --test tests/js/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Team, PAIR_SPACING, ROPE_MIN, ROPE_MAX, wrap } from '../../web/js/santachain.js';

// fly the lead straight, then a hard right turn (bank ~35 deg at 35 m/s), checking the chain every frame
function fly(team, lead, secs, speed, turn, dt, onFrame) {
  for (let t = 0; t < secs; t += dt) {
    lead.heading = wrap(lead.heading + turn * dt);
    lead.roll = turn ? Math.atan(turn * speed / 9.81) : 0;
    lead.e += Math.sin(lead.heading) * speed * dt; lead.n += Math.cos(lead.heading) * speed * dt;
    team.step(dt, lead, speed, turn);
    onFrame?.(team.chainStats(), t);
  }
}

test('hard turn: the lead turns first, each pair later, the sleigh last; spacing stays in limits', () => {
  const team = new Team();
  const lead = { e: 0, n: 0, y: 300, heading: Math.PI / 2, roll: 0 };
  team.reset(lead.e, lead.n, lead.y, lead.heading);
  const h0 = lead.heading;
  const check = (st) => {
    for (const g of st.gaps) assert.ok(g > PAIR_SPACING * 0.8 && g < PAIR_SPACING * 1.1, `pair gap ${g.toFixed(2)} m out of limits`);
    assert.ok(st.rope >= ROPE_MIN - 1e-6 && st.rope <= ROPE_MAX + 1e-6, `rope ${st.rope}`);
    assert.ok(st.pairWidth > 1.2, `pair overlap ${st.pairWidth}`);
  };
  fly(team, lead, 3, 35, 0, 1 / 60, check);
  // straight: everyone points the same way
  for (const h of team.chainStats().headings) assert.ok(Math.abs(wrap(h - h0)) < 0.02, `straight heading ${h}`);
  // into a 0.6 rad/s right turn: each member (lead, 4 pairs, sleigh) passes 0.1 rad of turn later than the one ahead
  const when = new Array(6).fill(null);
  let maxSpread = 0;
  fly(team, lead, 1.5, 35, 0.6, 1 / 60, (st, t) => {
    check(st);
    const turned = st.headings.map((h) => wrap(h - h0));
    turned.forEach((x, i) => { if (when[i] === null && x > 0.1) when[i] = t; });
    maxSpread = Math.max(maxSpread, turned[0] - turned[5]);
  });
  for (let i = 1; i < 6; i++) assert.ok(when[i] !== null && when[i] > when[i - 1], `turn order ${when.map((x) => x?.toFixed(2))}`);
  assert.ok(maxSpread > 0.25, `lead and sleigh headings should differ in the turn (max ${maxSpread.toFixed(2)} rad)`);
  // keep turning for a full circle and back out straight: limits hold throughout
  fly(team, lead, 9.5, 35, 0.6, 1 / 60, check);
  fly(team, lead, 4, 35, 0, 1 / 60, check);
});

test('takeoff: lead leaves the ground first, the sleigh lifts last', () => {
  const team = new Team();
  const lead = { e: 0, n: 0, y: 200, heading: 0, roll: 0 };
  team.reset(lead.e, lead.n, lead.y, lead.heading);
  const ground = () => 200;
  let first = null;
  for (let t = 0; t < 4; t += 1 / 60) {
    lead.n += 30 / 60;
    if (t > 1) lead.y += 3 / 60;          // climbing at 3 m/s after 1 s
    team.step(1 / 60, lead, 30, 0, ground);
    const ys = [team.members[0].y, team.members[1].y, team.members[7].y, team.sleigh.y];
    if (t > 1.5 && t < 1.55) first = ys;
  }
  assert.ok(first[0] > first[1] && first[1] > first[2] && first[2] >= first[3], `lift order ${first}`);
  assert.equal(first[3], 200, 'sleigh still on the runway shortly after the lead lifts');
});

test('in a steady turn the pairs and the sleigh all sit on one arc', async () => {
  const { Team, SLEIGH_BACK } = await import('../../web/js/santachain.js');
  const T = new Team();
  const R = 120, w = 30 / R;              // 30 m/s on a 120 m circle centred at (0,0)
  let a = 0;
  const pos = () => ({ e: R * Math.sin(a), n: R * Math.cos(a), y: 300, roll: 0.3 });
  T.reset(pos().e, pos().n, 300, Math.PI / 2);
  for (let i = 0; i < 600; i++) { a += w / 60; T.step(1 / 60, pos(), 30, w); }
  const off = (p) => Math.abs(Math.hypot(p.e, p.n) - R);
  for (const m of T.members) assert.ok(off(m) < 0.8 + 0.01, `member ${m.row}/${m.side} ${off(m).toFixed(2)} m off the arc`);
  assert.ok(off(T.sleigh) < 0.2, `sleigh ${off(T.sleigh).toFixed(2)} m off the arc`);
  const d = Math.abs(Math.atan2(Math.sin(T.sleigh.heading - Math.atan2(Math.cos(Math.atan2(T.sleigh.e, T.sleigh.n)), -Math.sin(Math.atan2(T.sleigh.e, T.sleigh.n)))), Math.cos(T.sleigh.heading - Math.atan2(Math.cos(Math.atan2(T.sleigh.e, T.sleigh.n)), -Math.sin(Math.atan2(T.sleigh.e, T.sleigh.n))))));
  assert.ok(d < 0.05, `sleigh faces along the arc (off by ${d.toFixed(3)} rad)`);
});
