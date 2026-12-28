'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, plain } = require('./harness');

describe('state initialization & legacy migration', () => {
  it('cold start creates default state with 3 members and 14-day default cycle', async () => {
    const app = await loadApp({ today: '2026-03-02' });
    try {
      const st = plain(app.T.state);
      assert.equal(st.personnel.length, 3);
      assert.equal(st.cycles.length, 1);
      assert.equal(st.cycles[0].start, '2026-03-02');
      assert.equal(st.cycles[0].end, '2026-03-15');
      assert.equal(st.cycles[0].days, 14);
      assert.equal(st.cycles[0].yogurtDays, 14);
      assert.deepEqual(st.semiStock, { semi_bbq_beef: 0, semi_beef_roll: 0, semi_boiled_lamb: 0 });
      assert.ok(app.stored());
    } finally { app.close(); }
  });

  it('recovers from corrupted localStorage JSON', async () => {
    const app = await loadApp({
      today: '2026-03-02',
      storage: { meal_prep_pwa_v14: '{bad json' },
    });
    try {
      assert.equal(app.T.state.personnel.length, 3);
      assert.equal(app.T.state.cycles.length, 1);
    } finally { app.close(); }
  });

  it('migrates v13 legacy schema, item keys, personnel, snapshots, and isolates token', async () => {
    const legacy = {
      gist: { token: 'ghp_legacy_token_12345678901234567890', id: 'gist_old_1' },
      inv: { costco_beef: 800, chicken_breast: 500, daisho: 200, mayo: 100, unknown_key: 99 },
      pr: { costco_beef: 99.99 }, // should be ignored when migrating fromOld
      semi: { semi_bbq_slice: 3, semi_beef_roll: 2 },
      members: [
        { id: 'u1', name: '张三', rawRice: 100, rawMeat: 150, veg: 160, yogurtEnabled: false, yogurtBowl: { blueberries: 40 } },
      ],
      sessions: [{
        id: 'old_c1', start: '2026-02-01', end: '2026-02-07',
        sel: { beef_braised: 3, nonexistent_recipe: 5 },
        vegMap: { beef_braised: ['med_veg', 'green_beans', 'bogus'] },
        bought: { daisho: { qty: 1150, cost: 13 } },
        flex: { flex_dineout: 2, flex_bbq: 1 },
        vegOff: 0.5,
        archived: true,
        memberSnapshot: [{ id: 'u1', name: '快照人', cookedRice: 150, meat: 120, veg: 150 }],
        priceSnapshot: { beef: 19.5 },
      }],
    };
    const app = await loadApp({
      today: '2026-03-02',
      storage: { meal_prep_pwa_v13: legacy },
    });
    try {
      const { T } = app;
      // Token migrated to isolated keys and NOT stored in v14 state
      assert.deepEqual(plain(T.getGhAuth()), {
        token: 'ghp_legacy_token_12345678901234567890',
        id: 'gist_old_1',
        last: '',
      });
      const storedRaw = app.window.localStorage.getItem(T.STORAGE_KEY);
      assert.ok(!storedRaw.includes('ghp_legacy_token'));

      // Stock mapped (tracked items kept, untracked seasonings skipped), prices reset to defaults on fromOld migration
      assert.equal(T.state.stock.beef, 800);
      assert.equal(T.state.stock.chicken_thigh, 500);
      assert.equal(T.state.stock.teriyaki_sauce, undefined);
      assert.equal(T.state.stock.kewpie_half, undefined);
      assert.equal(T.state.prices.beef, T.ITEMS.beef.price);
      assert.deepEqual(plain(T.state.semiStock), { semi_bbq_beef: 3, semi_beef_roll: 2, semi_boiled_lamb: 0 });

      // Personnel normalized
      const m = plain(T.state.personnel[0]);
      assert.equal(m.name, '张三');
      assert.equal(m.cookedRice, Math.round(100 * T.RICE_RATIO));
      assert.equal(m.meat, 150);
      assert.equal(m.eatYogurt, false);
      assert.equal(m.yogurt.blueberry, 40);

      // Cycle normalized
      const c = plain(T.state.cycles[0]);
      assert.equal(c.id, 'old_c1');
      assert.equal(c.days, 7);
      assert.deepEqual(c.sel, { beef_braised: 3 });
      assert.deepEqual(c.vegMap.beef_braised, ['veg_med', 'veg_beans']);
      assert.equal(c.bought.teriyaki_sauce, undefined);
      assert.equal(c.flex.flex_eatout, 2);
      assert.equal(c.flex.flex_bbq, 1);
      assert.equal(c.vegOffsetKg, 0.5);
      assert.equal(c.snapshot.personnel[0].name, '快照人');
      assert.equal(c.snapshot.prices.beef, 19.5);
    } finally { app.close(); }
  });

  it('preserves custom prices when loading v14 state', async () => {
    const app = await loadApp({
      today: '2026-03-02',
      storage: { meal_prep_pwa_v14: { prices: { beef: 27.5 } } },
    });
    try {
      assert.equal(app.T.state.prices.beef, 27.5);
      assert.equal(app.T.state.prices.lamb, app.T.ITEMS.lamb.price);
    } finally { app.close(); }
  });
});
