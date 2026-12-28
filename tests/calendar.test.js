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

      // Yogurt and semiStock are NOT deducted on archive; untracked noodles/hotpot_base are omitted from stock
      assert.equal(T.state.stock.yogurt, 9000);
      assert.equal(T.state.stock.oats, 2000);
      assert.equal(T.state.stock.noodles, undefined);
      assert.equal(T.state.stock.hotpot_base, undefined);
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

      // Check dinner flex_hotpot (3 members -> 3 rolls; hotpot_base is untracked)
      APP.toggleCalMeal('2026-03-02', 'dinner');
      assert.equal(T.state.semiStock.semi_beef_roll, 7);
      assert.equal(T.state.stock.hotpot_base, undefined);

      // Uncheck dinner -> restores semiStock
      APP.toggleCalMeal('2026-03-02', 'dinner');
      assert.equal(T.state.semiStock.semi_beef_roll, 10);
      assert.equal(T.state.stock.hotpot_base, undefined);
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
      // Hotpot base is untracked so not in allRows
      assert.equal(d.allRows.find(r => r.id === 'hotpot_base'), undefined);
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

  it('computes and renders per-person daily estimated nutrition (kcal, protein, fat, carbs, sodium) with meal breakdown', async () => {
    const app = await loadApp({
      today: '2026-03-01',
      storage: {
        meal_prep_pwa_v14: F.state({
          boxStock: { beef_braised: 2, chicken_taco: 2 },
          calendar: {
            '2026-03-02': {
              cycleId: 'c_fix',
              breakfast: {
                m1: { kind: 'yogurt', memberId: 'm1', name: '女A', done: false, deducted: null },
                // m2 skips breakfast -> lower daily total than m1!
                m3: { kind: 'yogurt', memberId: 'm3', name: '男A', done: false, deducted: null },
              },
              lunch: { kind: 'box', id: 'beef_braised', done: false, deducted: null },
              dinner: { kind: 'box', id: 'chicken_taco', done: false, deducted: null },
            },
          },
        }),
      },
    });
    try {
      const { APP, T, document } = app;
      const day = T.state.calendar['2026-03-02'];
      const nutr = T.calcDayNutrition(day);

      assert.equal(nutr.members.length, 3);
      assert.equal(nutr.eatoutCount, 0);
      assert.equal(nutr.hasFlex, false);

      const [m1, m2, m3] = nutr.members;
      // Breakfast yogurt: 307 kcal, 24g P, 6g F, 37g C, 66mg Na
      assert.deepEqual(plain(m1.meals.breakfast.mac), { kcal: 307, p: 24, c: 37, f: 6, na: 66 });
      assert.deepEqual(plain(m2.meals.breakfast.mac), { kcal: 0, p: 0, c: 0, f: 0, na: 0 });
      // Lunch beef_braised (女A/女B): matches engine.test.js (467 kcal, 33g P) + sodium > 500
      assert.equal(m1.meals.lunch.mac.kcal, 467);
      assert.equal(m1.meals.lunch.mac.p, 33);
      assert.equal(m3.meals.lunch.mac.kcal, 626);
      assert.ok(m1.meals.lunch.mac.na > 500);

      // Total equals exact sum of breakfast + lunch + dinner
      assert.equal(m1.total.kcal, m1.meals.breakfast.mac.kcal + m1.meals.lunch.mac.kcal + m1.meals.dinner.mac.kcal);
      assert.equal(m1.total.p, m1.meals.breakfast.mac.p + m1.meals.lunch.mac.p + m1.meals.dinner.mac.p);
      assert.equal(m1.total.f, m1.meals.breakfast.mac.f + m1.meals.lunch.mac.f + m1.meals.dinner.mac.f);
      assert.equal(m1.total.c, m1.meals.breakfast.mac.c + m1.meals.lunch.mac.c + m1.meals.dinner.mac.c);
      assert.equal(m1.total.na, m1.meals.breakfast.mac.na + m1.meals.lunch.mac.na + m1.meals.dinner.mac.na);

      // m2 skipped breakfast so m1 - m2 === yogurt bowl exactly
      assert.equal(m1.total.kcal - m2.total.kcal, 307);
      assert.equal(m1.total.na - m2.total.na, 66);
      // m3 eats more rice & veg so higher kcal/carbs/sodium than m1
      assert.ok(m3.total.kcal > m1.total.kcal);
      assert.ok(m3.total.c > m1.total.c);
      assert.ok(m3.total.na > m1.total.na);

      // Rendered calendar card shows nutrition table with all 5 nutrients & all 3 members
      const card = document.getElementById('cal-day-2026-03-02');
      assert.ok(card);
      const txt = card.textContent;
      assert.match(txt, /预计每日摄入/);
      assert.match(txt, /卡路里/);
      assert.match(txt, /蛋白/);
      assert.match(txt, /脂肪/);
      assert.match(txt, /碳水/);
      assert.match(txt, /钠/);
      assert.match(txt, new RegExp(`${m1.total.kcal}kcal`));
      assert.match(txt, new RegExp(`${m1.total.na}mg`));
      assert.equal(card.querySelectorAll('.cal-nutr-sub').length, 0);

      // Expanding meal breakdown shows 早/午/晚 rows for all 3 members (9 rows)
      APP.toggleCalNutrDetail('2026-03-02');
      const cardExp = document.getElementById('cal-day-2026-03-02');
      assert.equal(cardExp.querySelectorAll('.cal-nutr-sub').length, 9);
      assert.match(cardExp.textContent, /早·酸奶碗/);
      assert.match(cardExp.textContent, /早·不吃/);
      assert.match(cardExp.textContent, /午·卤牛肉/);
      assert.match(cardExp.textContent, /晚·Taco粉炸鸡/);

      // Collapsing hides breakdown again
      APP.toggleCalNutrDetail('2026-03-02');
      assert.equal(document.getElementById('cal-day-2026-03-02').querySelectorAll('.cal-nutr-sub').length, 0);
    } finally { app.close(); }
  });

  it('handles flex meals (noodles per-pack, hotpot high-sodium warning, bbq split, eatout notice) & live batch-edit updates', async () => {
    const app = await loadApp({
      today: '2026-03-01',
      storage: {
        meal_prep_pwa_v14: F.state({
          calendar: {
            '2026-03-07': {
              cycleId: 'c_fix',
              breakfast: {},
              lunch: { kind: 'flex', id: 'flex_hotpot', done: false, deducted: null },
              dinner: { kind: 'flex', id: 'flex_noodle', done: false, deducted: null },
            },
            '2026-03-08': {
              cycleId: 'c_fix',
              breakfast: { m1: { kind: 'yogurt', memberId: 'm1', name: '女A', done: false, deducted: null } },
              lunch: { kind: 'flex', id: 'flex_bbq', done: false, deducted: null },
              dinner: { kind: 'flex', id: 'flex_eatout', done: false, deducted: null },
            },
            '2026-03-09': {
              cycleId: 'c_fix',
              breakfast: {},
              lunch: { kind: 'box', id: 'beef_curry', done: false, deducted: null },
              dinner: { kind: 'box', id: 'chicken_curry', done: false, deducted: null },
            },
          },
        }),
      },
    });
    try {
      const { APP, T, document } = app;

      // Noodles (120g-class pack / Buldak average, no soup: ~55% sodium) + 100g beef roll = 622 kcal, 1375mg Na
      const noodleMac = T.calcFlexMacrosForMember('flex_noodle', 3).mac;
      assert.deepEqual(plain(noodleMac), { kcal: 622, p: 31, c: 65, f: 25, na: 1375 });

      // Hotpot (no soup: 40% of 45g base + extras) + Noodle day = 954 + 1375 = 2329mg Na -> .na-high!
      const satNutr = T.calcDayNutrition(T.state.calendar['2026-03-07']);
      assert.equal(satNutr.hasFlex, true);
      assert.equal(satNutr.eatoutCount, 0);
      assert.equal(satNutr.members[0].total.na, 954 + 1375);

      // Double-curry day exceeds 2300mg Na -> flagged with .na-high!
      const monCard = document.getElementById('cal-day-2026-03-09');
      assert.equal(monCard.querySelectorAll('td.na-high').length, 3);

      // BBQ splits 500g beef across 3 members + oil/dipping sauces; eatout is excluded and flagged with 不含1顿外出
      const sunNutr = T.calcDayNutrition(T.state.calendar['2026-03-08']);
      assert.equal(sunNutr.eatoutCount, 1);
      assert.equal(sunNutr.hasFlex, true);
      assert.equal(sunNutr.members[0].meals.dinner.unknown, true);
      const bbqMac = T.calcFlexMacrosForMember('flex_bbq', 3).mac;
      assert.equal(bbqMac.kcal, 387); // 500/3 * 143 / 100 (238.3) + 149 (oil + sauces)
      assert.equal(sunNutr.members[0].total.kcal, 307 + 387); // yogurt + bbq (eatout excluded)
      assert.equal(sunNutr.members[1].total.kcal, 387); // no yogurt + bbq
      assert.match(document.getElementById('cal-day-2026-03-08').textContent, /不含1顿外出/);

      // Batch edit mode live-updates nutrition when toggling breakfast
      APP.startCalEdit();
      const beforeTxt = app.text();
      assert.match(beforeTxt, /694kcal/); // m1 on 03-08
      APP.toggleCalEditBreakfast('2026-03-08', 'm1');
      assert.doesNotMatch(app.text(), /694kcal/);
      APP.cancelCalEdit();
    } finally { app.close(); }
  });

  it('respects cycle vegUmami=false and cookRaw scaling in daily box nutrition', async () => {
    const cNoMsg = F.cycle({
      id: 'c_nomsg',
      vegUmami: false,
      sel: { chicken_taco: 2 },
      cookRaw: { chicken_taco: { used: 1080, deducted: 1080 } }, // planned = 3*120*2 = 720g -> rawScale = 1.5x
    });
    const app = await loadApp({
      today: '2026-03-01',
      storage: {
        meal_prep_pwa_v14: F.state({
          cycles: [cNoMsg],
          calendar: {
            '2026-03-02': {
              cycleId: 'c_nomsg',
              breakfast: {},
              lunch: { kind: 'box', id: 'chicken_taco', done: false, deducted: null },
              dinner: null,
            },
          },
        }),
      },
    });
    try {
      const { T } = app;
      const d = T.calcCycle(cNoMsg);
      const tacoGroup0 = d.selectedRecipes.find(r => r.id === 'chicken_taco').groupDetails[0];
      const dayNutr = T.calcDayNutrition(T.state.calendar['2026-03-02']);

      // Calendar daily box nutrition matches Pack tab's groupDetails 100% identically!
      assert.equal(dayNutr.members[0].total.kcal, tacoGroup0.kcal);
      assert.equal(dayNutr.members[0].total.p, tacoGroup0.p);
      assert.equal(dayNutr.members[0].total.f, tacoGroup0.f);
      assert.equal(dayNutr.members[0].total.c, tacoGroup0.c);
      assert.equal(dayNutr.members[0].total.na, tacoGroup0.na);

      // Enabling vegUmami adds 25mg Na per 100g of frozen broccoli+beans (150g -> +37.5mg Na, rounded diff 37mg)
      T.state.cycles[0].vegUmami = true;
      const dayNutrMsg = T.calcDayNutrition(T.state.calendar['2026-03-02']);
      assert.equal(dayNutrMsg.members[0].total.na - dayNutr.members[0].total.na, 37);
    } finally { app.close(); }
  });

  it('shows live per-box nutrition on Menu tab when toggling vegs, displays read-only vegs on Calendar, and computes updated flex extras', async () => {
    const app = await loadApp({
      today: '2026-03-01',
      storage: {
        meal_prep_pwa_v14: F.state({
          boxStock: { beef_braised: 2 },
          calendar: {
            '2026-03-02': {
              cycleId: 'c_fix',
              breakfast: {},
              lunch: { kind: 'box', id: 'beef_braised', vegs: ['veg_med'], done: false, deducted: null },
              dinner: null,
            },
          },
        }),
      },
    });
    try {
      const { APP, T, document } = app;
      // Calendar displays the box's packed vegetables (read-only; edit modal has no veg picker)
      const card0 = document.getElementById('cal-day-2026-03-02');
      assert.match(card0.textContent, /配菜：地中海烤蔬/);
      APP.openCalMealModal('2026-03-02', 'lunch');
      assert.doesNotMatch(document.getElementById('modal-card').textContent, /本盒配菜/);
      APP.closeModal();

      // On Menu tab (备餐选菜), toggling vegs updates the live per-box nutrition preview immediately
      const c = T.state.cycles[0];
      APP.openCycle(c.id);
      assert.match(app.text(), /467kcal/); // beef_braised with veg_med + veg_broccoli
      // Switch beef_braised vegs to veg_beans only (lower kcal, higher sodium)
      APP.toggleVeg('beef_braised', 'veg_beans');
      APP.toggleVeg('beef_braised', 'veg_med');
      APP.toggleVeg('beef_braised', 'veg_broccoli');
      const dAfter = T.calcCycle(T.state.cycles[0]);
      const brAfter = dAfter.selectedRecipes.find(r => r.id === 'beef_braised').groupDetails[0];
      assert.ok(brAfter.kcal < 467);
      assert.match(app.text(), new RegExp(`${brAfter.kcal}kcal`));
      assert.match(app.text(), new RegExp(`钠${brAfter.na}mg`));

      // Verify updated flex_hotpot (no-soup 40% base + dry sweet potato noodles, tofu skin, crab sticks, chrysanthemum greens)
      // and flex_lamb (includes 90g dry rice noodles)
      const hp = T.calcFlexMacrosForMember('flex_hotpot', 3).mac;
      assert.equal(hp.kcal, 626);
      assert.equal(hp.c, 73);
      assert.equal(hp.na, 954);
      const lb = T.calcFlexMacrosForMember('flex_lamb', 3).mac;
      assert.equal(lb.kcal, 485);
      assert.equal(lb.c, 76);
    } finally { app.close(); }
  });

  it('tracks distinct box batches across cycles (different vegs & rice), schedules FIFO, computes per-batch nutrition, and restores cleanly on uncheck/unarchive', async () => {
    const per150 = [
      { id: 'm1', name: '女A', cookedRice: 150, meat: 120, veg: 150, eatYogurt: false, yogurt: F.YOG },
      { id: 'm3', name: '男A', cookedRice: 210, meat: 120, veg: 180, eatYogurt: false, yogurt: F.YOG },
    ];
    const c1 = F.cycle({
      id: 'c_old', start: '2026-03-02', end: '2026-03-02', days: 1,
      sel: { beef_braised: 2 },
      vegMap: { beef_braised: ['veg_med', 'veg_broccoli'] },
      flex: { flex_bbq: 0, flex_hotpot: 0, flex_noodle: 0, flex_lamb: 0, flex_eatout: 0 },
    });
    const app = await loadApp({
      today: '2026-03-01',
      storage: { meal_prep_pwa_v14: F.state({ personnel: per150, cycles: [c1] }) },
    });
    try {
      const { APP, T, document } = app;
      // Archive Cycle 1: adds 2 beef_braised (地中海+西蓝花, 女A米150g)
      APP.executeArchive('c_old', true);
      assert.equal(T.state.boxBatches.length, 1);
      assert.equal(T.state.boxBatches[0].cnt, 2);
      assert.equal(T.state.boxBatches[0].portions.m1.cookedRice, 150);

      // Eat lunch on 03-02 (1 consumed) and change dinner to eatout -> 1 leftover old batch remains!
      APP.toggleCalMeal('2026-03-02', 'lunch');
      APP.openCalMealModal('2026-03-02', 'dinner');
      APP.setCalDraftMeal('flex:flex_eatout');
      APP.saveCalMeal();
      assert.equal(T.state.boxStock.beef_braised, 1);
      assert.equal(T.state.boxBatches.length, 1);
      assert.equal(T.state.boxBatches[0].cnt, 1);
      const oldBatchId = T.state.boxBatches[0].id;

      // Update 女A rice from 150g -> 200g, create Cycle 2 carrying over 1 old box + cooking 2 new beef_braised (地中海+四季豆)
      APP.setMemField(0, 'cookedRice', 200);
      const c2 = T.createCycleObj(
        '2026-03-09', '2026-03-10',
        { beef_braised: 2 },
        { beef_braised: ['veg_med', 'veg_beans'] },
        { flex_eatout: 1 },
        { beef_braised: 1 }
      );
      c2.id = 'c_new';
      T.state.cycles.unshift(c2);
      APP.executeArchive('c_new', true, ['2026-03-10:dinner']);

      // Inventory now holds 2 distinct batches of beef_braised (total = 3): old 3/2 (cnt 1) + new 3/9 (cnt 2)
      assert.equal(T.state.boxStock.beef_braised, 3);
      const bList = T.state.boxBatches.filter(b => b.rid === 'beef_braised');
      assert.equal(bList.length, 2);
      assert.equal(bList[0].createdAt, '2026-03-02');
      assert.equal(bList[0].cnt, 1);
      assert.equal(bList[0].portions.m1.cookedRice, 150);
      assert.equal(bList[1].createdAt, '2026-03-09');
      assert.equal(bList[1].cnt, 2);
      assert.equal(bList[1].portions.m1.cookedRice, 200);

      // Inventory modal displays both batches with vegs, date & rice portions
      APP.openModal('inv');
      const invTxt = document.getElementById('modal-card').textContent;
      assert.match(invTxt, /3\/2批/);
      assert.match(invTxt, /3\/9批/);
      assert.match(invTxt, /地中海烤蔬\+西蓝花/);
      assert.match(invTxt, /地中海烤蔬\+四季豆/);
      assert.match(invTxt, /米150g/);
      assert.match(invTxt, /米200g/);
      APP.closeModal();

      // FIFO check: 03-09 lunch gets the OLD batch (150g rice, veg_med+veg_broccoli); 03-09 dinner & 03-10 lunch get NEW batch!
      const slotOld = T.state.calendar['2026-03-09'].lunch;
      const slotNew = T.state.calendar['2026-03-09'].dinner;
      const slotNew2 = T.state.calendar['2026-03-10'].lunch;
      assert.equal(slotOld.batchId, oldBatchId);
      assert.deepEqual(plain(slotOld.vegs), ['veg_med', 'veg_broccoli']);
      assert.equal(slotOld.boxSpec.portions.m1.cookedRice, 150);
      assert.deepEqual(plain(slotNew.vegs), ['veg_med', 'veg_beans']);
      assert.equal(slotNew.boxSpec.portions.m1.cookedRice, 200);
      assert.equal(slotNew2.boxSpec.portions.m1.cookedRice, 200);

      // Calendar card shows diff badge on 03-09 for the old batch (女A米150g)
      assert.match(document.getElementById('cal-day-2026-03-09').textContent, /3\/2批 · 女A米150g/);

      // Nutrition uses each slot's exact batch snapshot: 03-09 lunch (150g rice) < 03-09 dinner (200g rice) for 女A!
      const d09 = T.calcDayNutrition(T.state.calendar['2026-03-09']);
      const m1Old = d09.members[0].meals.lunch.mac;
      const m1New = d09.members[0].meals.dinner.mac;
      assert.ok(m1New.kcal > m1Old.kcal + 70); // +50g cooked rice ≈ +24g raw rice ≈ +85 kcal
      assert.ok(m1New.c > m1Old.c + 15);

      // Checking off 03-09 lunch deducts ONLY the old batch (removing it), leaving new batch cnt=2
      APP.toggleCalMeal('2026-03-09', 'lunch');
      assert.equal(T.state.boxBatches.length, 1);
      assert.equal(T.state.boxBatches[0].createdAt, '2026-03-09');
      assert.equal(T.state.boxBatches[0].cnt, 2);

      // Unchecking 03-09 lunch restores the old batch with its original 150g rice & veg_med+veg_broccoli!
      APP.toggleCalMeal('2026-03-09', 'lunch');
      assert.equal(T.state.boxBatches.length, 2);
      assert.equal(T.state.boxBatches[0].createdAt, '2026-03-02');
      assert.equal(T.state.boxBatches[0].portions.m1.cookedRice, 150);

      // Unarchiving Cycle 2 removes only Cycle 2's batch (cnt=2), preserving Cycle 1's leftover batch (cnt=1)!
      APP.executeUnarchive('c_new');
      assert.equal(T.state.boxStock.beef_braised, 1);
      assert.equal(T.state.boxBatches.length, 1);
      assert.equal(T.state.boxBatches[0].createdAt, '2026-03-02');
      assert.equal(T.state.boxBatches[0].portions.m1.cookedRice, 150);
    } finally { app.close(); }
  });

  it('auto-merges identical-spec batches and backfills legacy boxStock from archived cycle on load', async () => {
    const archCyc = F.cycle({
      id: 'c_arch', start: '2026-03-02', end: '2026-03-03', days: 2,
      archived: true,
      sel: { beef_braised: 3 },
      vegMap: { beef_braised: ['veg_med', 'veg_beans'] },
      snapshot: {
        personnel: [
          { id: 'm1', name: '女A', cookedRice: 150, meat: 120, veg: 150, eatYogurt: false, yogurt: F.YOG },
        ],
        prices: { ...F.PRICES },
      },
    });
    const app = await loadApp({
      today: '2026-03-05',
      storage: {
        meal_prep_pwa_v14: F.state({
          personnel: [{ id: 'm1', name: '女A', cookedRice: 150, meat: 120, veg: 150, eatYogurt: false, yogurt: F.YOG }],
          boxStock: { beef_braised: 1 }, // legacy state without boxBatches!
          cycles: [archCyc],
        }),
      },
    });
    try {
      const { APP, T } = app;
      // Backfilled from archived cycle's vegMap & snapshot!
      assert.equal(T.state.boxBatches.length, 1);
      assert.deepEqual(plain(T.state.boxBatches[0].vegs), ['veg_med', 'veg_beans']);
      assert.equal(T.state.boxBatches[0].portions.m1.cookedRice, 150);

      // Archiving another cycle with IDENTICAL vegs & portions auto-merges into 1 batch (no duplicate rows)
      const c2 = T.createCycleObj(
        '2026-03-06', '2026-03-07',
        { beef_braised: 2 },
        { beef_braised: ['veg_med', 'veg_beans'] },
        { flex_eatout: 1 },
        { beef_braised: 1 }
      );
      T.state.cycles.unshift(c2);
      APP.executeArchive(c2.id, true, ['2026-03-07:dinner']);
      assert.equal(T.state.boxBatches.length, 1);
      assert.equal(T.state.boxBatches[0].cnt, 3);

      // Editing batch count via setBoxBatchCnt syncs boxStock and removes batch at 0
      APP.setBoxBatchCnt(T.state.boxBatches[0].id, 2);
      assert.equal(T.state.boxStock.beef_braised, 2);
      APP.setBoxBatchCnt(T.state.boxBatches[0].id, 0);
      assert.equal(T.state.boxBatches.length, 0);
      assert.equal(T.state.boxStock.beef_braised, undefined);
    } finally { app.close(); }
  });

  it('per-member split lunch & dinner: UI toggle, per-member check/uncheck stock deduction, nutrition & partial eatout', async () => {
    const baseState = F.state({
      semiStock: { semi_bbq_beef: 2, semi_beef_roll: 10, semi_boiled_lamb: 2 },
      boxStock: { beef_braised: 2 },
      calendar: {
        '2026-03-05': {
          cycleId: 'c1',
          breakfast: {
            m1: { kind: 'yogurt', memberId: 'm1', name: '女A', done: false, deducted: null },
            m2: { kind: 'yogurt', memberId: 'm2', name: '女B', done: false, deducted: null },
            m3: { kind: 'yogurt', memberId: 'm3', name: '男A', done: false, deducted: null },
          },
          lunch: { kind: 'flex', id: 'flex_noodle', done: false, deducted: null },
          dinner: { kind: 'box', id: 'beef_braised', done: false, deducted: null },
        },
      },
    });
    const app = await loadApp({
      today: '2026-03-04',
      storage: { meal_prep_pwa_v14: baseState },
    });
    try {
      const { APP, T, text } = app;

      // Open lunch edit modal, switch to 'split': pre-fills all 3 members with current flex_noodle
      APP.openCalMealModal('2026-03-05', 'lunch');
      assert.equal(T.ui.calDraft.mode, 'all');
      APP.setCalDraftMode('split');
      assert.equal(T.ui.calDraft.mode, 'split');
      assert.equal(T.ui.calDraft.byMember.m1, 'flex:flex_noodle');
      assert.equal(T.ui.calDraft.byMember.m2, 'flex:flex_noodle');
      assert.equal(T.ui.calDraft.byMember.m3, 'flex:flex_noodle');

      // Split dropdown excludes BBQ & hotpot (family-only meals), keeping noodle, lamb, eatout & skip
      const modalText = text('modal-card');
      assert.ok(modalText.includes('方便面加肉'));
      assert.ok(modalText.includes('白灼羊肉'));
      assert.ok(modalText.includes('外出就餐'));
      assert.ok(!modalText.includes('🔥 烤肉'));
      assert.ok(!modalText.includes('麻辣烫 / 火锅'));

      // Customize: m1 = noodle, m2 = eatout, m3 = lamb
      APP.setCalDraftMemberMeal('m2', 'flex:flex_eatout');
      APP.setCalDraftMemberMeal('m3', 'flex:flex_lamb');
      APP.saveCalMeal();

      const lunch = T.state.calendar['2026-03-05'].lunch;
      assert.equal(lunch.kind, 'split');
      assert.equal(lunch.byMember.m1.id, 'flex_noodle');
      assert.equal(lunch.byMember.m2.id, 'flex_eatout');
      assert.equal(lunch.byMember.m3.id, 'flex_lamb');

      // Rendered day shows all 3 members under lunch & nutrition partial eatout tag
      const calHtml = text('cal-day-2026-03-05');
      assert.ok(calHtml.includes('方便面加肉'));
      assert.ok(calHtml.includes('外出就餐'));
      assert.ok(calHtml.includes('白灼羊肉'));
      assert.ok(calHtml.includes('部分成员含外出未计'));
      assert.ok(calHtml.includes('(含外出)'));
      assert.ok(calHtml.includes('0/7 已核销')); // 3 bf + 3 split lunch + 1 dinner box

      // Verify per-member daily nutrition reflects distinct meals
      const nutr = T.calcDayNutrition(T.state.calendar['2026-03-05']);
      assert.equal(nutr.partialEatout, true);
      assert.equal(nutr.eatoutCount, 0);
      const m1N = nutr.members.find(m => m.id === 'm1');
      const m2N = nutr.members.find(m => m.id === 'm2');
      const m3N = nutr.members.find(m => m.id === 'm3');
      assert.equal(m1N.meals.lunch.label, '方便面加肉');
      assert.equal(m2N.meals.lunch.unknown, true);
      assert.equal(m2N.eatoutCount, 1);
      assert.equal(m3N.meals.lunch.label, '白灼羊肉');
      assert.ok(m1N.total.kcal > m2N.total.kcal);
      assert.notEqual(m1N.meals.lunch.mac.kcal, m3N.meals.lunch.mac.kcal);

      // Per-member check off: m1 deducts 1 beef roll, m2 (eatout) deducts 0, m3 deducts 1 boiled lamb
      APP.toggleCalMemberMeal('2026-03-05', 'lunch', 'm1');
      assert.equal(T.state.semiStock.semi_beef_roll, 9);
      assert.equal(T.state.semiStock.semi_boiled_lamb, 2);
      assert.equal(lunch.byMember.m1.done, true);
      assert.equal(lunch.byMember.m2.done, false);

      APP.toggleCalMemberMeal('2026-03-05', 'lunch', 'm2');
      assert.equal(T.state.semiStock.semi_beef_roll, 9);
      assert.equal(lunch.byMember.m2.done, true);

      APP.toggleCalMemberMeal('2026-03-05', 'lunch', 'm3');
      assert.equal(T.state.semiStock.semi_beef_roll, 9);
      assert.equal(T.state.semiStock.semi_boiled_lamb, 1);

      // Unchecking m1 restores exactly 1 roll; m3 stays checked
      APP.toggleCalMemberMeal('2026-03-05', 'lunch', 'm1');
      assert.equal(T.state.semiStock.semi_beef_roll, 10);
      assert.equal(lunch.byMember.m1.done, false);

      // Persists across reload
      const saved = app.stored();
      const app2 = await loadApp({ today: '2026-03-04', storage: { meal_prep_pwa_v14: saved } });
      try {
        const l2 = app2.T.state.calendar['2026-03-05'].lunch;
        assert.equal(l2.kind, 'split');
        assert.equal(l2.byMember.m1.done, false);
        assert.equal(l2.byMember.m3.done, true);
      } finally { app2.close(); }
    } finally { app.close(); }
  });

  it('split meals exclude BBQ/hotpot, count per-member pending stock & auto-check cleanly with manualUncheck', async () => {
    const app = await loadApp({
      today: '2026-03-04',
      storage: {
        meal_prep_pwa_v14: F.state({
          semiStock: { semi_bbq_beef: 2, semi_beef_roll: 5, semi_boiled_lamb: 3 },
          calendar: {
            '2026-03-05': {
              cycleId: 'c1',
              breakfast: {},
              lunch: { kind: 'flex', id: 'flex_hotpot', done: false, deducted: null },
              dinner: {
                kind: 'split',
                byMember: {
                  m1: { kind: 'flex', id: 'flex_noodle', memberId: 'm1', name: '女A', done: false, deducted: null },
                  m2: { kind: 'flex', id: 'flex_lamb', memberId: 'm2', name: '女B', done: false, deducted: null },
                  m3: { kind: 'flex', id: 'flex_eatout', memberId: 'm3', name: '男A', done: false, deducted: null },
                },
              },
            },
          },
        }),
      },
    });
    try {
      const { APP, T } = app;

      // Switching unified flex_hotpot to split does NOT pre-fill hotpot into members
      APP.openCalMealModal('2026-03-05', 'lunch');
      APP.setCalDraftMode('split');
      assert.equal(T.ui.calDraft.byMember.m1, 'none:');
      assert.equal(T.ui.calDraft.byMember.m2, 'none:');
      assert.equal(T.ui.calDraft.byMember.m3, 'none:');
      APP.closeModal();

      // Pending consumption counts exact per-member split semiStock (lunch 3 rolls + dinner 1 roll + 1 lamb)
      const pend = T.getPendingCalConsumption('2026-03-06');
      assert.equal(pend.semiStock.semi_beef_roll, 4);
      assert.equal(pend.semiStock.semi_boiled_lamb, 1);

      // Auto-check on a past day deducts per-member split items and respects manualUncheck
      const appPast = await loadApp({
        today: '2026-03-06',
        storage: {
          meal_prep_pwa_v14: F.state({
            semiStock: { semi_bbq_beef: 2, semi_beef_roll: 5, semi_boiled_lamb: 3 },
            calendar: {
              '2026-03-05': {
                cycleId: 'c1',
                breakfast: {},
                lunch: null,
                dinner: {
                  kind: 'split',
                  byMember: {
                    m1: { kind: 'flex', id: 'flex_noodle', memberId: 'm1', name: '女A', done: false, deducted: null },
                    m2: { kind: 'flex', id: 'flex_lamb', memberId: 'm2', name: '女B', done: false, deducted: null },
                    m3: { kind: 'flex', id: 'flex_noodle', memberId: 'm3', name: '男A', done: false, manualUncheck: true, deducted: null },
                  },
                },
              },
            },
          }),
        },
      });
      try {
        assert.equal(appPast.T.state.semiStock.semi_beef_roll, 4); // only m1 deducted; m3 had manualUncheck!
        assert.equal(appPast.T.state.semiStock.semi_boiled_lamb, 2); // m2 deducted 1 lamb
        assert.equal(appPast.T.state.calendar['2026-03-05'].dinner.byMember.m1.done, true);
        assert.equal(appPast.T.state.calendar['2026-03-05'].dinner.byMember.m2.done, true);
        assert.equal(appPast.T.state.calendar['2026-03-05'].dinner.byMember.m3.done, false);
      } finally { appPast.close(); }
    } finally { app.close(); }
  });

  it('transitions unified <-> split on checked meals accurately and supports split/unsplit in batch edit mode with partial lock', async () => {
    const app = await loadApp({
      today: '2026-03-04',
      storage: {
        meal_prep_pwa_v14: F.state({
          semiStock: { semi_bbq_beef: 2, semi_beef_roll: 10, semi_boiled_lamb: 2 },
          boxStock: { beef_braised: 2 },
          calendar: {
            '2026-03-04': {
              cycleId: 'c1',
              breakfast: {},
              lunch: { kind: 'box', id: 'beef_braised', done: false, deducted: null },
              dinner: null,
            },
            '2026-03-05': {
              cycleId: 'c1',
              breakfast: {},
              lunch: { kind: 'flex', id: 'flex_noodle', done: false, deducted: null },
              dinner: null,
            },
          },
        }),
      },
    });
    try {
      const { APP, T } = app;
      // 03-04 lunch was auto-checked on load -> boxStock.beef_braised 2 -> 1
      assert.equal(T.state.boxStock.beef_braised, 1);
      assert.equal(T.state.calendar['2026-03-04'].lunch.done, true);

      // Transition 1: checked unified box -> split (m1 noodle, m2 eatout, m3 skip)
      // Restores 1 box (1 -> 2), consumes m1 (10 -> 9) & m2 (0)
      APP.openCalMealModal('2026-03-04', 'lunch');
      APP.setCalDraftMode('split');
      APP.setCalDraftMemberMeal('m1', 'flex:flex_noodle');
      APP.setCalDraftMemberMeal('m2', 'flex:flex_eatout');
      APP.setCalDraftMemberMeal('m3', 'none:');
      APP.saveCalMeal();
      assert.equal(T.state.boxStock.beef_braised, 2);
      assert.equal(T.state.semiStock.semi_beef_roll, 9);
      assert.equal(T.state.calendar['2026-03-04'].lunch.kind, 'split');
      assert.equal(T.state.calendar['2026-03-04'].lunch.byMember.m1.done, true);
      assert.equal(T.state.calendar['2026-03-04'].lunch.byMember.m2.done, true);
      assert.equal(T.state.calendar['2026-03-04'].lunch.byMember.m3, undefined);

      // Uncheck m2 so 03-04 lunch is now partially checked (m1 done, m2 undone)
      APP.toggleCalMemberMeal('2026-03-04', 'lunch', 'm2');
      assert.equal(T.state.calendar['2026-03-04'].lunch.byMember.m2.done, false);

      // Batch edit mode: locks m1 on 03-04 lunch, allows editing m2, and supports split/unsplit on 03-05 lunch
      APP.startCalEdit();
      APP.setCalEditMemberMeal('2026-03-04', 'lunch', 'm1', 'flex:flex_lamb'); // locked!
      assert.equal(T.ui.calEdit.cal['2026-03-04'].lunch.byMember.m1.id, 'flex_noodle');
      APP.setCalEditMemberMeal('2026-03-04', 'lunch', 'm2', 'flex:flex_lamb'); // allowed!
      assert.equal(T.ui.calEdit.cal['2026-03-04'].lunch.byMember.m2.id, 'flex_lamb');

      // Split 03-05 lunch (was unified flex_noodle), customize m3 -> flex_eatout, then save
      APP.splitCalEditSlot('2026-03-05', 'lunch');
      assert.equal(T.ui.calEdit.cal['2026-03-05'].lunch.kind, 'split');
      assert.equal(T.ui.calEdit.cal['2026-03-05'].lunch.byMember.m1.id, 'flex_noodle');
      APP.setCalEditMemberMeal('2026-03-05', 'lunch', 'm3', 'flex:flex_eatout');
      APP.saveCalEdit();

      // Verify saved state: m1 kept done=true & stock untouched, m2 updated to flex_lamb (done=false), 03-05 split saved
      assert.equal(T.state.calendar['2026-03-04'].lunch.byMember.m1.done, true);
      assert.equal(T.state.calendar['2026-03-04'].lunch.byMember.m1.id, 'flex_noodle');
      assert.equal(T.state.calendar['2026-03-04'].lunch.byMember.m2.done, false);
      assert.equal(T.state.calendar['2026-03-04'].lunch.byMember.m2.id, 'flex_lamb');
      assert.equal(T.state.semiStock.semi_beef_roll, 9);
      assert.equal(T.state.calendar['2026-03-05'].lunch.kind, 'split');
      assert.equal(T.state.calendar['2026-03-05'].lunch.byMember.m3.id, 'flex_eatout');

      // Transition 2: partially-checked split (m1 done, m2 undone) -> unified flex_eatout
      // Must restore m1's 1 roll (9 -> 10) and leave unified slot unchecked!
      APP.openCalMealModal('2026-03-04', 'lunch');
      APP.setCalDraftMode('all');
      APP.setCalDraftMeal('flex:flex_eatout');
      APP.saveCalMeal();
      assert.equal(T.state.semiStock.semi_beef_roll, 10);
      assert.equal(T.state.calendar['2026-03-04'].lunch.kind, 'flex');
      assert.equal(T.state.calendar['2026-03-04'].lunch.id, 'flex_eatout');
      assert.equal(T.state.calendar['2026-03-04'].lunch.done, false);

      // Batch edit unsplit: 03-05 lunch all set to flex_noodle -> unsplit collapses to unified flex_noodle
      APP.startCalEdit();
      APP.setCalEditMemberMeal('2026-03-05', 'lunch', 'm1', 'flex:flex_noodle');
      APP.setCalEditMemberMeal('2026-03-05', 'lunch', 'm2', 'flex:flex_noodle');
      APP.setCalEditMemberMeal('2026-03-05', 'lunch', 'm3', 'flex:flex_noodle');
      APP.unsplitCalEditSlot('2026-03-05', 'lunch');
      assert.equal(T.ui.calEdit.cal['2026-03-05'].lunch.kind, 'flex');
      assert.equal(T.ui.calEdit.cal['2026-03-05'].lunch.id, 'flex_noodle');
      APP.saveCalEdit();
      assert.equal(T.state.calendar['2026-03-05'].lunch.kind, 'flex');
      assert.equal(T.state.calendar['2026-03-05'].lunch.id, 'flex_noodle');
    } finally { app.close(); }
  });

  it('surfaces unified leftover (stock - scheduled unchecked) for boxes (5 made, 4 scheduled -> 1 carry-over), BBQ, hotpot, noodles & yogurt across all tabs', async () => {
    // Today is 03-09. Current calendar has unchecked meals from 03-10 to 03-13:
    // - 4 beef_braised boxes (freezer has 5 -> 1 leftover!)
    // - 1 flex_bbq (freezer has 2 -> 1 left), 1 flex_hotpot (3 rolls) + 1 split noodle (1 roll) = 4 rolls (freezer has 6 -> 2 left)
    // - 2 yogurt breakfasts (400g yogurt; freezer has 2000g -> 1600g left)
    const app = await loadApp({
      today: '2026-03-09',
      storage: {
        meal_prep_pwa_v14: F.state({
          stock: { ...F.state().stock, beef: 0, yogurt: 2000 },
          semiStock: { semi_bbq_beef: 2, semi_beef_roll: 6, semi_boiled_lamb: 0 },
          boxStock: { beef_braised: 5 },
          calendar: {
            '2026-03-10': {
              cycleId: 'c_old',
              breakfast: { m1: { kind: 'yogurt', memberId: 'm1', name: '女A', done: false, deducted: null } },
              lunch: { kind: 'box', id: 'beef_braised', done: false, deducted: null },
              dinner: { kind: 'flex', id: 'flex_bbq', done: false, deducted: null },
            },
            '2026-03-11': {
              cycleId: 'c_old',
              breakfast: { m2: { kind: 'yogurt', memberId: 'm2', name: '女B', done: false, deducted: null } },
              lunch: { kind: 'box', id: 'beef_braised', done: false, deducted: null },
              dinner: { kind: 'flex', id: 'flex_hotpot', done: false, deducted: null },
            },
            '2026-03-12': {
              cycleId: 'c_old',
              breakfast: {},
              lunch: { kind: 'box', id: 'beef_braised', done: false, deducted: null },
              dinner: {
                kind: 'split',
                byMember: { m1: { kind: 'flex', id: 'flex_noodle', memberId: 'm1', name: '女A', done: false, deducted: null } },
              },
            },
            '2026-03-13': {
              cycleId: 'c_old',
              breakfast: {},
              lunch: { kind: 'box', id: 'beef_braised', done: false, deducted: null },
              dinner: null,
            },
          },
          cycles: [F.cycle({ id: 'c_old', start: '2026-03-02', end: '2026-03-13', archived: true })],
        }),
      },
    });
    try {
      const { APP, T, text, $ } = app;

      // 1. Calendar header shows 5 in freezer, 4 scheduled, 1 unscheduled leftover!
      const calTxt = text();
      assert.ok(calTxt.includes('已排待吃 4 · 未排结余 1'), calTxt);
      assert.ok(calTxt.includes('×5顿·余1'), calTxt);

      // 2. Inventory modal shows scheduled pending & projected remaining for boxes, semi-stock & yogurt
      APP.openModal('inv');
      const invTxt = text('modal-card');
      assert.ok(invTxt.includes('正库存 5 顿 · 已排待吃 4 · 未排结余 1'));
      assert.ok(invTxt.includes('已排待吃 −1份 · 预计余 1份')); // semi_bbq_beef: 2 - 1 = 1
      assert.ok(invTxt.includes('已排待吃 −4份 · 预计余 2份')); // semi_beef_roll: 6 - 4 = 2
      assert.ok(invTxt.includes('已排待吃 −400g · 预计余 1600g')); // yogurt: 2000 - 400 = 1600
      APP.closeModal();

      // 3. New Cycle modal auto-defaults start to 2026-03-14 (day after calendar ends!) & detects exact 1 leftover box!
      APP.openModal('new');
      assert.equal($('ns-a').value, '2026-03-14');
      assert.equal($('ns-b').value, '2026-03-27');
      const newTxt = text('modal-card');
      assert.ok(newTxt.includes('预计期初还有 1 顿盒饭结余（现库 5 顿 − 周期前已排未核销 4 顿'));
      assert.ok(newTxt.includes('卤牛肉 ×1顿'));

      APP.createNewCycle();
      const nc = T.state.cycles[0];
      assert.equal(nc.start, '2026-03-14');
      assert.deepEqual(plain(nc.carryBoxes), { beef_braised: 1 });

      // 4. Menu tab shows projected semi-stock leftovers (现库 − 周期前待吃) AND carry-over card
      APP.adjFlex('flex_bbq', 2); // needs 2 bbq, baseHave=1 (2-1) -> top-up 1 (500g beef)
      APP.adjFlex('flex_hotpot', 2); // needs 6 rolls, baseHave=2 (6-4) -> top-up 4 (400g beef)
      const menuTxt = text();
      assert.ok(menuTxt.includes('已计入冰箱结余盒饭 (1顿'));
      assert.ok(menuTxt.includes('预计期初 1份（现2−周期前待吃1）'));
      assert.ok(menuTxt.includes('预计期初 2份（现6−周期前待吃4）'));

      // Clearing carryBoxes triggers live recommendation banner on Menu tab, and applyCarryBoxes restores it!
      APP.clearCarryBoxes();
      assert.deepEqual(plain(nc.carryBoxes), {});
      assert.ok(text().includes('检测到冰箱预计结余 1 顿盒饭（现库5−周期前待吃4）'));
      APP.applyCarryBoxes();
      assert.deepEqual(plain(nc.carryBoxes), { beef_braised: 1 });

      // 5. Shop tab explicitly displays semi-finished feedback (烤肉片 & 牛肉卷) feeding into raw beef need (900g)!
      APP.setTab('shop');
      const d = T.calcCycle(nc);
      const beefRow = d.allRows.find(r => r.id === 'beef');
      assert.equal(beefRow.need, 900); // 1 bbq (500g) + 4 rolls (400g)
      const shopTxt = text();
      assert.ok(shopTxt.includes('烤肉牛肉片需2·期初1(现2−待吃1)→补1份'), shopTxt);
      assert.ok(shopTxt.includes('牛肉卷需6·期初2(现6−待吃4)→补4份'), shopTxt);

      // 6. Pack tab uses have - pendingSemi (NOT raw have!) for semi-finished shortage!
      APP.setTab('pack');
      const packTxt = text();
      assert.ok(packTxt.includes('预计可用1份(现2−待吃1) · 缺1份'), packTxt);
      assert.ok(packTxt.includes('预计可用2份(现6−待吃4) · 缺4份'), packTxt);

      // 7. If user sets start date overlapping existing calendar (03-10), warning banner & 1-click shift fix it!
      nc.start = '2026-03-10'; nc.end = '2026-03-23';
      APP.setTab('menu');
      assert.ok(text().includes('与未核销日历重叠（排至 2026-03-13）'));
      APP.shiftCycleAfterCal(nc.id, '2026-03-14');
      assert.equal(nc.start, '2026-03-14');
      assert.equal(nc.end, '2026-03-27');
      assert.ok(!text().includes('与未核销日历重叠'));
    } finally { app.close(); }
  });

  it('parseEatoutText parses AI replies across Chinese/English, ranges, kJ, g-sodium, salt fallback, markdown tables & summary sections while ignoring disclaimers', async () => {
    const app = await loadApp({ today: '2026-03-04' });
    try {
      const { parseEatoutText } = app.T;

      // 1. Multi-item breakdown + 总计 + WHO 2300mg disclaimer (must pick 总计, NOT item 1 and NOT 2300mg!)
      const r1 = parseEatoutText(`
        1. 米饭：260 kcal，蛋白 5g，脂肪 0.5g，碳水 58g，钠 5mg
        2. 照烧鸡排：520 kcal，蛋白 32g，脂肪 24g，碳水 42g，钠 1200mg
        **总计**：热量约 780 kcal，蛋白质 37g，脂肪 24.5g，碳水 100g，钠 1,205 mg。
        提示：世界卫生组织建议每日钠摄入不超过 2300mg。
      `);
      assert.deepEqual(plain(r1), { found: 5, kcal: 780, p: 37, f: 25, c: 100, na: 1205 });

      // 2. Ranges + sodium in grams (1.6-2.0g -> 1800mg) + saturated fat ignored
      const r2 = parseEatoutText('卡路里：约 650-750 大卡\n蛋白质：30～34 g\n总脂肪：20-26g（其中饱和脂肪 8g）\n碳水化合物：80~90克\n钠：1.6-2.0g');
      assert.deepEqual(plain(r2), { found: 5, kcal: 700, p: 32, f: 23, c: 85, na: 1800 });

      // 3. Australian kJ + English labels
      const r3 = parseEatoutText('Energy: 3,150 kJ | Protein: 35g | Total Fat: 24g (Saturated Fat: 7g) | Carbs: 88g | Sodium: 1,420 mg');
      assert.deepEqual(plain(r3), { found: 5, kcal: 753, p: 35, f: 24, c: 88, na: 1420 });

      // 4. Markdown table with total row
      const r4 = parseEatoutText(`
        | 食物 | 热量(kcal) | 蛋白质(g) | 脂肪(g) | 碳水(g) | 钠(mg) |
        |---|---|---|---|---|---|
        | 拉面 | 580 | 18 | 16 | 85 | 1400 |
        | 叉烧+蛋 | 240 | 16 | 15 | 4 | 450 |
        | **总计** | **820** | **34** | **31** | **89** | **1850** |
      `);
      assert.deepEqual(plain(r4), { found: 5, kcal: 820, p: 34, f: 31, c: 89, na: 1850 });

      // 5. Shorthand + salt fallback
      const r5 = parseEatoutText('780kcal 32p 28f 96c 1850na');
      assert.deepEqual(plain(r5), { found: 5, kcal: 780, p: 32, f: 28, c: 96, na: 1850 });
      const r6 = parseEatoutText('热量 600 大卡，蛋白 25g，脂肪 18g，碳水 80g，食盐 3.5g');
      assert.equal(r6.na, 1376);
    } finally { app.close(); }
  });

  it('backfills per-member eatout nutrition on past already-checked unified & split meals via AI paste and presets without losing done status or stock', async () => {
    const app = await loadApp({
      today: '2026-03-05',
      storage: {
        meal_prep_pwa_v14: F.state({
          semiStock: { semi_bbq_beef: 2, semi_beef_roll: 10, semi_boiled_lamb: 2 },
          calendar: {
            // Yesterday (past!) -> auto-checked on load!
            '2026-03-04': {
              cycleId: 'c1',
              breakfast: {},
              lunch: { kind: 'flex', id: 'flex_eatout', done: false, deducted: null },
              dinner: {
                kind: 'split',
                byMember: {
                  m1: { kind: 'flex', id: 'flex_noodle', memberId: 'm1', name: '女A', done: false, deducted: null },
                  m2: { kind: 'flex', id: 'flex_eatout', memberId: 'm2', name: '女B', done: false, deducted: null },
                  m3: { kind: 'flex', id: 'flex_eatout', memberId: 'm3', name: '男A', done: false, deducted: null },
                },
              },
            },
          },
        }),
      },
    });
    try {
      const { APP, T, text } = app;
      // Past day 03-04 was auto-checked on load: lunch.done=true, dinner.byMember all done=true, semi_beef_roll 10 -> 9
      const day = T.state.calendar['2026-03-04'];
      assert.equal(day.lunch.done, true);
      assert.equal(day.dinner.byMember.m1.done, true);
      assert.equal(day.dinner.byMember.m2.done, true);
      assert.equal(T.state.semiStock.semi_beef_roll, 9);

      // Before backfill: lunch shows 补录热量, nutrition says 不含1顿外出 & 部分成员含外出未计
      const n0 = T.calcDayNutrition(day);
      assert.equal(n0.eatoutCount, 1);
      assert.equal(n0.partialEatout, true);
      assert.equal(n0.hasEatoutEst, false);

      // 1. Backfill ALREADY-CHECKED unified lunch with DIFFERENT meals for each member!
      APP.openCalMealModal('2026-03-04', 'lunch');
      // m1 (女A): paste AI reply + label
      APP.selectEatoutMid('m1');
      APP.parseEatoutPaste('总计：热量 680 kcal，蛋白质 34g，脂肪 22g，碳水 84g，钠 1350mg');
      APP.setEatoutField('m1', 'label', '鸡肉Poke');
      // m2 (女B): quick preset 轻食
      APP.selectEatoutMid('m2');
      APP.applyEatoutPreset('light');
      // m3 (男A): leave unfilled first to test partial backfill!
      APP.saveCalMeal();

      // Unified lunch MUST stay done=true and preserve per-member eatout records!
      assert.equal(T.state.calendar['2026-03-04'].lunch.done, true);
      assert.equal(T.state.calendar['2026-03-04'].lunch.eatout.m1.kcal, 680);
      assert.equal(T.state.calendar['2026-03-04'].lunch.eatout.m1.label, '鸡肉Poke');
      assert.equal(T.state.calendar['2026-03-04'].lunch.eatout.m2.kcal, 500);
      assert.equal(T.state.calendar['2026-03-04'].lunch.eatout.m3, undefined);

      // Nutrition: m1 gets 680, m2 gets 500, m3 still unknown -> eatoutCount=0, partialEatout=true, hasEatoutEst=true
      const n1 = T.calcDayNutrition(T.state.calendar['2026-03-04']);
      assert.equal(n1.eatoutCount, 0);
      assert.equal(n1.partialEatout, true);
      assert.equal(n1.hasEatoutEst, true);
      assert.equal(n1.members[0].meals.lunch.mac.kcal, 680);
      assert.equal(n1.members[0].meals.lunch.label, '外食·鸡肉Poke');
      assert.equal(n1.members[1].meals.lunch.mac.kcal, 500);
      assert.equal(n1.members[2].meals.lunch.unknown, true);

      // 2. Backfill m3 on checked unified lunch + backfill m2 & m3 on checked SPLIT dinner
      APP.openCalMealModal('2026-03-04', 'lunch');
      APP.selectEatoutMid('m3');
      APP.parseEatoutPaste('Calories: 960 kcal, Protein: 42g, Fat: 36g, Carbs: 112g, Sodium: 1720mg');
      APP.saveCalMeal();
      assert.equal(T.state.calendar['2026-03-04'].lunch.done, true);

      APP.openCalMealModal('2026-03-04', 'dinner', 'm2');
      assert.equal(T.ui.calDraft.eoMid, 'm2');
      APP.parseEatoutPaste('热量 720大卡 蛋白28g 脂肪24g 碳水94g 钠1.5g');
      APP.setEatoutField('m2', 'label', '越南河粉');
      APP.selectEatoutMid('m3');
      APP.applyEatoutPreset('heavy');
      APP.saveCalMeal();

      // Split dinner: m1 stays done=true with zero double-deduction (semi_beef_roll stays 9!), m2 & m3 stay done=true with eatout!
      const din = T.state.calendar['2026-03-04'].dinner;
      assert.equal(T.state.semiStock.semi_beef_roll, 9);
      assert.equal(din.byMember.m1.done, true);
      assert.equal(din.byMember.m2.done, true);
      assert.equal(din.byMember.m3.done, true);
      assert.equal(din.byMember.m2.eatout.na, 1500);
      assert.equal(din.byMember.m3.eatout.kcal, 1050);

      // All eatouts backfilled -> eatoutCount=0, partialEatout=false, hasEatoutEst=true!
      const n2 = T.calcDayNutrition(T.state.calendar['2026-03-04']);
      assert.equal(n2.eatoutCount, 0);
      assert.equal(n2.partialEatout, false);
      assert.equal(n2.hasEatoutEst, true);
      assert.equal(n2.members[1].total.kcal, 500 + 720);
      assert.equal(n2.members[2].total.kcal, 960 + 1050);

      // Rendered calendar shows backfilled labels & 含外食估算 tag
      const calTxt = text('cal-day-2026-03-04');
      assert.ok(calTxt.includes('含外食估算'), calTxt);
      assert.ok(calTxt.includes('鸡肉Poke 680kcal'), calTxt);
      assert.ok(calTxt.includes('越南河粉 · 720kcal'), calTxt);

      // Persists cleanly across reload
      const app2 = await loadApp({ today: '2026-03-05', storage: { meal_prep_pwa_v14: app.stored() } });
      try {
        assert.equal(app2.T.state.calendar['2026-03-04'].lunch.eatout.m1.kcal, 680);
        assert.equal(app2.T.state.calendar['2026-03-04'].dinner.byMember.m2.eatout.na, 1500);
      } finally { app2.close(); }
    } finally { app.close(); }
  });
});
