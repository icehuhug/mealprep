'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, plain } = require('./harness');
const F = require('./fixtures');

describe('APP UI & workflow flows', () => {
  it('creates, edits dates, clones, and deletes cycles', async () => {
    const app = await loadApp({
      today: '2026-03-02',
      storage: { meal_prep_pwa_v14: F.state() },
    });
    try {
      const { APP, T, $ } = app;
      assert.equal(app.errors.length, 0);
      assert.equal($('brand-btn').textContent, '🥗 备菜助手');
      // Default home tab is Calendar; switching to cycles shows 备餐周期记录
      assert.equal(T.ui.homeTab, 'cal');
      APP.setHomeTab('cycles');
      assert.match(app.text(), /备餐周期记录/);

      // Create new 7-day cycle
      APP.openModal('new');
      APP.setNewDays(7, null);
      assert.equal($('ns-a').value, '2026-03-02');
      assert.equal($('ns-b').value, '2026-03-08');
      APP.createNewCycle();
      assert.equal(T.state.cycles.length, 2);
      const created = T.state.cycles[0];
      assert.equal(created.days, 7);
      assert.equal(T.ui.activeCycleId, created.id);
      assert.equal(T.ui.tab, 'menu');

      // Verify 4-tab order: menu -> shop -> cook -> pack
      const tabIds = Array.from(app.document.querySelectorAll('.tabs button')).map(b => b.id);
      assert.deepEqual(tabIds, ['tab-menu', 'tab-shop', 'tab-cook', 'tab-pack']);

      // Edit dates to 21 days with yogurtDays sync
      APP.openModal('edit_date', created.id);
      APP.setEditDays(21, null);
      APP.saveEditDate(created.id);
      assert.equal(created.days, 21);
      assert.equal(created.yogurtDays, 21);

      // Clone & delete
      APP.cloneCycle(created.id);
      assert.equal(T.state.cycles.length, 3);
      const clonedId = T.state.cycles[0].id;
      APP.deleteCycle(clonedId);
      assert.equal(T.state.cycles.length, 2);
      assert.equal(T.ui.activeCycleId, null);
    } finally { app.close(); }
  });

  it('menu tab actions update selection, vegs, flex meals, and yogurt days', async () => {
    const app = await loadApp({
      today: '2026-03-02',
      storage: { meal_prep_pwa_v14: F.state() },
    });
    try {
      const { APP, T } = app;
      const c = T.state.cycles[0];
      APP.openCycle(c.id);

      APP.adjRec('beef_curry', 2);
      assert.equal(c.sel.beef_curry, 2);
      assert.deepEqual(plain(c.vegMap.beef_curry), ['veg_med', 'veg_broccoli']);

      // Toggle veg off until 1 remains, then guard prevents removing last
      APP.toggleVeg('beef_curry', 'veg_med');
      assert.deepEqual(plain(c.vegMap.beef_curry), ['veg_broccoli']);
      APP.toggleVeg('beef_curry', 'veg_broccoli');
      assert.deepEqual(plain(c.vegMap.beef_curry), ['veg_broccoli']);
      assert.match(app.toast(), /至少保留1种蔬菜/);

      // Clear & fillGap
      APP.clearSel();
      assert.deepEqual(plain(c.sel), {});
      APP.fillGap(); // gap was 28 - 10 = 18
      assert.equal(c.flex.flex_eatout, 20);

      // randMenu sets 2 red + 2 white totaling min(18, days*2)
      APP.randMenu();
      const totalSelected = Object.values(c.sel).reduce((a, b) => a + b, 0);
      assert.equal(totalSelected, 18);

      // Yogurt days cannot go below 1
      c.yogurtDays = 1;
      APP.adjYogurtDays(-1);
      assert.equal(c.yogurtDays, 1);
      APP.adjYogurtDays(2);
      assert.equal(c.yogurtDays, 3);
    } finally { app.close(); }
  });

  it('shop buy modal updates stock, syncs price, handles re-edit delta, and unchecks cleanly', async () => {
    const app = await loadApp({
      today: '2026-03-02',
      storage: { meal_prep_pwa_v14: F.state() },
    });
    try {
      const { APP, T } = app;
      const c = T.state.cycles[0];
      APP.openCycle(c.id);
      // Switch to Shop tab: no longer displays 均$/餐; shows 已购进度
      APP.setTab('shop');
      assert.doesNotMatch(app.text(), /均\$/);
      assert.match(app.text(), /已购进度/);

      // Buy packaged item (oats: 1000g/袋, need 1260g -> suggest 2 bags)
      APP.openBuyModal('oats');
      assert.equal(T.ui.buyDraft.mode, 'pack');
      assert.equal(T.ui.buyDraft.qty, 2);

      // Switch pack <-> base mode
      APP.setBuyMode('base');
      assert.equal(T.ui.buyDraft.qty, 2000);
      APP.setBuyMode('pack');
      assert.equal(T.ui.buyDraft.qty, 2);

      // Step qty to 3 bags, set custom cost $7.50, sync price
      APP.stepBuyQty(1);
      assert.equal(T.ui.buyDraft.qty, 3);
      APP.onBuyCostInput('7.50');
      APP.setBuySyncPrice(true);
      APP.saveBuy();

      assert.equal(T.state.stock.oats, 3000);
      assert.equal(T.state.prices.oats, 2.5);
      assert.deepEqual(plain(c.bought.oats), { qty: 3000, cost: 7.5, mode: 'pack' });

      // Re-edit to 2 bags -> stock adjusts by delta (-1000)
      APP.openBuyModal('oats');
      APP.stepBuyQty(-1);
      APP.saveBuy();
      assert.equal(T.state.stock.oats, 2000);

      // Uncheck -> reverts stock back to 0 and removes bought record
      APP.openBuyModal('oats');
      APP.uncheckBuy();
      assert.equal(T.state.stock.oats, 0);
      assert.equal(c.bought.oats, undefined);
    } finally { app.close(); }
  });

  it('cook tab: raw meat modal deducts/restores stock, weigh modal updates Pack per-box cooked weight, veg jumps to pack', async () => {
    const app = await loadApp({
      today: '2026-03-02',
      storage: { meal_prep_pwa_v14: F.state({ stock: { ...F.state().stock, chicken_thigh: 500 } }) },
    });
    try {
      const { APP, T } = app;
      const c = T.state.cycles[0];
      APP.openCycle(c.id);

      // Buy 2300g chicken (planned is 2160g for 6 meals * 360g) -> stock becomes 2800g
      APP.setTab('shop');
      APP.openBuyModal('chicken_thigh');
      APP.onBuyQtyInput('2300');
      APP.saveBuy();
      assert.equal(T.state.stock.chicken_thigh, 2800);

      // Switch to Cook tab & expand chicken_taco
      APP.setTab('cook');
      assert.match(app.text(), /煮米饭/);
      assert.match(app.text(), /预制蔬菜/);
      APP.toggleCookCard('chicken_taco');
      assert.equal(T.ui.expandedCook.chicken_taco, true);

      // Step 1: open raw meat modal, choose 2300g -> deducts 2300g immediately (stock 2800 -> 500)
      APP.openCookRawModal('chicken_taco');
      assert.equal(T.ui.modal, 'cook_raw');
      APP.setCookDraftQty(2300);
      APP.saveCookRaw();
      assert.equal(T.state.stock.chicken_thigh, 500);
      assert.deepEqual(plain(c.cookRaw.chicken_taco), { used: 2300, deducted: 2300 });

      // Uncheck prep step -> restores exact 2300g back to stock (500 -> 2800)
      APP.uncheckCookRaw('chicken_taco');
      assert.equal(T.state.stock.chicken_thigh, 2800);
      assert.equal(c.cookRaw.chicken_taco, undefined);

      // Re-confirm 2300g -> stock back to 500
      APP.openCookRawModal('chicken_taco');
      APP.setCookDraftQty(2300);
      APP.saveCookRaw();
      assert.equal(T.state.stock.chicken_thigh, 500);

      // Rice pot checkbox toggles cleanly
      APP.toggleCookStep('r1');
      assert.equal(c.stepsDone.r1, true);

      // Final step: weigh cooked chicken = 1620g (18 boxes total, equal 120g/person -> 90g cooked/box)
      APP.openCookWeighModal('chicken_taco');
      assert.equal(T.ui.modal, 'cook_weigh');
      APP.setCookDraftQty(1620);
      APP.saveCookWeigh();
      assert.equal(c.cookWeight.chicken_taco, 1620);

      // Veg card jumps straight to Pack tab & Pack tab shows per-box cooked weight 90g and consumed cost card!
      APP.jumpToVegCard();
      assert.equal(T.ui.tab, 'pack');
      assert.ok(app.$('veg-seasoning-card'));
      assert.match(app.text(), /本期实际消耗成本/);
      assert.match(app.text(), /26顿/); // 28 planned - 2 eatout = 26 home meals
      assert.match(app.text(), /总熟重 1620g/);
      assert.match(app.text(), /熟肉90g/);

      // Archiving does NOT double-deduct chicken_thigh (keeps remaining 500g stock!)
      APP.executeArchive(c.id, false);
      assert.equal(T.state.stock.chicken_thigh, 500);
      assert.equal(c.deducted.stock.chicken_thigh, undefined);
    } finally { app.close(); }
  });

  it('removing a recipe on Menu tab restores any stock deducted during cooking', async () => {
    const app = await loadApp({
      today: '2026-03-02',
      storage: { meal_prep_pwa_v14: F.state({ stock: { ...F.state().stock, shrimp: 1500 } }) },
    });
    try {
      const { APP, T } = app;
      const c = T.state.cycles[0];
      APP.openCycle(c.id);
      APP.openCookRawModal('shrimp_pepper');
      APP.setCookDraftQty(1200);
      APP.saveCookRaw();
      assert.equal(T.state.stock.shrimp, 300);

      // Reduce shrimp_pepper from 3 to 0 -> restores 1200g
      APP.adjRec('shrimp_pepper', -3);
      assert.equal(T.state.stock.shrimp, 1500);
      assert.equal(c.cookRaw.shrimp_pepper, undefined);
    } finally { app.close(); }
  });

  it('archive deducts stock & locks cycle; unarchive restores deducted stock', async () => {
    const app = await loadApp({
      today: '2026-03-02',
      storage: {
        meal_prep_pwa_v14: F.state({
          stock: { ...F.state().stock, beef: 6000, rice: 5000 },
        }),
      },
    });
    try {
      const { APP, T } = app;
      const c = T.state.cycles[0];
      APP.openCycle(c.id);

      // Incomplete cycle -> opens archive_warn modal
      APP.tryArchive(c.id);
      assert.equal(T.ui.modal, 'archive_warn');
      assert.equal(c.archived, false);

      // Confirm archive: deducts box raw ingredients & adds boxStock; does NOT deduct yogurt/semiStock (settled on Calendar!)
      APP.executeArchive(c.id, false);
      assert.equal(c.archived, true);
      assert.equal(T.state.stock.beef, 6000 - 5340);
      assert.equal(T.state.stock.rice, 5000 - 3960);
      assert.equal(T.state.semiStock.semi_bbq_beef, 1); // preserved until eaten on Calendar!
      assert.equal(T.state.boxStock.beef_braised, 5);
      assert.equal(T.state.boxStock.chicken_taco, 6);
      assert.equal(Object.keys(T.state.calendar).length, 14);
      assert.ok(c.snapshot && c.snapshot.personnel.length === 3);

      // Archived cycle rejects mutations
      const prevSel = plain(c.sel);
      APP.adjRec('beef_braised', 1);
      assert.deepEqual(plain(c.sel), prevSel);

      // Unarchive with restore checked -> restores deducted stock, removes added boxStock and calendar days
      APP.openModal('unarchive', c.id);
      APP.executeUnarchive(c.id);
      assert.equal(c.archived, false);
      assert.equal(c.snapshot, null);
      assert.equal(c.deducted, null);
      assert.equal(T.state.stock.beef, 6000);
      assert.equal(T.state.stock.rice, 5000);
      assert.equal(T.state.semiStock.semi_bbq_beef, 1);
      assert.equal(T.state.boxStock.beef_braised, undefined);
      assert.equal(Object.keys(T.state.calendar).length, 0);
    } finally { app.close(); }
  });

  it('pack toggleAll and inventory/personnel actions work', async () => {
    const app = await loadApp({
      today: '2026-03-02',
      storage: { meal_prep_pwa_v14: F.state({ stock: { ...F.state().stock, beef: 600 } }) },
    });
    try {
      const { APP, T } = app;
      const c = T.state.cycles[0];
      APP.openCycle(c.id);

      // Pack toggleAll
      APP.setTab('pack');
      APP.toggleAllPack();
      assert.equal(T.getTabStatus(c, T.calcCycle(c)).packDone, true);
      APP.toggleAllPack();
      assert.equal(T.getTabStatus(c, T.calcCycle(c)).packDone, false);

      // Inventory modal no longer has 生肉划转 button; setSemi updates semiStock directly
      APP.openModal('inv');
      assert.doesNotMatch(app.text('modal-card'), /生肉划转/);
      assert.equal(APP.convertToSemi, undefined);
      APP.setSemi('semi_bbq_beef', 3);
      assert.equal(T.state.semiStock.semi_bbq_beef, 3);
      APP.closeModal();

      // Personnel add / edit / copy yogurt / delete guard
      APP.addMem();
      assert.equal(T.state.personnel.length, 4);
      APP.setMemYog(0, 'oats', 50);
      APP.copyMemYogAll(0);
      assert.ok(T.state.personnel.every(m => m.yogurt.oats === 50));
      APP.delMem(3);
      APP.delMem(2);
      APP.delMem(1);
      APP.delMem(0); // cannot delete last member
      assert.equal(T.state.personnel.length, 1);
    } finally { app.close(); }
  });

  it('pushGist and pullGist sync via mocked fetch without leaking token', async () => {
    const calls = [];
    const remoteState = F.state({ stock: { ...F.state().stock, beef: 1234 } });
    const mockFetch = async (url, init = {}) => {
      calls.push({ url, method: init.method || 'GET', body: init.body });
      if (init.method === 'POST') {
        return { ok: true, status: 201, json: async () => ({ id: 'new_gist_99' }) };
      }
      if (url === 'https://api.github.com/gists/new_gist_99') {
        return {
          ok: true, status: 200,
          json: async () => ({
            id: 'new_gist_99',
            files: { 'meal_prep_sync_data.json': { content: JSON.stringify(remoteState) } },
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };

    const app = await loadApp({
      today: '2026-03-02',
      storage: { meal_prep_pwa_v14: F.state() },
      fetch: mockFetch,
    });
    try {
      const { APP, T, $ } = app;
      APP.openModal('sync');
      $('g-tk').value = 'ghp_' + 'Z'.repeat(30);
      APP.gistPush();
      await new Promise(r => setTimeout(r, 20));

      assert.equal(calls.length, 1);
      assert.equal(calls[0].method, 'POST');
      assert.ok(!calls[0].body.includes('ghp_'));
      assert.equal(T.getGhAuth().id, 'new_gist_99');

      // Pull back remote state
      APP.gistPull();
      await new Promise(r => setTimeout(r, 20));
      assert.equal(T.state.stock.beef, 1234);
    } finally { app.close(); }
  });

  it('escapes member names and cycle ids in HTML to prevent XSS (B1)', async () => {
    const xssName = '<img src=x onerror="window.__xss=1">';
    const xssId = "c_1'><img src=x onerror=window.__xss=2>";
    const st = F.state({
      personnel: [{ ...F.personnel()[0], name: xssName }],
      cycles: [F.cycle({ id: xssId })],
    });
    const app = await loadApp({ today: '2026-03-02', storage: { meal_prep_pwa_v14: st } });
    try {
      const { APP, document, window } = app;
      assert.equal(document.querySelector('img'), null);
      assert.equal(window.__xss, undefined);

      APP.openCycle(xssId);
      APP.setTab('pack');
      assert.equal(document.querySelector('img'), null);
      assert.match(app.text(), /<img src=x/);
    } finally { app.close(); }
  });

  it('cook tab: semi-beef slicing converts raw beef to hotpot rolls & bbq packs, restores on uncheck, and avoids archive double-deduction', async () => {
    // Default cycle needs 2 bbq (have 1 -> add 1) & 18 rolls (have 2 -> add 16) => suggested 2100g raw beef
    const app = await loadApp({
      today: '2026-03-02',
      storage: { meal_prep_pwa_v14: F.state({ stock: { ...F.state().stock, beef: 6000 } }) },
    });
    try {
      const { APP, T } = app;
      const c = T.state.cycles[0];
      APP.openCycle(c.id);
      APP.setTab('cook');
      assert.match(app.text(), /切片牛肉 \/ 烧烤牛肉片/);

      // Open modal -> pre-filled with suggested 2100g, 16 rolls, 1 bbq
      APP.openSemiBeefModal();
      assert.equal(T.ui.modal, 'cook_semi_beef');
      assert.deepEqual(plain(T.ui.cookDraft), { rawG: 2100, rolls: 16, bbq: 1 });

      // Adjust to 2300g raw beef yielding 18 rolls + 1 bbq pack -> settles inventory immediately
      APP.setSemiBeefField('rawG', 2300);
      APP.setSemiBeefField('rolls', 18);
      APP.saveSemiBeef();
      assert.equal(T.state.stock.beef, 6000 - 2300);
      assert.equal(T.state.semiStock.semi_beef_roll, 2 + 18);
      assert.equal(T.state.semiStock.semi_bbq_beef, 1 + 1);
      assert.deepEqual(plain(c.cookSemiBeef), { rawG: 2300, deducted: 2300, rolls: 18, bbq: 1 });

      // Uncheck -> restores raw beef and reverts semi-finished packs cleanly
      APP.uncheckSemiBeef();
      assert.equal(T.state.stock.beef, 6000);
      assert.equal(T.state.semiStock.semi_beef_roll, 2);
      assert.equal(T.state.semiStock.semi_bbq_beef, 1);
      assert.equal(c.cookSemiBeef, null);

      // Archiving does NOT double-deduct beef; semiStock stays intact until checked on Calendar!
      APP.openSemiBeefModal();
      APP.setSemiBeefField('rawG', 2300);
      APP.setSemiBeefField('rolls', 18);
      APP.saveSemiBeef();
      APP.executeArchive(c.id, false);
      assert.equal(T.state.stock.beef, 6000 - 2300 - 3240);
      assert.equal(T.state.semiStock.semi_beef_roll, 20);
      assert.equal(T.state.semiStock.semi_bbq_beef, 2);
    } finally { app.close(); }
  });

  it('pack tab highlights only ready dishes after deducting packed rice & veg pools, and recommends next veg to season', async () => {
    const app = await loadApp({
      today: '2026-03-02',
      storage: { meal_prep_pwa_v14: F.state() },
    });
    try {
      const { APP, T, document } = app;
      const c = T.state.cycles[0];
      APP.openCycle(c.id);

      // Helper to mark all cook steps of a recipe done
      const finishCookDish = rid => {
        const d = T.calcCycle(c);
        const card = d.cookPlan.find(x => x.id === rid);
        card.steps.forEach(s => {
          if (s.kind === 'raw') c.cookRaw[rid] = { used: 1000, deducted: 0 };
          else if (s.kind === 'weigh') c.cookWeight[rid] = 800;
          else c.stepsDone[s.id] = true;
        });
      };

      // Cook rice pots r1 (1500g -> 3150g) + r3 (960g -> 2016g) = 5166g cooked rice, and finish beef_teriyaki (needs 1848g rice, 960g beans) + beef_braised (needs 2310g rice, 1200g broc) + shrimp_pepper (needs 1386g rice, 720g broc)
      c.stepsDone.r1 = true;
      c.stepsDone.r3 = true;
      finishCookDish('beef_teriyaki');
      finishCookDish('beef_braised');
      finishCookDish('shrimp_pepper');

      // Initially 0 veg seasoned -> nothing ready; vegTip recommends a batch that immediately unlocks a dish (四季豆 #1 1kg unlocks beef_teriyaki 960g, or 西蓝花 #4 1kg unlocks shrimp_pepper 720g)
      let d = T.calcCycle(c);
      assert.equal(d.packStatus.cookedRiceDoneG, 5166);
      assert.equal(d.packStatus.remCookedRiceG, 5166);
      assert.deepEqual(plain(d.packStatus.readyIds), []);
      assert.ok(d.packStatus.vegTip);
      assert.ok(d.packStatus.vegTip.unlockNames.length >= 1);

      // Season batch 0 (四季豆 #1, 1kg = 1000g) -> beef_teriyaki (needs 960g beans) becomes ready & highlighted!
      APP.setTab('pack');
      APP.toggleVegBatch(0);
      d = T.calcCycle(c);
      assert.deepEqual(plain(d.packStatus.readyIds), ['beef_teriyaki']);
      assert.equal(document.querySelectorAll('.shop-row-btn.ready').length, 1);
      assert.match(app.text(), /当前可立即分装 \(1道\)/);
      // Now vegTip recommends 西蓝花 (unlocks shrimp_pepper!)
      assert.equal(d.packStatus.vegTip.vegKey, 'veg_broccoli');
      assert.ok(d.packStatus.vegTip.unlockNames.includes('椒盐干煎虾'));

      // Pack beef_teriyaki -> deducts 1848g rice (5166 -> 3318g) and 960g beans (1000 -> 40g)
      APP.toggleDishPack('beef_teriyaki');
      d = T.calcCycle(c);
      assert.equal(d.packStatus.packedRiceG, 1848);
      assert.equal(d.packStatus.remCookedRiceG, 3318);
      assert.equal(d.packStatus.remVegG.veg_beans, 40);
      assert.deepEqual(plain(d.packStatus.readyIds), []);

      // Season 2 broccoli batches (indices 3 and 4, 1kg each = 2000g) -> both beef_braised (2310g rice, 1200g broc) and shrimp_pepper (1386g rice, 720g broc) are individually ready with 3318g rice & 2000g broc
      const brocIndices = d.vegS.batches.map((b, i) => (!b.isBean ? i : -1)).filter(i => i >= 0);
      APP.toggleVegBatch(brocIndices[0]);
      APP.toggleVegBatch(brocIndices[1]);
      d = T.calcCycle(c);
      assert.deepEqual(plain(d.packStatus.readyIds), ['beef_braised', 'shrimp_pepper']);

      // Pack beef_braised -> remaining rice drops to 3318 - 2310 = 1008g (< 1386g needed by shrimp_pepper!), remaining broc = 2000 - 1200 = 800g (>= 720g)
      // So shrimp_pepper loses highlight because rice pool is no longer enough!
      APP.toggleDishPack('beef_braised');
      d = T.calcCycle(c);
      assert.equal(d.packStatus.remCookedRiceG, 1008);
      assert.equal(d.packStatus.remVegG.veg_broccoli, 800);
      assert.deepEqual(plain(d.packStatus.readyIds), []);
      const shrimp = d.selectedRecipes.find(r => r.id === 'shrimp_pepper');
      assert.equal(shrimp.riceReady, false);
      assert.equal(shrimp.vegReady, true);
      assert.match(shrimp.packMissing.join(' '), /缺熟米/);

      // Cook rice pot 2 (+3150g -> rem = 4158g >= 1386g) -> shrimp_pepper becomes ready & highlighted again!
      c.stepsDone.r2 = true;
      T.render();
      d = T.calcCycle(c);
      assert.equal(d.packStatus.remCookedRiceG, 4158);
      assert.deepEqual(plain(d.packStatus.readyIds), ['shrimp_pepper']);
      assert.equal(document.querySelectorAll('.shop-row-btn.ready').length, 1);
    } finally { app.close(); }
  });

  it('rice pots and frozen veg seasoning batches deduct stock on check, restore on uncheck, and avoid archive double-deduction', async () => {
    const app = await loadApp({
      today: '2026-03-02',
      storage: {
        meal_prep_pwa_v14: F.state({
          stock: { ...F.state().stock, rice: 5500, veg_beans: 3000, veg_broccoli: 4000 },
        }),
      },
    });
    try {
      const { APP, T } = app;
      const c = T.state.cycles[0];
      APP.openCycle(c.id);

      // Check rice pot 1 (1500g raw) -> stock 5500 -> 4000, baseStock remains 5500, archiveNeed = 3960 - 1500 = 2460
      APP.setTab('cook');
      APP.toggleCookStep('r1');
      assert.equal(T.state.stock.rice, 4000);
      let riceRow = T.calcCycle(c).allRows.find(r => r.id === 'rice');
      assert.equal(riceRow.baseStock, 5500);
      assert.equal(riceRow.archiveNeed, 2460);

      // Uncheck rice pot 1 -> restores 1500g back to 5500
      APP.toggleCookStep('r1');
      assert.equal(T.state.stock.rice, 5500);
      assert.equal(c.riceDeducted.r1, undefined);

      // Re-check all 3 rice pots (1500 + 1500 + 960 = 3960g) -> stock 5500 -> 1540
      ['r1', 'r2', 'r3'].forEach(id => APP.toggleCookStep(id));
      assert.equal(T.state.stock.rice, 1540);

      // Check veg batch 0 (四季豆 #1, 1000g) -> veg_beans 3000 -> 2000; uncheck -> back to 3000
      APP.setTab('pack');
      APP.toggleVegBatch(0);
      assert.equal(T.state.stock.veg_beans, 2000);
      APP.toggleVegBatch(0);
      assert.equal(T.state.stock.veg_beans, 3000);

      // toggleAllPack checks all veg batches (beans 2400g + broccoli 3360g) -> deducts 2400g & 3360g
      APP.toggleAllPack();
      assert.equal(T.state.stock.veg_beans, 3000 - 2400);
      assert.equal(T.state.stock.veg_broccoli, 4000 - 3360);

      // Archiving does NOT double-deduct rice, veg_beans, or veg_broccoli!
      APP.executeArchive(c.id, false);
      assert.equal(T.state.stock.rice, 1540);
      assert.equal(T.state.stock.veg_beans, 600);
      assert.equal(T.state.stock.veg_broccoli, 640);
      assert.equal(c.deducted.stock.rice, undefined);
      assert.equal(c.deducted.stock.veg_beans, undefined);
      assert.equal(c.deducted.stock.veg_broccoli, undefined);
    } finally { app.close(); }
  });

  it('sync modal displays APP_VERSION & forceRefreshApp button, and pullGist auto-discovery picks most recently updated Gist', async () => {
    const calls = [];
    const mockFetch = async (url) => {
      calls.push(url);
      if (url === 'https://api.github.com/gists') {
        return {
          ok: true, status: 200,
          async json() {
            return [
              { id: 'g_old', updated_at: '2026-01-01T00:00:00Z', url: 'https://api.github.com/gists/g_old', files: { 'meal_prep_sync_data.json': {} } },
              { id: 'g_new', updated_at: '2026-12-28T00:00:00Z', url: 'https://api.github.com/gists/g_new', files: { 'meal_prep_sync_data.json': {} } },
            ];
          },
        };
      }
      if (url === 'https://api.github.com/gists/g_new') {
        return {
          ok: true, status: 200,
          async json() {
            return { id: 'g_new', files: { 'meal_prep_sync_data.json': { content: JSON.stringify(F.state({ stock: { ...F.state().stock, beef: 777 } })) } } };
          },
        };
      }
      return { ok: false, status: 404, async json() { return {}; } };
    };
    const app = await loadApp({ today: '2026-03-02', fetch: mockFetch });
    try {
      const { APP, T, text, $ } = app;
      APP.openModal('sync');
      const modalTxt = text('modal-card');
      assert.match(modalTxt, /备菜助手版本：2026\./);
      assert.ok(modalTxt.includes('强制刷新最新版本'));
      assert.equal(typeof APP.forceRefreshApp, 'function');

      $('g-tk').value = 'ghp_testtoken12345678901234567890';
      await APP.gistPull();
      assert.equal(T.getGhAuth().id, 'g_new');
      assert.equal(T.state.stock.beef, 777);
      assert.ok(calls.includes('https://api.github.com/gists/g_new'));
    } finally { app.close(); }
  });

  it('enforces strict CSP, drops invalid calendar date keys, escapes single quotes in onclick handlers & blocks ghu/ghs tokens', async () => {
    const evilCid = "c_1');window.__xss=3//";
    const evilMid = "m_1');window.__xss=4//";
    const st = F.state({
      personnel: [{ ...F.personnel()[0], id: evilMid, name: "O'Brien<script>window.__xss=9</script>" }],
      cycles: [F.cycle({ id: evilCid })],
      calendar: {
        "2026-03-02');window.__xss=5//": { cycleId: evilCid, breakfast: {}, lunch: null, dinner: null },
        '2026-03-02': {
          cycleId: evilCid,
          breakfast: { [evilMid]: { kind: 'yogurt', memberId: evilMid, name: "O'Brien", done: false, deducted: null } },
          lunch: { kind: 'flex', id: 'flex_eatout', done: false, deducted: null, eatout: { [evilMid]: { label: '<img src=x onerror="window.__xss=6">', kcal: 500, p: 20, f: 15, c: 60, na: 800 } } },
          dinner: null,
        },
      },
    });
    const app = await loadApp({ today: '2026-03-01', storage: { meal_prep_pwa_v14: st } });
    try {
      const { APP, T, document, window } = app;
      // Strict CSP meta tag present
      const csp = document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') || '';
      assert.ok(csp.includes("connect-src 'self' https://api.github.com https://gist.githubusercontent.com"));
      assert.ok(csp.includes("object-src 'none'"));

      // Invalid calendar date key stripped by loadState()
      assert.deepEqual(Object.keys(T.state.calendar), ['2026-03-02']);
      assert.equal(document.querySelector('img'), null);

      // Clicking rendered buttons with single-quote IDs must NOT trigger injected JS!
      APP.setHomeTab('cycles');
      const cardBtn = document.querySelector('.card .ptr');
      cardBtn.click();
      assert.equal(T.ui.activeCycleId, evilCid);
      assert.equal(window.__xss, undefined);

      // Sanitization & extended GitHub token circuit breaker (ghu_ / ghs_)
      const cleaned = T.sanitizeForCloud({ keep: 1, passphrase: 'sec', e2eePass: 'sec', apiKey: 'k' });
      assert.deepEqual(plain(cleaned), { keep: 1 });
      assert.throws(() => T.serializeSafe({ note: 'ghu_' + 'A'.repeat(25) }), /安全熔断/);
      assert.throws(() => T.serializeSafe({ note: 'ghs_' + 'B'.repeat(25) }), /安全熔断/);
    } finally { app.close(); }
  });

  it('supports optional AES-256-GCM E2EE cloud sync, blocks plaintext overwrite, unlocks with passphrase & rotates keys', async () => {
    let cloudContent = null;
    const mockFetch = async (url, init = {}) => {
      const method = init.method || 'GET';
      if (method === 'POST' || method === 'PATCH') {
        const body = JSON.parse(init.body);
        cloudContent = body.files['meal_prep_sync_data.json'].content;
        return { ok: true, status: 200, json: async () => ({ id: 'gist_e2ee_1' }) };
      }
      if (url === 'https://api.github.com/gists/gist_e2ee_1') {
        return { ok: true, status: 200, json: async () => ({ id: 'gist_e2ee_1', files: { 'meal_prep_sync_data.json': { content: cloudContent } } }) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };

    // Device A: enable E2EE and push encrypted state
    const appA = await loadApp({
      today: '2026-03-02',
      storage: { meal_prep_pwa_v14: F.state({ stock: { ...F.state().stock, beef: 4321 } }) },
      fetch: mockFetch,
    });
    try {
      const { APP, T, $, text } = appA;
      APP.openModal('sync');
      $('g-tk').value = 'ghp_' + 'A'.repeat(30);
      APP.toggleEditE2eePass(true);

      // Reject too-short passphrase and mismatched confirmation
      $('g-e2ee').value = '123';
      $('g-e2ee-confirm').value = '123';
      await APP.gistPush();
      assert.equal(cloudContent, null);

      $('g-e2ee').value = 'my-secret-pass';
      $('g-e2ee-confirm').value = 'mismatch';
      await APP.gistPush();
      assert.equal(cloudContent, null);

      // Valid passphrase + confirm -> encrypts and pushes!
      $('g-e2ee').value = 'my-secret-pass';
      $('g-e2ee-confirm').value = 'my-secret-pass';
      await APP.gistPush();

      assert.ok(cloudContent);
      const env = JSON.parse(cloudContent);
      assert.equal(T.isEncryptedEnvelope(env), true);
      assert.ok(!cloudContent.includes('4321')); // ciphertext hides state!
      assert.ok(!cloudContent.includes('my-secret-pass'));
      assert.equal(T.hasE2eeKey(), true);
      assert.ok($('sync-btn').textContent.includes('已加密'));

      // Plaintext passphrase MUST NEVER be stored in localStorage
      const allLs = Object.keys(appA.window.localStorage).map(k => appA.window.localStorage.getItem(k)).join('|');
      assert.ok(!allLs.includes('my-secret-pass'));

      // Updating GitHub Token keeps E2EE key intact!
      APP.openModal('sync');
      APP.toggleEditGhToken(true);
      $('g-tk').value = 'ghp_' + 'B'.repeat(30);
      APP.saveGhToken();
      assert.equal(T.getGhAuth().token, 'ghp_' + 'B'.repeat(30));
      assert.equal(T.hasE2eeKey(), true);

      // Rotate passphrase on Device A -> re-encrypts cloud payload with new passphrase
      APP.toggleEditE2eePass(true);
      $('g-e2ee').value = 'rotated-pass-99';
      $('g-e2ee-confirm').value = 'rotated-pass-99';
      await APP.gistPush();
      assert.equal(T.isEncryptedEnvelope(JSON.parse(cloudContent)), true);
      const syncTxt = text('modal-card');
      assert.ok(syncTxt.includes('已启用'));
      assert.ok(!/AES-256-GCM|IndexedDB|双层隔离|正则熔断/.test(syncTxt));
    } finally { appA.close(); }

    // Device B: fresh device with token + gistId, NO passphrase yet
    const appB = await loadApp({
      today: '2026-03-02',
      storage: {
        meal_prep_pwa_v14: F.state({ stock: { ...F.state().stock, beef: 111 } }),
        meal_prep_gh_token: 'ghp_' + 'B'.repeat(30),
        meal_prep_gh_gist_id: 'gist_e2ee_1',
      },
      fetch: mockFetch,
    });
    try {
      const { APP, T, $, text } = appB;
      const savedCipher = cloudContent;

      // Pushing without passphrase MUST be blocked (never overwrites encrypted cloud Gist with plaintext!)
      APP.openModal('sync');
      await APP.gistPush();
      assert.equal(cloudContent, savedCipher);
      assert.ok($('sync-btn').textContent.includes('需解锁'));
      assert.ok(text('modal-card').includes('输入共享加密口令解锁'));

      // Wrong / old passphrase fails cleanly and does NOT overwrite local data
      $('g-e2ee').value = 'my-secret-pass';
      await APP.gistPull();
      assert.equal(T.state.stock.beef, 111);
      assert.equal(T.hasE2eeKey(), false);

      // Correct rotated passphrase unlocks & decrypts cloud state!
      $('g-e2ee').value = 'rotated-pass-99';
      await APP.gistPull();
      assert.equal(T.state.stock.beef, 4321);
      assert.equal(T.hasE2eeKey(), true);
      assert.ok($('sync-btn').textContent.includes('已加密'));
    } finally { appB.close(); }
  });
});
