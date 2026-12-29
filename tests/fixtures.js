'use strict';
/** Deterministic seed data in the current (v14) storage format. */

const YOG = { yogurt: 200, oats: 30, chia: 10, blueberry: 30, cocoa: 5 };

function personnel() {
  return [
    { id: 'm1', name: '女A', cookedRice: 126, meat: 120, veg: 150, eatYogurt: true, yogurt: { ...YOG } },
    { id: 'm2', name: '女B', cookedRice: 126, meat: 120, veg: 150, eatYogurt: true, yogurt: { ...YOG } },
    { id: 'm3', name: '男A', cookedRice: 210, meat: 120, veg: 180, eatYogurt: true, yogurt: { ...YOG } },
  ];
}

function zeroStock(ITEM_IDS) {
  const o = {};
  ITEM_IDS.forEach(id => { o[id] = 0; });
  return o;
}

const ITEM_IDS = [
  'beef', 'chicken_thigh', 'lamb', 'shrimp', 'tuna', 'veg_med', 'veg_broccoli', 'veg_beans', 'veg_cauliflower', 'rice',
  'yogurt', 'oats', 'blueberry', 'chia', 'cocoa', 'taco_mix', 'teriyaki_sauce', 'curry_block',
  'gochujang', 'kewpie_half', 'noodles', 'hotpot_base',
];

const PRICES = {
  beef: 23.99, chicken_thigh: 12.99, lamb: 20, shrimp: 35, tuna: 3.69, veg_med: 7, veg_broccoli: 2.49,
  veg_beans: 3.09, veg_cauliflower: 2.59, rice: 20, yogurt: 16, oats: 2, blueberry: 20.69, chia: 15.29, cocoa: 7.5, taco_mix: 2,
  teriyaki_sauce: 12.99, curry_block: 16.39, gochujang: 6.5, kewpie_half: 6, noodles: 1.2, hotpot_base: 5.5,
};

function cycle(overrides = {}) {
  return {
    id: 'c_fix', start: '2026-03-02', end: '2026-03-15', days: 14,
    archived: false, archivedAt: null, snapshot: null, deducted: null,
    sel: { beef_braised: 5, beef_teriyaki: 4, chicken_taco: 6, shrimp_pepper: 3 },
    carryBoxes: {},
    vegMap: {
      beef_braised: ['veg_med', 'veg_broccoli'],
      beef_teriyaki: ['veg_med', 'veg_beans'],
      chicken_taco: ['veg_broccoli', 'veg_beans'],
      shrimp_pepper: ['veg_med', 'veg_broccoli'],
    },
    flex: { flex_bbq: 2, flex_hotpot: 2, flex_noodle: 4, flex_lamb: 0, flex_eatout: 2 },
    yogurtDays: 14, btMode: 'oven',
    bought: {}, packed: {}, vegBatchesDone: {}, stepsDone: {},
    cookRaw: {}, cookWeight: {}, cookSemiBeef: null,
    riceDeducted: {}, vegBatchDeducted: {},
    vegOffsetKg: 0, vegUmami: true, spend: 0,
    ...overrides,
  };
}

/** A second cycle exercising air-fryer, stove, no-cook and the teriyaki air-fryer branch. */
function airCycle(overrides = {}) {
  return cycle({
    id: 'c_air', start: '2026-03-16', end: '2026-03-22', days: 7, yogurtDays: 5, btMode: 'af',
    sel: { beef_teriyaki: 2, lamb_cumin: 2, chicken_curry: 3, tuna_kewpie: 2, tuna_gochujang: 1 },
    vegMap: { lamb_cumin: ['veg_beans'], chicken_curry: ['veg_med', 'veg_broccoli', 'veg_beans'] },
    flex: { flex_bbq: 0, flex_hotpot: 1, flex_noodle: 0, flex_lamb: 2, flex_eatout: 1 },
    ...overrides,
  });
}

function state(overrides = {}) {
  return {
    personnel: personnel(),
    stock: { ...zeroStock(ITEM_IDS), beef: 300, tuna: 485, rice: 1000 },
    prices: { ...PRICES },
    semiStock: { semi_bbq_beef: 1, semi_beef_roll: 2, semi_boiled_lamb: 0 },
    boxStock: {},
    calendar: {},
    cycles: [cycle()],
    ...overrides,
  };
}

module.exports = { YOG, ITEM_IDS, PRICES, personnel, cycle, airCycle, state };
