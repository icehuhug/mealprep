'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, plain } = require('./harness');
const F = require('./fixtures');

describe('Calendar, Box Stock, Auto-Check & Carry-Over Cycle', () => {
  it('archive generates 14-day staggered red/white calendar with Sat/Sun/Mon-lunch flex slots and preserves yogurt/semiStock', async () => {
    // 2026-03-02 is Monday, 2026-03-15 is Sunday -> 10 default flex slots (2 Mon lunches + 2 Sat L/D + 2 Sun L/D)
    const app = await loadApp({
      today: '2026-03-02',
      storage: {
        meal_prep_pwa_v14: F.state({
          stock: { ...F.state().stock, yogurt: 9000, oats: 2000, noodles: 20, hotpot_base: 500 },
          semiStock: { semi_bbq_beef: 2, semi_beef_roll: 18, semi_boiled_lamb: 0 },
        }),
      },
    });
    try {
      const { APP, T } = app;
      const c = T.state.cycles[0];
      const d = T.calcCycle(c);
      assert.equal(T.getDefaultFlexSlots(c.start, c.end).length, 10);
      assert.equal(T.needsFlexSlotPick(c, d), false);

      APP.executeArchive(c.id, true);

      // Yogurt, noodles, hotpot_base, and semiStock are NOT deducted on archive
      assert.equal(T.state.stock.yogurt, 9000);
      assert.equal(T.state.stock.oats, 2000);
      assert.equal(T.state.stock.noodles, 20);
      assert.equal(T.state.stock.hotpot_base, 500);
      assert.equal(T.state.semiStock.semi_bbq_beef, 2);
      assert.equal(T.state.semiStock.semi_beef_roll, 18);

      // Box stock received all 18 newly cooked meals
      assert.deepEqual(plain(T.state.boxStock), {
        beef_braised: 5, beef_teriyaki: 4, chicken_taco: 6, shrimp_pepper: 3,
      });

      // Calendar has 14 days, every day has per-member yogurt breakfast for all 3 members
      const dates = Object.keys(T.state.calendar).sort();
      assert.equal(dates.length, 14);
      dates.forEach(iso => {
        assert.deepEqual(Object.keys(T.state.calendar[iso].breakfast).sort(), ['m1', 'm2', 'm3']);
        assert.equal(T.state.calendar[iso].breakfast.m1.kind, 'yogurt');
      });

      // Monday 2026-03-02 lunch is flex, dinner is box; Tuesday 2026-03-03 has 1 red + 1 white staggered!
      assert.equal(T.state.calendar['2026-03-02'].lunch.kind, 'flex');
      assert.equal(T.state.calendar['2026-03-02'].dinner.kind, 'box');
      const tue = T.state.calendar['2026-03-03'];
      assert.equal(tue.lunch.kind, 'box');
      assert.equal(tue.dinner.kind, 'box');
      const r1 = T.RECIPES.find(r => r.id === tue.lunch.id);
      const r2 = T.RECIPES.find(r => r.id === tue.dinner.id);
      assert.notEqual(r1.type, r2.type); // 1 red + 1 white!

      // Saturday 2026-03-07 & Sunday 2026-03-08 lunch+dinner are all flex
      ['2026-03-07', '2026-03-08'].forEach(iso => {
        assert.equal(T.state.calendar[iso].lunch.kind, 'flex');
        assert.equal(T.state.calendar[iso].dinner.kind, 'flex');
      });
    } finally { app.close(); }
  });

  it('prompts user to choose flex slots when flex count differs from default Sat/Sun/Mon-lunch count', async () => {
    const c = F.cycle({ flex: { flex_bbq: 1, flex_hotpot: 1, flex_noodle: 1, flex_lamb: 0, flex_eatout: 0 } }); // 3 flex vs 10 default
    const app = await loadApp({
      today: '2026-03-02',
      storage: { meal_prep_pwa_v14: F.state({ cycles: [c] }) },
    });
    try {
      const { APP, T } = app;
      APP.proceedArchive(c.id, true);
      assert.equal(T.ui.modal, 'archive_cal');
      assert.equal(T.ui.archCalDraft.flexSlots.length, 3); // pre-selected 3 default slots

      // Swap one slot manually
      const removed = T.ui.archCalDraft.flexSlots[0];
      APP.toggleArchFlexSlot(removed);
      assert.equal(T.ui.archCalDraft.flexSlots.length, 2);
      APP.toggleArchFlexSlot('2026-03-04:dinner'); // Wednesday dinner
      assert.equal(T.ui.archCalDraft.flexSlots.length, 3);

      APP.confirmArchiveCal();
      assert.equal(T.state.cycles[0].archived, true);
      assert.equal(T.state.calendar['2026-03-04'].dinner.kind, 'flex');
      assert.equal(T.state.calendar[removed.split(':')[0]][removed.split(':')[1]].kind, 'box');
    } finally { app.close(); }
  });

  it('checking off calendar meals deducts yogurt, boxStock, semiStock & flex extras, and unchecking restores them', async () => {
    const app = await loadApp({
      today: '2026-03-01', // 03-02 is tomorrow so not auto-checked before 23:00
      storage: {
        meal_prep_pwa_v14: F.state({
          stock: { ...F.state().stock, yogurt: 1000, oats: 200, chia: 100, blueberry: 200, cocoa: 50, hotpot_base: 500 },
          semiStock: { semi_bbq_beef: 2, semi_beef_roll: 10, semi_boiled_lamb: 0 },
          boxStock: { beef_braised: 3 },
          calendar: {
            '2026-03-02': {
              cycleId: 'c1',
              breakfast: { kind: 'yogurt', done: false, deducted: null },
              lunch: { kind: 'box', id: 'beef_braised', done: false, deducted: null },
              dinner: { kind: 'flex', id: 'flex_hotpot', done: false, deducted: null },
            },
          },
        }),
      },
    });
    try {
      const { APP, T } = app;

      // Check per-member breakfast yogurt: m1 alone deducts 200g yogurt & 30g oats (not 600g!)
      APP.toggleCalBreakfast('2026-03-02', 'm1');
      assert.equal(T.state.stock.yogurt, 800);
      assert.equal(T.state.stock.oats, 170);
      // Check m2 too -> deducts another 200g
      APP.toggleCalBreakfast('2026-03-02', 'm2');
      assert.equal(T.state.stock.yogurt, 600);
      // Edit m2 breakfast to skip (不吃) while checked -> restores only m2's 200g; m1 stays checked!
      APP.openCalMealModal('2026-03-02', 'breakfast', 'm2');
      APP.setCalDraftMeal('none:');
      APP.saveCalMeal();
      assert.equal(T.state.stock.yogurt, 800);
      assert.equal(T.state.calendar['2026-03-02'].breakfast.m2, undefined);
      assert.equal(T.state.calendar['2026-03-02'].breakfast.m1.done, true);
      // Uncheck m1 restores remaining 200g back to 1000g
      APP.toggleCalBreakfast('2026-03-02', 'm1');
      assert.equal(T.state.stock.yogurt, 1000);
      assert.equal(T.state.stock.oats, 200);

      // Check lunch box meal -> beef_braised 3 -> 2
      APP.toggleCalMeal('2026-03-02', 'lunch');
      assert.equal(T.state.boxStock.beef_braised, 2);

      // Check dinner flex_hotpot (3 members -> 3 rolls + 135g hotpot_base)
      APP.toggleCalMeal('2026-03-02', 'dinner');
      assert.equal(T.state.semiStock.semi_beef_roll, 7);
      assert.equal(T.state.stock.hotpot_base, 365);

      // Uncheck dinner -> restores both semiStock and hotpot_base
      APP.toggleCalMeal('2026-03-02', 'dinner');
      assert.equal(T.state.semiStock.semi_beef_roll, 10);
      assert.equal(T.state.stock.hotpot_base, 500);
    } finally { app.close(); }
  });

  it('auto-checks today & earlier before 23:00, allows editing checked meals with stock adjustment & shortage warning', async () => {
    const app = await loadApp({
      today: '2026-03-03', // before 23:00: 03-02 & 03-03 are auto-checked; 03-04 (tomorrow) stays unchecked!
      storage: {
        meal_prep_pwa_v14: F.state({
          stock: { ...F.state().stock, yogurt: 2000, oats: 500, chia: 100, blueberry: 500, cocoa: 100 },
          boxStock: { beef_braised: 2, chicken_taco: 1 },
          calendar: {
            '2026-03-02': {
              cycleId: 'c1',
              breakfast: { kind: 'yogurt', done: false, deducted: null },
              lunch: { kind: 'box', id: 'beef_braised', done: false, deducted: null },
              dinner: { kind: 'box', id: 'chicken_taco', done: false, deducted: null },
            },
            '2026-03-04': {
              cycleId: 'c1',
              breakfast: { kind: 'yogurt', done: false, deducted: null },
              lunch: { kind: 'box', id: 'beef_braised', done: false, deducted: null },
              dinner: null,
            },
          },
        }),
      },
    });
    try {
      const { APP, T } = app;
      // Past day 03-02 was auto-checked on boot (all 3 members' breakfasts + lunch + dinner); today 03-04 stays unchecked!
      assert.equal(T.state.calendar['2026-03-02'].breakfast.m1.done, true);
      assert.equal(T.state.calendar['2026-03-02'].breakfast.m2.done, true);
      assert.equal(T.state.calendar['2026-03-02'].breakfast.m3.done, true);
      assert.equal(T.state.calendar['2026-03-02'].lunch.done, true);
      assert.equal(T.state.calendar['2026-03-02'].dinner.done, true);
      assert.equal(T.state.calendar['2026-03-04'].lunch.done, false);
      assert.equal(T.state.boxStock.beef_braised, 1); // 2 - 1
      assert.equal(T.state.boxStock.chicken_taco, undefined); // 1 - 1 = 0 (deleted)
      assert.equal(T.state.stock.yogurt, 1400); // 2000 - 3*200

      // Edit past checked meal (03-02 lunch: beef_braised -> flex_eatout) restores +1 beef_braised!
      APP.openCalMealModal('2026-03-02', 'lunch');
      APP.setCalDraftMeal('flex:flex_eatout');
      APP.saveCalMeal();
      assert.equal(T.state.boxStock.beef_braised, 2);
      assert.equal(T.state.calendar['2026-03-02'].lunch.done, true);

      // Edit past checked meal to a box with 0 stock (shrimp_pepper) -> warns user!
      APP.openCalMealModal('2026-03-02', 'lunch');
      APP.setCalDraftMeal('box:shrimp_pepper');
      APP.saveCalMeal();
      assert.match(app.toast(), /库存不足/);

      // Uncheck past meal -> sets manualUncheck so autoCheckPastMeals won't re-check it
      APP.toggleCalMeal('2026-03-02', 'dinner');
      assert.equal(T.state.calendar['2026-03-02'].dinner.done, false);
      assert.equal(T.state.calendar['2026-03-02'].dinner.manualUncheck, true);
      assert.equal(T.state.boxStock.chicken_taco, 1);
      const re = T.autoCheckPastMeals();
      assert.equal(re.count, 0);
    } finally { app.close(); }
  });

  it('batch calendar edit swaps slots and enforces boxStock quantity validation on save', async () => {
    const app = await loadApp({
      today: '2026-03-01', // 03-02 is tomorrow (unchecked)
      storage: {
        meal_prep_pwa_v14: F.state({
          boxStock: { beef_braised: 1, chicken_taco: 1 },
          calendar: {
            '2026-03-02': {
              cycleId: 'c1',
              breakfast: {},
              lunch: { kind: 'box', id: 'beef_braised', done: false, deducted: null },
              dinner: { kind: 'box', id: 'chicken_taco', done: false, deducted: null },
            },
          },
        }),
      },
    });
    try {
      const { APP, T } = app;
      APP.startCalEdit();
      // Swap lunch and dinner -> valid!
      APP.clickSwapCalSlot('2026-03-02', 'lunch');
      APP.clickSwapCalSlot('2026-03-02', 'dinner');
      assert.equal(T.ui.calEdit.cal['2026-03-02'].lunch.id, 'chicken_taco');
      assert.equal(T.ui.calEdit.cal['2026-03-02'].dinner.id, 'beef_braised');

      // Try setting BOTH to beef_braised (stock is only 1) -> validation fails & blocks save!
      APP.setCalEditSlot('2026-03-02', 'lunch', 'box:beef_braised');
      const vBad = T.validateCalendarDraft(T.ui.calEdit.cal);
      assert.equal(vBad.ok, false);
      APP.saveCalEdit();
      assert.ok(T.ui.calEdit); // still in edit mode!
      assert.match(app.toast(), /校验未通过/);

      // Fix lunch back to chicken_taco -> save succeeds!
      APP.setCalEditSlot('2026-03-02', 'lunch', 'box:chicken_taco');
      APP.saveCalEdit();
      assert.equal(T.ui.calEdit, null);
      assert.equal(T.state.calendar['2026-03-02'].lunch.id, 'chicken_taco');
      assert.equal(T.state.calendar['2026-03-02'].dinner.id, 'beef_braised');
    } finally { app.close(); }
  });

  it('new cycle alerts leftover boxStock, carries them over, and randMenu keeps red:white balanced', async () => {
    // Leftover freezer boxes: 2 red (beef_braised) + 1 white (chicken_taco)
    const app = await loadApp({
      today: '2026-03-16',
      storage: {
        meal_prep_pwa_v14: F.state({
          boxStock: { beef_braised: 2, chicken_taco: 1 },
        }),
      },
    });
    try {
      const { APP, T } = app;
      APP.openModal('new');
      assert.match(app.text('modal-card'), /预计期初还有 3 顿盒饭结余/);
      assert.match(app.text('modal-card'), /卤牛肉 ×2顿/);
      assert.match(app.text('modal-card'), /Taco粉炸鸡 ×1顿/);

      APP.createNewCycle();
      const nc = T.state.cycles[0];
      assert.deepEqual(plain(nc.carryBoxes), { beef_braised: 2, chicken_taco: 1 });

      // randMenu for 14-day cycle targets 18 total boxes (9 red : 9 white) -> creates 7 new red + 8 new white!
      APP.randMenu();
      const d = T.calcCycle(nc);
      assert.equal(d.carryRedM, 2);
      assert.equal(d.carryWhiteM, 1);
      assert.equal(d.newRedM, 7);
      assert.equal(d.newWhiteM, 8);
      assert.equal(d.redM, 9);
      assert.equal(d.whiteM, 9);
      assert.equal(d.boxMealsTotal, 18);
      assert.equal(d.newBoxMeals, 15);
    } finally { app.close(); }
  });

  it('deducting from 0 stock goes negative across archive, cook, rice/veg batches, calendar, and persists across reload', async () => {
    const zeroed = {};
    F.ITEM_IDS.forEach(k => { zeroed[k] = 0; });
    const app = await loadApp({
      today: '2026-03-02',
      storage: {
        meal_prep_pwa_v14: F.state({
          stock: zeroed,
          semiStock: { semi_bbq_beef: 0, semi_beef_roll: 0, semi_boiled_lamb: 0 },
          boxStock: {},
        }),
      },
    });
    let persisted;
    try {
      const { APP, T } = app;
      const c = T.state.cycles[0];
      APP.openCycle(c.id);

      // Cook raw meat from 0 stock -> negative, uncheck restores to 0
      APP.openCookRawModal('shrimp_pepper');
      APP.setCookDraftQty(1080);
      APP.saveCookRaw();
      assert.equal(T.state.stock.shrimp, -1080);
      APP.uncheckCookRaw('shrimp_pepper');
      assert.equal(T.state.stock.shrimp, 0);

      // Rice pot from 0 stock -> -1500, uncheck -> 0
      APP.toggleCookStep('r1');
      assert.equal(T.state.stock.rice, -1500);
      APP.toggleCookStep('r1');
      assert.equal(T.state.stock.rice, 0);

      // Veg batch from 0 stock -> -1000, uncheck -> 0
      APP.toggleVegBatch(0);
      assert.equal(T.state.stock.veg_beans, -1000);
      APP.toggleVegBatch(0);
      assert.equal(T.state.stock.veg_beans, 0);

      // Archive from 0 stock -> chicken_thigh goes to -2160, rice goes to -3960
      APP.executeArchive(c.id, false);
      assert.equal(T.state.stock.chicken_thigh, -2160);
      assert.equal(T.state.stock.rice, -3960);

      // Calendar check-off from 0 stock: breakfast yogurt (-600 for 3 members), flex_hotpot (-3 rolls), missing box (-1)
      T.state.calendar['2026-03-02'].lunch = { kind: 'flex', id: 'flex_hotpot', done: false, deducted: null };
      T.state.calendar['2026-03-02'].dinner = { kind: 'box', id: 'lamb_cumin', done: false, deducted: null };
      ['m1', 'm2', 'm3'].forEach(mid => APP.toggleCalBreakfast('2026-03-02', mid));
      APP.toggleCalMeal('2026-03-02', 'lunch');
      APP.toggleCalMeal('2026-03-02', 'dinner');
      assert.equal(T.state.stock.yogurt, -600);
      assert.equal(T.state.semiStock.semi_beef_roll, -3);
      assert.equal(T.state.boxStock.lamb_cumin, -1);

      persisted = app.stored();
    } finally { app.close(); }

    // Reload from storage: negative stocks must persist (not clamped to 0)
    const app2 = await loadApp({ today: '2026-03-02', storage: { meal_prep_pwa_v14: persisted } });
    try {
      assert.equal(app2.T.state.stock.chicken_thigh, -2160);
      assert.equal(app2.T.state.stock.yogurt, -600);
      assert.equal(app2.T.state.semiStock.semi_beef_roll, -3);
      assert.equal(app2.T.state.boxStock.lamb_cumin, -1);
    } finally { app2.close(); }
  });

  it('single-meal calendar edit blocks scheduling boxes already allocated to other days so batch edit stays valid', async () => {
    const app = await loadApp({
      today: '2026-03-02',
      storage: { meal_prep_pwa_v14: F.state() },
    });
    try {
      const { APP, T } = app;
      const c = T.state.cycles[0];
      APP.executeArchive(c.id, true);
      APP.goHome();

      // Find an unchecked flex slot and an unchecked beef_braised slot
      const dates = Object.keys(T.state.calendar).sort();
      let flexSlot = null, braisedSlot = null;
      for (const iso of dates) {
        for (const sk of ['lunch', 'dinner']) {
          const e = T.state.calendar[iso][sk];
          if (!flexSlot && e && e.kind === 'flex') flexSlot = { iso, sk };
          if (!braisedSlot && e && e.kind === 'box' && e.id === 'beef_braised') braisedSlot = { iso, sk };
        }
      }
      assert.ok(flexSlot && braisedSlot);

      // All 5 beef_braised boxes are already scheduled -> trying to change flexSlot to beef_braised MUST be blocked!
      APP.openCalMealModal(flexSlot.iso, flexSlot.sk);
      APP.setCalDraftMeal('box:beef_braised');
      assert.match(app.text('modal-card'), /无法保存/);
      APP.saveCalMeal();
      assert.equal(T.state.calendar[flexSlot.iso][flexSlot.sk].kind, 'flex'); // unchanged!
      assert.match(app.toast(), /无未排库存/);

      // Opening batch edit mode immediately passes validation!
      APP.closeModal();
      APP.startCalEdit();
      assert.equal(T.validateCalendarDraft(T.ui.calEdit.cal).ok, true);
      APP.cancelCalEdit();

      // Free one beef_braised slot by changing it to flex_eatout -> now flexSlot CAN be changed to beef_braised!
      APP.openCalMealModal(braisedSlot.iso, braisedSlot.sk);
      APP.setCalDraftMeal('flex:flex_eatout');
      APP.saveCalMeal();
      assert.equal(T.state.calendar[braisedSlot.iso][braisedSlot.sk].id, 'flex_eatout');

      APP.openCalMealModal(flexSlot.iso, flexSlot.sk);
      APP.setCalDraftMeal('box:beef_braised');
      APP.saveCalMeal();
      assert.equal(T.state.calendar[flexSlot.iso][flexSlot.sk].id, 'beef_braised');

      // Batch edit validation still passes with zero errors!
      APP.startCalEdit();
      assert.equal(T.validateCalendarDraft(T.ui.calEdit.cal).ok, true);
    } finally { app.close(); }
  });

  it('auto-check before 23:00 checks today & earlier; at 23:00 checks tomorrow & earlier', async () => {
    const mkCal = () => ({
      '2026-03-03': {
        cycleId: 'c1',
        breakfast: { m1: { kind: 'yogurt', memberId: 'm1', name: '女A', done: false, deducted: null } },
        lunch: { kind: 'box', id: 'beef_braised', done: false, deducted: null },
        dinner: null,
      },
      '2026-03-04': {
        cycleId: 'c1',
        breakfast: { m1: { kind: 'yogurt', memberId: 'm1', name: '女A', done: false, deducted: null } },
        lunch: { kind: 'box', id: 'beef_braised', done: false, deducted: null },
        dinner: null,
      },
      '2026-03-05': {
        cycleId: 'c1',
        breakfast: { m1: { kind: 'yogurt', memberId: 'm1', name: '女A', done: false, deducted: null } },
        lunch: null,
        dinner: null,
      },
    });
    // At 22:59 on 03-03: today (03-03) IS auto-checked, tomorrow (03-04) is NOT yet auto-checked
    const app1 = await loadApp({
      today: '2026-03-03T22:59',
      storage: { meal_prep_pwa_v14: F.state({ boxStock: { beef_braised: 2 }, calendar: mkCal() }) },
    });
    try {
      assert.equal(app1.T.state.calendar['2026-03-03'].lunch.done, true);
      assert.equal(app1.T.state.calendar['2026-03-03'].breakfast.m1.done, true);
      assert.equal(app1.T.state.calendar['2026-03-04'].lunch.done, false);
      assert.equal(app1.T.state.calendar['2026-03-04'].breakfast.m1.done, false);
    } finally { app1.close(); }

    // At 23:00 on 03-03: BOTH today (03-03) and tomorrow (03-04) ARE auto-checked; 03-05 stays unchecked!
    const app2 = await loadApp({
      today: '2026-03-03T23:00',
      storage: { meal_prep_pwa_v14: F.state({ boxStock: { beef_braised: 2 }, calendar: mkCal() }) },
    });
    try {
      assert.equal(app2.T.state.calendar['2026-03-03'].lunch.done, true);
      assert.equal(app2.T.state.calendar['2026-03-04'].lunch.done, true);
      assert.equal(app2.T.state.calendar['2026-03-04'].breakfast.m1.done, true);
      assert.equal(app2.T.state.calendar['2026-03-05'].breakfast.m1.done, false);
      assert.equal(app2.T.state.boxStock.beef_braised, undefined);
    } finally { app2.close(); }
  });

  it('T1-T6: breakfast check/uncheck freezes deducted amount at check time and uses latest recipe on new check', async () => {
    const app = await loadApp({
      today: '2026-03-01',
      storage: {
        meal_prep_pwa_v14: F.state({
          stock: { ...F.state().stock, yogurt: 1000 },
          calendar: {
            '2026-03-02': {
              cycleId: 'c1',
              breakfast: { m1: { kind: 'yogurt', memberId: 'm1', name: '女A', done: false, deducted: null } },
              lunch: null, dinner: null,
            },
            '2026-03-03': {
              cycleId: 'c1',
              breakfast: { m1: { kind: 'yogurt', memberId: 'm1', name: '女A', done: false, deducted: null } },
              lunch: null, dinner: null,
            },
          },
        }),
      },
    });
    try {
      const { APP, T } = app;
      // T1: m1 yogurt recipe is 200g; stock is 1000g
      assert.equal(T.state.personnel[0].yogurt.yogurt, 200);
      // T2: Check Day 1 -> deducts 200g (1000 -> 800)
      APP.toggleCalBreakfast('2026-03-02', 'm1');
      assert.equal(T.state.stock.yogurt, 800);
      // T3: Change m1 yogurt recipe to 150g
      APP.setMemYog(0, 'yogurt', 150);
      assert.equal(T.state.personnel[0].yogurt.yogurt, 150);
      // T4: Check Day 2 -> deducts new recipe 150g (800 -> 650)
      APP.toggleCalBreakfast('2026-03-03', 'm1');
      assert.equal(T.state.stock.yogurt, 650);
      // T5: Uncheck Day 1 -> restores frozen original 200g (650 -> 850)!
      APP.toggleCalBreakfast('2026-03-02', 'm1');
      assert.equal(T.state.stock.yogurt, 850);
      // T6: Re-check Day 1 -> deducts current recipe 150g (850 -> 700)!
      APP.toggleCalBreakfast('2026-03-02', 'm1');
      assert.equal(T.state.stock.yogurt, 700);
    } finally { app.close(); }
  });

  it('future prep cycle subtracts scheduled pre-cycle calendar consumption from baseStock, semiStock & projected boxStock', async () => {
    // Today is 03-09; calendar has 2 unchecked future days (03-10, 03-11) before next cycle starts on 03-16
    const preCal = {
      '2026-03-10': {
        cycleId: 'c_old',
        breakfast: {
          m1: { kind: 'yogurt', memberId: 'm1', name: '女A', done: false, deducted: null },
          m2: { kind: 'yogurt', memberId: 'm2', name: '女B', done: false, deducted: null },
        }, // 400g yogurt
        lunch: { kind: 'box', id: 'beef_braised', done: false, deducted: null },
        dinner: { kind: 'flex', id: 'flex_hotpot', done: false, deducted: null }, // 3 rolls + 135g hotpot_base
      },
      '2026-03-11': {
        cycleId: 'c_old',
        breakfast: {
          m1: { kind: 'yogurt', memberId: 'm1', name: '女A', done: false, deducted: null },
        }, // 200g yogurt
        lunch: { kind: 'box', id: 'beef_braised', done: false, deducted: null },
        dinner: null,
      },
    };
    const nextCycle = F.cycle({ id: 'c_next', start: '2026-03-16', end: '2026-03-29' });
    const app = await loadApp({
      today: '2026-03-09',
      storage: {
        meal_prep_pwa_v14: F.state({
          stock: { ...F.state().stock, yogurt: 2000, hotpot_base: 500 },
          semiStock: { semi_bbq_beef: 1, semi_beef_roll: 10, semi_boiled_lamb: 0 },
          boxStock: { beef_braised: 3 },
          calendar: preCal,
          cycles: [nextCycle],
        }),
      },
    });
    try {
      const { T } = app;
      const d = T.calcCycle(T.state.cycles[0]);
      // Yogurt: 2000 current - 600 scheduled before 03-16 = 1400 baseStock!
      const yRow = d.allRows.find(r => r.id === 'yogurt');
      assert.equal(yRow.pendingPre, 600);
      assert.equal(yRow.baseStock, 1400);
      // Hotpot base: 500 current - 135 scheduled = 365 baseStock!
      const hRow = d.allRows.find(r => r.id === 'hotpot_base');
      assert.equal(hRow.pendingPre, 135);
      assert.equal(hRow.baseStock, 365);
      // Semi beef rolls: 10 current - 3 scheduled = 7 baseHave!
      const rollSemi = d.semiPlan.find(x => x.id === 'semi_beef_roll');
      assert.equal(rollSemi.pendingSemi, 3);
      assert.equal(rollSemi.baseHave, 7);
      // Projected boxStock on 03-16: 3 in freezer - 2 scheduled on 03-10/03-11 = 1 leftover!
      assert.equal(T.getBoxStockSummary('2026-03-16').total, 1);

      // When baseStock is negative (e.g. blueberry curStock = -720, pendingPre = 90 => baseStock = -810),
      // shortfall must be need - (-810) = 1260 + 810 = 2070 (suggest 2 bags of 2kg)!
      T.state.stock.blueberry = -720;
      const dNeg = T.calcCycle(T.state.cycles[0]);
      const bRow = dNeg.allRows.find(r => r.id === 'blueberry');
      assert.equal(bRow.need, 1260);
      assert.equal(bRow.pendingPre, 90);
      assert.equal(bRow.baseStock, -810);
      assert.equal(bRow.shortfall, 2070);
      assert.equal(bRow.suggestPacks, 2);
    } finally { app.close(); }
  });

  it('batch edit mode excludes past dates and locks already-checked slots on today', async () => {
    const app = await loadApp({
      today: '2026-03-04',
      storage: {
        meal_prep_pwa_v14: F.state({
          boxStock: { beef_braised: 2, chicken_taco: 1 },
          calendar: {
            '2026-03-02': {
              cycleId: 'c1', breakfast: {},
              lunch: { kind: 'box', id: 'beef_braised', done: true, deducted: { boxStock: { beef_braised: 1 } } },
              dinner: null,
            },
            '2026-03-04': {
              cycleId: 'c1',
              breakfast: { m1: { kind: 'yogurt', memberId: 'm1', name: '女A', done: true, deducted: {} } },
              lunch: { kind: 'box', id: 'beef_braised', done: true, deducted: { boxStock: { beef_braised: 1 } } },
              dinner: { kind: 'box', id: 'chicken_taco', done: false, manualUncheck: true, deducted: null },
            },
            '2026-03-05': {
              cycleId: 'c1', breakfast: {},
              lunch: { kind: 'box', id: 'beef_braised', done: false, deducted: null },
              dinner: null,
            },
          },
        }),
      },
    });
    try {
      const { APP, T } = app;
      APP.startCalEdit();
      // Only today (03-04) and future (03-05) are included; past 03-02 is excluded!
      assert.deepEqual(Object.keys(T.ui.calEdit.cal).sort(), ['2026-03-04', '2026-03-05']);
      // Already-checked lunch on 03-04 cannot be swapped or overwritten!
      APP.setCalEditSlot('2026-03-04', 'lunch', 'flex:flex_eatout');
      assert.equal(T.ui.calEdit.cal['2026-03-04'].lunch.id, 'beef_braised');
      APP.clickSwapCalSlot('2026-03-04', 'lunch');
      assert.equal(T.ui.calEdit.swap, null);
      // Unchecked dinner on 03-04 CAN swap with unchecked lunch on 03-05!
      APP.clickSwapCalSlot('2026-03-04', 'dinner');
      APP.clickSwapCalSlot('2026-03-05', 'lunch');
      APP.saveCalEdit();
      assert.equal(T.state.calendar['2026-03-04'].dinner.id, 'beef_braised');
      assert.equal(T.state.calendar['2026-03-05'].lunch.id, 'chicken_taco');
    } finally { app.close(); }
  });
});
