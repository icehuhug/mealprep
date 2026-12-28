'use strict';
/**
 * Test harness: loads the real, unmodified index.html into jsdom.
 *
 * The app keeps everything inside an IIFE, so before running the page we
 * inject one line right before the IIFE closes that publishes internal
 * functions on `window.__T`. Production code is never modified on disk.
 * If a refactor renames/moves internals, this file is the only place to update.
 */
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const HTML_PATH = path.join(__dirname, '..', 'index.html');

// Internals we want to reach from tests. Missing names resolve to undefined
// (guarded with typeof) so the harness never breaks the page itself.
const EXPOSE = [
  // constants
  'STORAGE_KEY', 'TOKEN_KEY', 'GIST_KEY', 'LAST_SYNC_KEY', 'RICE_RATIO',
  'ITEMS', 'SEMI_ITEMS', 'RECIPES', 'FLEX_TYPES', 'VEG_KEYS', 'VEG_COMBOS', 'DEF_YOGURT', 'DEF_PERSONNEL',
  // helpers
  'esc', 'jsArg', 'fmt1', 'todayISO', 'addDaysISO', 'diffDays', 'fmtRange',
  'sanitizeForCloud', 'serializeSafe', 'getGhAuth', 'setGhAuth',
  'isEncryptedEnvelope', 'encryptCloudPayload', 'unpackCloudContent', 'saveE2eePassphrase', 'hasE2eeKey',
  // state
  'createCycleObj', 'buildDefaultState', 'mapOldItem', 'normPerson', 'loadState', 'saveState',
  'getDishVegs', 'curCycle',
  // engine
  'macrosOf', 'sumMacros', 'split1kg', 'calcYogurtMacros', 'calcFlexMacrosForMember', 'parseEatoutText', 'calcDayNutrition', 'isCookStepDone', 'calcCycle', 'getTabStatus',
  // calendar
  'autoCheckCutoffISO', 'getPendingCalConsumption', 'getBoxStockSummary', 'getDefaultFlexSlots', 'needsFlexSlotPick', 'generateCalendarForCycle',
  'consumeCalendarSlot', 'restoreCalendarSlot', 'autoCheckPastMeals', 'validateCalendarDraft',
  // rendering
  'render', 'renderModal',
];

function buildInjection() {
  const pairs = EXPOSE.map(n => `${JSON.stringify(n)}: (typeof ${n} !== 'undefined' ? ${n} : undefined)`);
  return `\n;window.__T = { ${pairs.join(', ')},\n` +
    `  get state() { return state; }, set state(v) { state = v; },\n` +
    `  get ui() { return ui; } };\n`;
}

let cachedSource = null;
function instrumentedHtml() {
  if (cachedSource) return cachedSource;
  const html = fs.readFileSync(HTML_PATH, 'utf8');
  const scriptEnd = html.lastIndexOf('</script>');
  const iifeEnd = html.lastIndexOf('})();', scriptEnd);
  if (scriptEnd < 0 || iifeEnd < 0) throw new Error('harness: could not locate the app IIFE in index.html');
  cachedSource = html.slice(0, iifeEnd) + buildInjection() + html.slice(iifeEnd);
  return cachedSource;
}

function installFixedDate(window, today) {
  const RealDate = window.Date;
  const [datePart, timePart] = today.split('T');
  const [y, m, d] = datePart.split('-').map(Number);
  const [hh, mm, ss] = timePart ? timePart.split(':').map(Number) : [12, 0, 0];
  const fixed = new RealDate(y, m - 1, d, hh || 0, mm || 0, ss || 0).getTime();
  class FixedDate extends RealDate {
    constructor(...args) { if (args.length === 0) super(fixed); else super(...args); }
    static now() { return fixed; }
  }
  window.Date = FixedDate;
}

/**
 * @param {object} [opts]
 * @param {object} [opts.storage]  localStorage key/values to seed before the app boots (objects are JSON-stringified)
 * @param {string} [opts.today]    'YYYY-MM-DD' to freeze `new Date()` / `Date.now()`
 * @param {Function} [opts.fetch]  stub for window.fetch
 */
async function loadApp(opts = {}) {
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', e => errors.push(e));

  const dom = new JSDOM(instrumentedHtml(), {
    url: 'https://mealprep.test/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    virtualConsole,
    beforeParse(window) {
      window.scrollTo = () => {};
      window.fetch = opts.fetch || (() => Promise.reject(new Error('network disabled in tests')));
      window.TextDecoder = globalThis.TextDecoder;
      window.TextEncoder = globalThis.TextEncoder;
      Object.defineProperty(window, 'crypto', { value: globalThis.crypto, configurable: true });
      if (opts.today) installFixedDate(window, opts.today);
      for (const [k, v] of Object.entries(opts.storage || {})) {
        window.localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
      }
    },
  });

  const { window } = dom;
  const T = window.__T;
  if (!T) throw new Error('harness: app internals were not exposed (script failed?) ' + errors.map(String).join('\n'));

  if (!T.state && window.document.readyState !== 'complete') {
    await new Promise(resolve => {
      window.document.addEventListener('DOMContentLoaded', () => resolve(), { once: true });
    });
  }

  return {
    dom, window, document: window.document, T, APP: window.APP, errors,
    /** Persisted state as the app would reload it. */
    stored() { return JSON.parse(window.localStorage.getItem(T.STORAGE_KEY)); },
    $(id) { return window.document.getElementById(id); },
    text(id = 'app') { return normText(window.document.getElementById(id).textContent); },
    toast() { return window.document.getElementById('toast').textContent; },
    close() { window.close(); },
  };
}

const normText = s => String(s).replace(/\s+/g, ' ').trim();

/** Deep plain-object copy (strips jsdom realm prototypes so deepStrictEqual works across realms). */
const plain = v => JSON.parse(JSON.stringify(v));

module.exports = { loadApp, plain, normText };
