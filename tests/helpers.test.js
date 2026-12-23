'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, plain } = require('./harness');

describe('helpers & security', () => {
  it('esc escapes HTML special characters and handles nullish values', async () => {
    const app = await loadApp();
    try {
      const { esc } = app.T;
      assert.equal(esc('<script>"a"&\'b\'</script>'), '&lt;script&gt;&quot;a&quot;&amp;&#39;b&#39;&lt;/script&gt;');
      assert.equal(esc(null), '');
      assert.equal(esc(undefined), '');
      assert.equal(esc(42), '42');
    } finally { app.close(); }
  });

  it('fmt1 formats to at most 1 decimal place without trailing .0', async () => {
    const app = await loadApp();
    try {
      const { fmt1 } = app.T;
      assert.equal(fmt1(2), '2');
      assert.equal(fmt1(1.46), '1.5');
      assert.equal(fmt1(0), '0');
      assert.equal(fmt1(null), '0');
    } finally { app.close(); }
  });

  it('date helpers handle offsets, month/leap-year rollovers, and inclusive day diffs', async () => {
    const app = await loadApp({ today: '2024-02-28' });
    try {
      const { todayISO, addDaysISO, diffDays, fmtRange } = app.T;
      assert.equal(todayISO(0), '2024-02-28');
      assert.equal(todayISO(1), '2024-02-29'); // leap day
      assert.equal(todayISO(2), '2024-03-01');
      assert.equal(addDaysISO('2025-12-30', 5), '2026-01-04');
      assert.equal(addDaysISO('invalid', 1), '2024-02-29');
      assert.equal(diffDays('2026-03-02', '2026-03-15'), 14);
      assert.equal(diffDays('2026-03-02', '2026-03-02'), 1);
      assert.equal(diffDays('2026-03-10', '2026-03-01'), 1); // clamped to >= 1
      assert.equal(fmtRange('2026-03-02', '2026-03-15'), '3月2日 – 3月15日');
      assert.equal(fmtRange('', ''), '未设日期');
    } finally { app.close(); }
  });

  it('split1kg splits weights into ~1kg batches with 0.25kg merge threshold', async () => {
    const app = await loadApp();
    try {
      const { split1kg } = app.T;
      assert.deepEqual(plain(split1kg(0, '四季豆')), []);
      assert.deepEqual(plain(split1kg(0.01, '四季豆')), []);
      assert.deepEqual(plain(split1kg(1.25, '四季豆')), [{ label: '四季豆', kg: 1.25 }]);
      assert.deepEqual(plain(split1kg(2.2, '四季豆')), [
        { label: '四季豆', kg: 1 },
        { label: '四季豆', kg: 1.2 },
      ]);
      assert.deepEqual(plain(split1kg(2.4, '西蓝花')), [
        { label: '西蓝花', kg: 1 },
        { label: '西蓝花', kg: 1 },
        { label: '西蓝花', kg: 0.4 },
      ]);
    } finally { app.close(); }
  });

  it('calcYogurtMacros computes default yogurt bowl macros including sodium', async () => {
    const app = await loadApp();
    try {
      const { calcYogurtMacros, DEF_YOGURT } = app.T;
      assert.deepEqual(plain(calcYogurtMacros(DEF_YOGURT)), { kcal: 301, p: 25, c: 39, f: 6, na: 66 });
      assert.deepEqual(plain(calcYogurtMacros({})), { kcal: 0, p: 0, c: 0, f: 0, na: 0 });
    } finally { app.close(); }
  });

  it('sanitizeForCloud strips auth keys and serializeSafe blocks GitHub tokens', async () => {
    const app = await loadApp();
    try {
      const { sanitizeForCloud, serializeSafe, getGhAuth, setGhAuth } = app.T;
      const dirty = {
        ok: 1,
        token: 'secret',
        nested: { ghToken: 'x', auth: { a: 1 }, keep: 'yes' },
        arr: [{ pat: 'y', v: 2 }],
      };
      assert.deepEqual(plain(sanitizeForCloud(dirty)), {
        ok: 1,
        nested: { keep: 'yes' },
        arr: [{ v: 2 }],
      });

      const fakePat = 'ghp_' + 'A'.repeat(30);
      assert.throws(() => serializeSafe({ notes: fakePat }), /安全熔断/);
      const fakeFine = 'github_pat_' + 'B'.repeat(30);
      assert.throws(() => serializeSafe({ notes: fakeFine }), /安全熔断/);

      setGhAuth({ token: '  abc  ', id: ' gid1 ', last: '2026-03-02' });
      assert.deepEqual(plain(getGhAuth()), { token: 'abc', id: 'gid1', last: '2026-03-02' });
      setGhAuth({ token: '', id: '' });
      assert.deepEqual(plain(getGhAuth()), { token: '', id: '', last: '2026-03-02' });
    } finally { app.close(); }
  });
});
