'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, plain } = require('./harness');
const F = require('./fixtures');

describe('calcCycle & getTabStatus engine', () => {
  it('computes 14-day default cycle (oven teriyaki, braised beef, flex meals, semi-stock, cookPlan)', async () => {
    const app = await loadApp({
      today: '2026-03-02',
      storage: { meal_prep_pwa_v14: F.state() },
    });
    try {
      const { T } = app;
      const c = T.state.cycles[0];
      const d = T.calcCycle(c);

      assert.equal(d.redM, 9);
      assert.equal(d.whiteM, 9);
      assert.equal(d.boxMealsTotal, 18);
      assert.equal(d.flexMealsTotal, 10);
      assert.equal(d.totalPlannedMeals, 28);
      assert.equal(d.cycleTargetTotal, 28);
      assert.equal(d.gap, 0);
      assert.equal(d.totBox, 54);
      assert.equal(d.rawRice, 3960);
      assert.equal(d.cookedRice, 8316);
      assert.equal(d.ricePots, 3);
      assert.equal(d.estCost, 388.95);

      // Portion groups merge 女A & 女B
      const braised = d.selectedRecipes.find(r => r.id === 'beef_braised');
      assert.equal(braised.groupDetails.length, 2);
      assert.deepEqual(plain(braised.groupDetails[0].names), ['女A', '女B']);
      assert.equal(braised.groupDetails[0].boxes, 10);
      assert.equal(braised.groupDetails[0].kcal, 467);
      assert.equal(braised.groupDetails[0].p, 33);
      assert.equal(braised.groupDetails[0].vegTxt, '地中海烤蔬75g+西蓝花75g');
      assert.equal(braised.groupDetails[0].cookedMeat, null);
      assert.equal(braised.groupDetails[1].kcal, 626);
      assert.equal(braised.groupDetails[1].vegTxt, '地中海烤蔬90g+西蓝花90g');

      // Semi-finished stock top-up adds to beef need
      assert.deepEqual(plain(d.semiPlan), [
        { id: 'semi_bbq_beef', name: '烤肉牛肉片 (500g/份)', unit: '份', req: 2, have: 1, baseHave: 1, pendingSemi: 0, add: 1, addG: 500 },
        { id: 'semi_beef_roll', name: '牛肉卷 (100g/份)', unit: '份', req: 18, have: 2, baseHave: 2, pendingSemi: 0, add: 16, addG: 1600 },
      ]);
      const beefRow = d.allRows.find(r => r.id === 'beef');
      assert.equal(beefRow.need, 5340);
      assert.equal(beefRow.archiveNeed, 5340);
      assert.equal(beefRow.baseStock, 300);
      assert.equal(beefRow.shortfall, 5040);
      assert.equal(beefRow.est, 120.91);
      assert.match(beefRow.formula, /盒饭3240g \+ 半成品补货2100g − 原库存300g = 建议买5040g/);

      // Teriyaki 1.5kg benchmark scaling
      assert.deepEqual(plain(d.bt), {
        g: 1440, mMl: 29, mT: '1.9', stT: '1.4', oT: '1.4', gMin: 125, gMax: 144,
      });

      // Frozen veg seasoning
      assert.equal(d.vegS.diyKg, 5.76);
      assert.equal(d.vegS.eBean, 2.4);
      assert.equal(d.vegS.eBroc, 3.36);
      assert.equal(d.vegS.bn, 7);
      assert.equal(d.vegS.oilTotalG, 81);
      assert.equal(d.vegS.totalDryG, 102.5);

      // Cook plan lists rice, 4 meat dishes, semi_beef slicing, and veg jump card
      assert.deepEqual(
        plain(d.cookPlan.map(x => `${x.id}:${x.steps.length}`)),
        ['rice:3', 'beef_braised:4', 'beef_teriyaki:4', 'chicken_taco:7', 'shrimp_pepper:3', 'semi_beef:1', 'veg:0']
      );
      const tacoCard = d.cookPlan.find(x => x.id === 'chicken_taco');
      assert.equal(tacoCard.steps[0].kind, 'raw');
      assert.equal(tacoCard.steps[tacoCard.steps.length - 1].kind, 'weigh');

      // Store classification: yogurt & curry_block belong to Costco
      assert.equal(T.ITEMS.yogurt.store, 'Costco');
      assert.equal(T.ITEMS.curry_block.store, 'Costco');
    } finally { app.close(); }
  });

  it('computes 7-day cycle with air-fryer teriyaki, 1-veg/3-veg splits, no-cook, and lamb semi-stock', async () => {
    const app = await loadApp({
      today: '2026-03-16',
      storage: { meal_prep_pwa_v14: F.state({ cycles: [F.airCycle()] }) },
    });
    try {
      const d = app.T.calcCycle(app.T.state.cycles[0]);
      assert.equal(d.totBox, 30);
      assert.equal(d.rawRice, 2200);
      assert.equal(d.ricePots, 2);
      assert.equal(d.estCost, 188.5);

      // 3-veg split on chicken_curry
      const curry = d.selectedRecipes.find(r => r.id === 'chicken_curry');
      assert.equal(curry.groupDetails[0].vegTxt, '地中海烤蔬50g+西蓝花50g+四季豆50g');
      assert.equal(curry.groupDetails[1].vegTxt, '地中海烤蔬60g+西蓝花60g+四季豆60g');

      // Air-fryer teriyaki has 2 air-fryer batches + prep + glaze + weigh = 5 steps
      assert.deepEqual(
        plain(d.cookPlan.map(x => `${x.id}:${x.steps.length}`)),
        ['rice:2', 'beef_teriyaki:5', 'lamb_cumin:4', 'chicken_curry:3', 'tuna_kewpie:3', 'tuna_gochujang:3', 'semi_beef:1', 'veg:0']
      );
    } finally { app.close(); }
  });

  it('scales teriyaki ratios, airfryer batches, archiveNeed, and per-box cooked weights accurately', async () => {
    // Unequal member meat ratios: 女A 100g, 男A 200g; 5 meals -> planned chicken = 1500g (10 boxes)
    const st = F.state({
      personnel: [
        { id: 'm1', name: '女A', cookedRice: 126, meat: 100, veg: 150, eatYogurt: false, yogurt: F.YOG },
        { id: 'm2', name: '男A', cookedRice: 210, meat: 200, veg: 180, eatYogurt: false, yogurt: F.YOG },
      ],
      stock: { ...F.state().stock, chicken_thigh: 400, beef: 100 }, // remaining after deducting cookRaw
      cycles: [F.cycle({
        sel: { chicken_taco: 5, beef_teriyaki: 4 },
        flex: { flex_bbq: 0, flex_hotpot: 0, flex_noodle: 0, flex_lamb: 0, flex_eatout: 0 },
        bought: { chicken_thigh: { qty: 2100, cost: 27, mode: 'base' } },
        cookRaw: {
          chicken_taco: { used: 2100, deducted: 2100 },
          beef_teriyaki: { used: 1500, deducted: 1500 },
        },
        cookWeight: {
          chicken_taco: 1500, // 女A: 1500 * 100/1500 = 100g/box; 男A: 1500 * 200/1500 = 200g/box
        },
      })],
    });
    const app = await loadApp({ today: '2026-03-02', storage: { meal_prep_pwa_v14: st } });
    try {
      const d = app.T.calcCycle(app.T.state.cycles[0]);
      const taco = d.selectedRecipes.find(r => r.id === 'chicken_taco');
      assert.equal(taco.rMeatG, 1500);
      assert.equal(taco.actualMeatG, 2100);
      assert.equal(taco.cookedMeatG, 1500);
      assert.equal(taco.yieldPct, 71);
      assert.equal(taco.groupDetails[0].cookedMeat, 100);
      assert.equal(taco.groupDetails[0].actualRawMeat, 140); // 100 * (2100/1500)
      assert.equal(taco.groupDetails[1].cookedMeat, 200);
      assert.equal(taco.groupDetails[1].actualRawMeat, 280); // 200 * (2100/1500)

      // Air-fryer batches for 2100g chicken = 5 batches (500*4 + 100) + prep + weigh = 7 steps
      const tacoCard = d.cookPlan.find(x => x.id === 'chicken_taco');
      assert.equal(tacoCard.steps.length, 7);

      // Teriyaki scaled to actual 1500g benchmark -> exact 30ml marinade, 130-150ml glaze
      assert.equal(d.bt.g, 1500);
      assert.equal(d.bt.mMl, 30);
      assert.equal(d.bt.gMin, 130);
      assert.equal(d.bt.gMax, 150);

      // baseStock = curStock(400) + cookDeducted(2100) - boughtQty(2100) = 400; archiveNeed = 0 (already cooked!)
      const chickenRow = d.allRows.find(r => r.id === 'chicken_thigh');
      assert.equal(chickenRow.baseStock, 400);
      assert.equal(chickenRow.cookDeducted, 2100);
      assert.equal(chickenRow.archiveNeed, 0);
    } finally { app.close(); }
  });

  it('handles vegOffsetKg scaling and vegUmami toggle', async () => {
    const c = F.cycle({ vegOffsetKg: -1.0, vegUmami: false });
    const app = await loadApp({
      today: '2026-03-02',
      storage: { meal_prep_pwa_v14: F.state({ cycles: [c] }) },
    });
    try {
      const d = app.T.calcCycle(app.T.state.cycles[0]);
      assert.equal(d.vegS.diyKg, 4.76);
      assert.equal(d.vegS.umami, false);
      assert.equal(d.vegS.totalDryG, +(4.76 * 13.8).toFixed(1));
      assert.equal(+(d.vegS.eBean + d.vegS.eBroc).toFixed(2), 4.76);
    } finally { app.close(); }
  });

  it('uses snapshot personnel and prices for archived cycles', async () => {
    const archived = F.cycle({
      archived: true,
      snapshot: {
        personnel: [{ id: 'm1', name: '快照一人', cookedRice: 168, meat: 100, veg: 100, eatYogurt: false, yogurt: F.YOG }],
        prices: { ...F.PRICES, beef: 10.0 },
      },
    });
    const app = await loadApp({
      today: '2026-03-02',
      storage: { meal_prep_pwa_v14: F.state({ cycles: [archived] }) },
    });
    try {
      const d = app.T.calcCycle(app.T.state.cycles[0]);
      assert.equal(d.mem.length, 1);
      assert.equal(d.mem[0].name, '快照一人');
      assert.equal(d.totBox, 18);
      assert.equal(d.allRows.find(r => r.id === 'beef').up, 10.0);
    } finally { app.close(); }
  });

  it('getTabStatus accurately reports incomplete, over-planned, and all-done states', async () => {
    const app = await loadApp({
      today: '2026-03-02',
      storage: { meal_prep_pwa_v14: F.state() },
    });
    try {
      const { T } = app;
      const c = T.state.cycles[0];
      const d = T.calcCycle(c);
      const st0 = T.getTabStatus(c, d);
      assert.equal(st0.menuDone, true);
      assert.equal(st0.shopDone, false);
      assert.equal(st0.cookDone, false);
      assert.equal(st0.packDone, false);
      assert.equal(st0.allDone, false);

      // Mark everything done (shop, cook steps + cookRaw + cookWeight + cookSemiBeef, pack)
      d.needToBuyList.forEach(i => { c.bought[i.id] = { qty: i.shortfall, cost: i.est, mode: 'base' }; });
      d.cookSteps.forEach(s => {
        if (s.kind === 'raw') c.cookRaw[s.rid] = { used: 1000, deducted: 0 };
        else if (s.kind === 'weigh') c.cookWeight[s.rid] = 800;
        else if (s.kind === 'semi_beef') c.cookSemiBeef = { rawG: 2100, deducted: 0, rolls: 16, bbq: 1 };
        else c.stepsDone[s.id] = true;
      });
      d.selectedRecipes.forEach(r => { c.packed[r.id] = true; });
      d.vegS.batches.forEach((_, idx) => { c.vegBatchesDone[idx] = true; });

      const st1 = T.getTabStatus(c, T.calcCycle(c));
      assert.equal(st1.cookDone, true);
      assert.equal(st1.allDone, true);

      // Over-planned menu
      c.flex.flex_eatout += 2;
      const st2 = T.getTabStatus(c, T.calcCycle(c));
      assert.equal(st2.menuDone, false);
      assert.match(st2.menuReason, /超排 2 顿/);
    } finally { app.close(); }
  });

  it('computes consumedCost from actual usage (excluding overbought stock) and homeMeals excluding eatout', async () => {
    // 1 member, 10 meals of beef_pepper (meat 500g/meal = 5000g needed, 0 veg/rice/yogurt for clean math), plus 2 eatout meals
    const st = F.state({
      personnel: [{ id: 'm1', name: 'A', cookedRice: 0, meat: 500, veg: 0, eatYogurt: false, yogurt: F.YOG }],
      stock: { ...F.state().stock, beef: 8000 },
      cycles: [F.cycle({
        sel: { beef_pepper: 10 },
        flex: { flex_bbq: 0, flex_hotpot: 0, flex_noodle: 0, flex_lamb: 0, flex_eatout: 2 },
        bought: { beef: { qty: 8000, cost: 160, mode: 'base' } }, // $20/kg = $0.02/g
      })],
    });
    const app = await loadApp({ today: '2026-03-02', storage: { meal_prep_pwa_v14: st } });
    try {
      const c = app.T.state.cycles[0];
      const d1 = app.T.calcCycle(c);
      // Only 5000g consumed (not 8000g bought) -> $100.00; homeMeals = 10 (excludes 2 eatout) -> $10.00/meal
      assert.equal(d1.boughtPaid, 160);
      assert.equal(d1.consumedCost, 100);
      assert.equal(d1.homeMeals, 10);
      assert.equal(d1.avgHomeMeal, 10);

      // If user cooks 5500g actual raw beef on Cook tab -> consumedCost updates to $110.00 ($11.00/meal)
      c.cookRaw.beef_pepper = { used: 5500, deducted: 5500 };
      const d2 = app.T.calcCycle(c);
      assert.equal(d2.consumedCost, 110);
      assert.equal(d2.avgHomeMeal, 11);
    } finally { app.close(); }
  });

  it('supports the 4 new low-sodium dry-spice recipes (paprika beef, basil beef, orleans chicken, lemon herb chicken)', async () => {
    const cNew = F.cycle({
      sel: { beef_paprika: 2, beef_basil: 2, chicken_orleans: 2, chicken_lemon_herb: 2 },
      vegMap: {},
      flex: { flex_bbq: 0, flex_hotpot: 0, flex_noodle: 0, flex_lamb: 0, flex_eatout: 0 },
    });
    const app = await loadApp({
      today: '2026-03-02',
      storage: { meal_prep_pwa_v14: F.state({ cycles: [cNew] }) },
    });
    try {
      const { T } = app;
      const d = T.calcCycle(T.state.cycles[0]);
      assert.equal(d.redM, 4);
      assert.equal(d.whiteM, 4);
      assert.equal(d.selectedRecipes.length, 4);
      // All 4 new dishes keep female standard single-box sodium under 700mg!
      d.selectedRecipes.forEach(r => {
        const g0 = r.groupDetails[0];
        assert.ok(g0.kcal > 450 && g0.kcal < 600, `${r.id} kcal ${g0.kcal}`);
        assert.ok(g0.na > 500 && g0.na < 700, `${r.id} na ${g0.na}`);
      });

      // Cook plan auto-scales seasoning weights to planned raw meat (2 meals * 360g = 720g)
      const orlCard0 = d.cookPlan.find(x => x.id === 'chicken_orleans');
      assert.match(orlCard0.steps[0].d, /按 720g 换算：烟熏红椒粉 10\.8g/);

      // Updating actual raw meat (cookRaw = 1650g) automatically rescales all seasoning weights!
      T.state.cycles[0].cookRaw.chicken_orleans = { used: 1650, deducted: 1650 };
      const dScaled = T.calcCycle(T.state.cycles[0]);
      const orlCard1 = dScaled.cookPlan.find(x => x.id === 'chicken_orleans');
      assert.match(orlCard1.steps[0].d, /按 1650g 换算：烟熏红椒粉 24\.8g/);
      assert.match(orlCard1.steps[0].d, /盐 6\.6g/);
    } finally { app.close(); }
  });

  it('excludes 7 untracked seasoning/flex items from stock, shopping, inventory & recipe buy list while keeping nutrition and cook scaling', async () => {
    const untracked = ['taco_mix', 'teriyaki_sauce', 'curry_block', 'gochujang', 'kewpie_half', 'noodles', 'hotpot_base'];
    const cAll = F.cycle({
      sel: { beef_curry: 2, beef_teriyaki: 2, chicken_taco: 2, beef_bibimbap: 2, tuna_kewpie: 2 },
      flex: { flex_bbq: 1, flex_hotpot: 1, flex_noodle: 1, flex_lamb: 0, flex_eatout: 0 },
    });
    const app = await loadApp({
      today: '2026-03-02',
      storage: { meal_prep_pwa_v14: F.state({ cycles: [cAll] }) },
    });
    try {
      const { APP, T, text } = app;
      const d = T.calcCycle(T.state.cycles[0]);

      untracked.forEach(id => {
        assert.equal(T.ITEMS[id].untracked, true, `${id} should be marked untracked`);
        assert.equal(T.state.stock[id], undefined, `${id} should not exist in state.stock`);
        assert.equal(T.state.prices[id], undefined, `${id} should not exist in state.prices`);
        assert.equal(d.allRows.find(r => r.id === id), undefined, `${id} should not appear in shopping rows`);
      });

      // Inventory modal must not list any of the 7 untracked items
      APP.openModal('inv');
      const invHtml = text('modal-card');
      assert.ok(!invHtml.includes('Taco 调味粉'));
      assert.ok(!invHtml.includes('Daisho 日式烤肉酱'));
      assert.ok(!invHtml.includes('中辛咖喱块'));
      assert.ok(!invHtml.includes('韩式辣酱 (500g/盒)'));
      assert.ok(!invHtml.includes('丘比半脂蛋黄酱'));
      assert.ok(!invHtml.includes('方便面 (按包计)'));
      assert.ok(!invHtml.includes('火锅/麻辣烫底料'));

      // Recipe detail modal excludes untracked sauces from purchase list, keeps meat & cooking desc
      APP.openModal('rec', 'chicken_taco');
      const recHtml = text('modal-card');
      assert.ok(recHtml.includes('去骨带皮鸡腿肉'));
      assert.ok(!recHtml.includes('Taco 调味粉 (30g/包)'));
      assert.ok(recHtml.includes('WWS Taco 调味粉'));

      // Nutrition STILL includes the 7 untracked seasonings/flex extras accurately!
      const curry = d.selectedRecipes.find(r => r.id === 'beef_curry');
      const bibim = d.selectedRecipes.find(r => r.id === 'beef_bibimbap');
      const kewp = d.selectedRecipes.find(r => r.id === 'tuna_kewpie');
      assert.ok(curry.groupDetails[0].na > 1200, 'curry sodium still includes S&B curry block');
      assert.ok(bibim.groupDetails[0].na > 900, 'bibimbap sodium still includes gochujang + sauce');
      assert.ok(kewp.groupDetails[0].f > 6, 'tuna_kewpie fat still includes kewpie_half');
      const noodleMac = T.calcFlexMacrosForMember('flex_noodle', 3).mac;
      assert.ok(noodleMac.kcal > 600 && noodleMac.na > 1300, 'flex_noodle macros still include instant noodles');
      const hotpotMac = T.calcFlexMacrosForMember('flex_hotpot', 3).mac;
      assert.ok(hotpotMac.na > 900, 'flex_hotpot macros still include hotpot_base');

      // Cooking seasoning scaling still works for teriyaki & curry/taco
      assert.ok(d.bt && d.bt.mMl > 0 && d.bt.gMax > 0);
      const curryCard = d.cookPlan.find(x => x.id === 'beef_curry');
      assert.match(curryCard.steps[0].d, /S&B中辛咖喱块 144g/);
    } finally { app.close(); }
  });

  it('supports ALDI frozen cauliflower shared stock with BBQ cumin & Mala dry-mix seasonings, proportional scaling, nutrition & pack deduction', async () => {
    // 3 members total veg per meal = 150 + 150 + 180 = 480g.
    // Dish 1 (beef_braised, 2 meals) -> veg_cauli_bbq only => 960g (0.96kg)
    // Dish 2 (chicken_garlic, 2 meals) -> veg_cauli_mala + veg_med => 480g mala (0.48kg) + 480g med
    // Combined raw Aldi cauliflower need = 960 + 480 = 1440g => 3 bags (500g/bag @ $2.59 = $7.77)
    const cCauli = F.cycle({
      sel: { beef_braised: 2, chicken_garlic: 2 },
      vegMap: {
        beef_braised: ['veg_cauli_bbq'],
        chicken_garlic: ['veg_med', 'veg_cauli_mala'],
      },
      flex: { flex_bbq: 0, flex_hotpot: 0, flex_noodle: 0, flex_lamb: 0, flex_eatout: 0 },
    });
    const app = await loadApp({
      today: '2026-03-02',
      storage: {
        meal_prep_pwa_v14: F.state({
          stock: { ...F.state().stock, veg_cauliflower: 2000 },
          cycles: [cCauli],
        }),
      },
    });
    try {
      const { APP, T, text } = app;
      const c = T.state.cycles[0];
      const d = T.calcCycle(c);

      // 1. Single shared Aldi frozen cauliflower item in ITEMS & shopping need
      assert.equal(T.ITEMS.veg_cauliflower.store, 'Aldi');
      assert.equal(T.ITEMS.veg_cauliflower.packSize, 500);
      assert.equal(T.ITEMS.veg_cauliflower.price, 2.59);
      const cauliRow = d.allRows.find(r => r.id === 'veg_cauliflower');
      assert.ok(cauliRow);
      assert.equal(cauliRow.need, 1440);
      assert.equal(cauliRow.formula, '孜然白花菜960g + 麻辣白花菜480g');
      // With 0 stock -> suggests 3 bags @ $2.59 = $7.77
      T.state.stock.veg_cauliflower = 0;
      const dZero = T.calcCycle(c);
      const zeroRow = dZero.allRows.find(r => r.id === 'veg_cauliflower');
      assert.equal(zeroRow.suggestPacks, 3);
      assert.equal(zeroRow.est, 7.77);
      T.state.stock.veg_cauliflower = 2000;

      // 2. Proportional seasoning calculations for BBQ (0.96kg) & Mala (0.48kg)
      assert.equal(d.vegS.diyKg, 1.44);
      assert.equal(d.vegS.garlicKg, 0);
      assert.equal(d.vegS.eCauliBbq, 0.96);
      assert.equal(d.vegS.eCauliMala, 0.48);
      assert.equal(d.vegS.cauliBbq.oilTot, '13 g'); // round(0.96 * 14)
      assert.equal(d.vegS.cauliBbq.rows.find(r => r.n === '细盐').tot, '4.8 g');
      assert.equal(d.vegS.cauliBbq.rows.find(r => r.n === '孜然粉').tot, '2.9 g');
      assert.equal(d.vegS.cauliBbq.rows.find(r => r.n === '辣椒面 (可选)').tot, '1.4–1.9 g');
      assert.equal(d.vegS.cauliMala.oilTot, '6–7 g'); // round(0.48*12)=6, round(0.48*14)=7
      assert.equal(d.vegS.cauliMala.rows.find(r => r.n === '细盐').tot, '1.9 g');
      assert.equal(d.vegS.cauliMala.rows.find(r => r.n === '花椒粉').tot, '0.5 g');
      assert.equal(d.vegS.cauliMala.dryTot, '8.2 g'); // 0.48 * 17.0 = 8.16 -> 8.2

      // 3. Nutrition differs between BBQ (42kcal, 240mg Na/100g) & Mala (40kcal, 200mg Na/100g), and responds to vegUmami toggle
      const bbqMac = T.macrosOf('veg_cauli_bbq', 100);
      const malaMac = T.macrosOf('veg_cauli_mala', 100);
      assert.equal(bbqMac.kcal, 42);
      assert.equal(bbqMac.na, 240);
      assert.equal(malaMac.kcal, 40);
      assert.equal(malaMac.na, 200);
      const braisedWithUmami = d.selectedRecipes.find(r => r.id === 'beef_braised').groupDetails[0];
      c.vegUmami = false;
      const dNoUmami = T.calcCycle(c);
      const braisedNoUmami = dNoUmami.selectedRecipes.find(r => r.id === 'beef_braised').groupDetails[0];
      // 150g BBQ cauliflower without umami drops sodium by round(25 * 1.5) = 38mg (or 37mg depending on rounding)
      assert.ok(braisedWithUmami.na - braisedNoUmami.na >= 37 && braisedWithUmami.na - braisedNoUmami.na <= 38);
      assert.equal(dNoUmami.vegS.cauliMala.dryTot, '6.2 g'); // 0.48 * 13.0 = 6.24 -> 6.2
      c.vegUmami = true;

      // 4. Pack tab renders both cauliflower seasoning cards, deducts shared veg_cauliflower stock per batch, unlocks matching dish, and avoids archive double-deduction
      APP.openCycle(c.id);
      APP.setTab('pack');
      const packTxt = text();
      assert.ok(packTxt.includes('烧烤孜然椒盐版'));
      assert.ok(packTxt.includes('麻辣香锅干拌版'));
      assert.ok(!packTxt.includes('万能蒜香版')); // no broccoli/beans selected

      // Mark all meat & rice done so only veg blocks packReady
      d.cookPlan.filter(x => x.kind === 'rice' || x.kind === 'recipe').forEach(card => {
        card.steps.forEach(s => {
          if (s.kind === 'raw') c.cookRaw[s.rid] = { used: 1000, deducted: 0 };
          else if (s.kind === 'weigh') c.cookWeight[s.rid] = 800;
          else c.stepsDone[s.id] = true;
        });
      });

      // Check batch 0 (孜然白花菜 0.96kg) -> deducts 960g from shared veg_cauliflower (2000 -> 1040), unlocks ONLY beef_braised!
      APP.toggleVegBatch(0);
      assert.equal(T.state.stock.veg_cauliflower, 1040);
      let dAfter0 = T.calcCycle(c);
      assert.deepEqual(plain(dAfter0.packStatus.readyIds), ['beef_braised']);
      assert.equal(dAfter0.packStatus.vegTip.vegKey, 'veg_cauli_mala');

      // Check batch 1 (麻辣白花菜 0.48kg) -> deducts 480g from shared veg_cauliflower (1040 -> 560), unlocks chicken_garlic too!
      APP.toggleVegBatch(1);
      assert.equal(T.state.stock.veg_cauliflower, 560);
      let dAfter1 = T.calcCycle(c);
      assert.deepEqual(plain(dAfter1.packStatus.readyIds).sort(), ['beef_braised', 'chicken_garlic']);

      // Archive does NOT double-deduct veg_cauliflower (stays 560g) and calendar keeps both flavors!
      APP.executeArchive(c.id, false);
      assert.equal(T.state.stock.veg_cauliflower, 560);
      assert.equal(c.deducted.stock.veg_cauliflower, undefined);
      const calVegs = Object.values(T.state.calendar).flatMap(day => [day.lunch, day.dinner]).filter(Boolean).flatMap(e => e.vegs || []);
      assert.ok(calVegs.includes('veg_cauli_bbq'));
      assert.ok(calVegs.includes('veg_cauli_mala'));
    } finally { app.close(); }
  });

  it('scales chicken_teriyaki, beef_pepper, chicken_taco and beef_mala_slice with exact ratios and steps', async () => {
    const cTest = F.cycle({
      sel: { chicken_teriyaki: 5, beef_pepper: 4, chicken_taco: 6, beef_mala_slice: 4 },
      vegMap: {},
      cookRaw: {
        beef_pepper: { used: 1500, deducted: 0 },
        chicken_taco: { used: 2200, deducted: 0 },
        beef_mala_slice: { used: 1500, deducted: 0 },
      },
      flex: { flex_bbq: 0, flex_hotpot: 0, flex_noodle: 0, flex_lamb: 0, flex_eatout: 0 },
    });
    const app = await loadApp({
      today: '2026-03-02',
      storage: { meal_prep_pwa_v14: F.state({ cycles: [cTest] }) },
    });
    try {
      const { T } = app;
      const d = T.calcCycle(T.state.cycles[0]);

      // 1. chicken_teriyaki at 1800g -> 162–180g Daisho, 0g oil/salt, 180°C drain tip
      const ctCard = d.cookPlan.find(x => x.id === 'chicken_teriyaki');
      assert.match(ctCard.steps[0].d, /按 1800g 换算：Daisho日式烤肉酱 162–180g/);
      assert.match(ctCard.steps[0].d, /不放油、不放盐/);
      assert.match(ctCard.steps[1].d, /180°C/);
      assert.match(ctCard.steps[1].d, /抖掉浮酱/);

      // 2. beef_pepper at 1500g -> 18–22.5g oil, 7.5g salt, 4.5–5.3g pepper, 9g garlic, 3g sugar, 180°C 18min
      const bpCard = d.cookPlan.find(x => x.id === 'beef_pepper');
      assert.match(bpCard.steps[0].t, /先油后粉/);
      assert.match(bpCard.steps[0].d, /按 1500g 换算：橄榄油\/食用油 18–22\.5g \+ 细盐 7\.5g \+ 黑胡椒碎 4\.5–5\.3g \+ 大蒜粉 9g \+ 白糖\/代糖\(可选\) 3g/);
      assert.match(bpCard.steps[1].d, /180°C 500g\/批空炸 18 分钟/);

      // 3. chicken_taco at 2200g -> 17.6–26.4g oil, 35.2g(1包) WWS Taco mix, 7.7–8.8g salt, 6.6g cumin, 3.3g pepper, 180°C 18min
      const tkCard = d.cookPlan.find(x => x.id === 'chicken_taco');
      assert.match(tkCard.steps[0].t, /先油后粉/);
      assert.match(tkCard.steps[0].d, /按 2200g 换算：橄榄油\(带皮\/去皮\) 17\.6–26\.4g \+ WWS Taco粉 35\.2g\(1包\) \+ 细盐 7\.7–8\.8g \+ 孜然粉 6\.6g \+ 黑胡椒 3\.3g/);
      assert.match(tkCard.steps[1].d, /180°C 500g\/批空炸 18 分钟/);

      // 4. beef_mala_slice at 1500g -> 3 stove steps + weigh (4 steps total), 15g oil, 65–70g base, 12ml regular soy, 9g garlic, 7.5g sugar
      const bmCard = d.cookPlan.find(x => x.id === 'beef_mala_slice');
      assert.equal(bmCard.steps.length, 4);
      assert.match(bmCard.steps[0].t, /控水拌油/);
      assert.match(bmCard.steps[0].d, /食用油 15g/);
      assert.match(bmCard.steps[0].d, /火锅底料 65–70g/);
      assert.match(bmCard.steps[1].t, /大火快炒/);
      assert.match(bmCard.steps[2].t, /化料裹汁/);
      assert.match(bmCard.steps[2].d, /生抽 12ml.*大蒜粉 9g.*糖 7\.5g/);
      assert.ok(!bmCard.steps[2].d.includes('减盐'));

      // Nutrition sanity: untracked seasonings still excluded from shop, macros accurate
      assert.equal(d.allRows.find(r => r.id === 'hotpot_base'), undefined);
      assert.equal(d.allRows.find(r => r.id === 'teriyaki_sauce'), undefined);
      assert.equal(d.allRows.find(r => r.id === 'taco_mix'), undefined);
      const bmBox = d.selectedRecipes.find(r => r.id === 'beef_mala_slice').groupDetails[0];
      assert.ok(bmBox.kcal > 480 && bmBox.kcal < 560, `bmBox kcal ${bmBox.kcal}`);
      assert.ok(bmBox.na > 550 && bmBox.na < 750, `bmBox na ${bmBox.na}`);
    } finally { app.close(); }
  });
});
