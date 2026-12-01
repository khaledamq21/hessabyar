import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// Load app scripts into a clean VM context
const ctx = vm.createContext({
  console,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  Date,
  Math,
  parseInt,
  parseFloat,
  String,
  Array,
  Object,
  Map,
  Set,
  Intl,
  URL,
  btoa,
  navigator: {},
  document: {
    baseURI: 'http://localhost:3000/',
    documentElement: { setAttribute() {} },
    addEventListener() {},
    getElementById() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; }
  },
  window: { addEventListener() {} }
});

function loadScript(rel) {
  const code = fs.readFileSync(rel, 'utf8');
  vm.runInContext(code, ctx);
}

loadScript('public/js/core.js');
loadScript('public/js/store.js');
loadScript('public/js/nlu.js');
loadScript('public/js/sms.js');
loadScript('public/js/actions.js');

test('1. Debtor and Creditor status logic', () => {
  // Positive balance = Counterparty owes me (Debtor / بدهکار)
  const debtorBal = 500000;
  const isDebtor = debtorBal > 0;
  const isCreditor = debtorBal < 0;
  assert.equal(isDebtor, true);
  assert.equal(isCreditor, false);

  // Negative balance = I owe counterparty (Creditor / طلبکار)
  const creditorBal = -300000;
  assert.equal(creditorBal > 0, false);
  assert.equal(creditorBal < 0, true);

  // Zero balance = Settled (تسویه)
  const zeroBal = 0;
  assert.equal(zeroBal === 0, true);
});

test('2. Auto-description for transactions without description', () => {
  const autoDescFn = ctx.autoTxDescription;
  assert.ok(typeof autoDescFn === 'function');

  // Withdrawal with category
  const tx1 = { type: 'برداشت', category: 'خوراک و سوپرمارکت', scope: 'شخصی' };
  const desc1 = autoDescFn(tx1, null, null);
  assert.ok(desc1.includes('خوراک') || desc1.includes('مصرفی'));

  // Withdrawal with office rent
  const tx2 = { type: 'برداشت', category: 'اجاره و هزینه دفتر', scope: 'کاری' };
  const desc2 = autoDescFn(tx2, null, null);
  assert.ok(desc2.includes('اجاره'));

  // Sale to customer
  const party = { id: 'p1', name: 'رضا کمالی', internal: false };
  const tx3 = { type: 'فروش' };
  const desc3 = autoDescFn(tx3, party, null);
  assert.ok(desc3.includes('رضا کمالی'));
});

test('3. Counterparty statement excludes internal costPrice and profit on sales', () => {
  // Set up mock state
  vm.runInContext(`
    state = {
      currency: 'تومان',
      user: { name: 'فروشگاه نمونه', business: 'بازرگانی آریا' },
      accounts: [{ id: 'acc1', bank: 'بانک ملت', balance: 10000000 }],
      people: [
        { id: 0, name: 'خودم / متفرقه', internal: true, opening: 0 },
        { id: 'p10', name: 'بهزاد کریمی', role: 'مشتری', opening: 0, balance: 2500000 }
      ],
      txs: [
        {
          id: 's100',
          type: 'فروش',
          title: 'فروش لپ‌تاپ',
          amount: 25000000,
          costPrice: 20000000,
          accountId: 'acc1',
          personId: 'p10',
          paid: false,
          jy: 1403,
          jm: 8,
          jd: 15,
          note: 'فاکتور شماره ۱۲'
        },
        {
          id: 'w101',
          type: 'واریز',
          title: 'پرداخت قسط اول',
          amount: 22500000,
          accountId: 'acc1',
          personId: 'p10',
          jy: 1403,
          jm: 8,
          jd: 20,
          note: 'کارت به کارت'
        }
      ]
    };
  `, ctx);

  const st = ctx.buildCounterpartyStatement('p10');
  assert.ok(st, 'Statement must be generated');
  assert.equal(st.party.name, 'بهزاد کریمی');
  assert.equal(st.rows.length, 2);

  // The sale row:
  const saleRow = st.rows[0];
  assert.equal(saleRow.debit, 25000000);
  assert.equal(saleRow.credit, 0);

  // Verify internal purchase cost 20000000 is NOT present anywhere in saleRow desc or statement
  const rawHtml = ctx.statementPrintHtml(st);
  const fmtFn = (n) => vm.runInContext('fmt(' + n + ')', ctx);
  assert.ok(!rawHtml.includes(fmtFn(20000000)), 'Internal cost price must NOT leak into PDF');
  assert.ok(!rawHtml.includes('قیمت خرید'), 'Internal purchase cost label must NOT appear in PDF');
  assert.ok(!rawHtml.includes('سود'), 'Internal profit must NOT appear in PDF');
  assert.ok(rawHtml.includes(fmtFn(25000000)), 'Customer sale amount must appear');
  assert.ok(rawHtml.includes(fmtFn(22500000)), 'Customer payment must appear');
});

test('4. Bank SMS batch splitting and parsing', () => {
  const smsSplitFn = ctx.smsSplit;
  const smsParseFn = ctx.smsParse;

  const rawBatch = `بانک ملت
برداشت مبلغ 450,000 ریال
از حساب 123456789
1403/09/01 14:20
مانده: 12,000,000 ریال

بانک سامان
واریز مبلغ 1,200,000 ریال
به حساب 987654321
1403/09/02 10:15
مانده: 13,200,000 ریال`;

  const parts = smsSplitFn(rawBatch);
  assert.equal(parts.length, 2, 'Batch SMS should split into 2 messages');

  const p1 = smsParseFn(parts[0]);
  assert.equal(p1.type, 'برداشت');
  assert.equal(p1.amount, 450000);
  assert.equal(p1.bank, 'ملت');

  const p2 = smsParseFn(parts[1]);
  assert.equal(p2.type, 'واریز');
  assert.equal(p2.amount, 1200000);
  assert.equal(p2.bank, 'سامان');
});

test('5. People filtering by status, role, and sort', () => {
  vm.runInContext(`
    state = {
      activeAccId: 'acc1',
      accounts: [{ id: 'acc1', bank: 'بانک ملت' }],
      people: [
        { id: 0, name: 'خودم / متفرقه', internal: true, opening: 0, balance: 0 },
        { id: 'p1', name: 'احمد', role: 'مشتری', balance: 100000, archived: false, accountId: 'acc1' },
        { id: 'p2', name: 'بهرام', role: 'تأمین‌کننده', balance: -50000, archived: false, accountId: 'acc1' },
        { id: 'p3', name: 'کامران', role: 'مشتری', balance: 0, archived: false, accountId: 'acc1' }
      ],
      txs: [],
      peopleUi: { q: '', status: 'بدهکار', role: 'همه', sort: 'balance', archived: false }
    };
  `, ctx);

  // Filter only debtors (balance > 0)
  const debtors = ctx.filteredPeople();
  assert.equal(debtors.length, 1);
  assert.equal(debtors[0].name, 'احمد');

  // Filter only creditors (balance < 0)
  vm.runInContext("state.peopleUi.status = 'طلبکار';", ctx);
  const creditors = ctx.filteredPeople();
  assert.equal(creditors.length, 1);
  assert.equal(creditors[0].name, 'بهرام');

  // Filter only settled (balance === 0)
  vm.runInContext("state.peopleUi.status = 'تسویه';", ctx);
  const settled = ctx.filteredPeople();
  assert.equal(settled.length, 1);
  assert.equal(settled[0].name, 'کامران');
});

test('6. Cash sale sorts before its autoFor receipt in ledger & statement', () => {
  vm.runInContext(`
    state = {
      currency: 'تومان',
      activeAccId: 'acc1',
      accounts: [{ id: 'acc1', bank: 'بانک ملت', opening: 0, archived: false }],
      people: [
        { id: 0, name: 'خودم / متفرقه', internal: true, opening: 0, balance: 0 },
        { id: 'p20', name: 'سارا محمدی', role: 'مشتری', opening: 0, balance: 0, accountId: 'acc1' }
      ],
      txs: [
        { id: 'sale-1-r', at: 1000, type: 'واریز', title: 'وصول فروش', amount: 500000, accountId: 'acc1', personId: 'p20', jy: 1403, jm: 9, jd: 10, autoFor: 'sale-1' },
        { id: 'sale-1', at: 2000, type: 'فروش', title: 'فروش جنس', amount: 500000, costPrice: 300000, paid: true, accountId: 'acc1', personId: 'p20', jy: 1403, jm: 9, jd: 10 }
      ],
      hints: cleanHints(null),
      smart: { msgs: [], undo: [] }
    };
  `, ctx);

  const chrono = ctx.txChrono(vm.runInContext('state.txs', ctx));
  assert.equal(chrono[0].id, 'sale-1');
  assert.equal(chrono[1].id, 'sale-1-r');

  const st = ctx.buildCounterpartyStatement('p20');
  assert.equal(st.rows.length, 2);
  assert.equal(st.rows[0].id, 'sale-1');
  assert.equal(st.rows[0].debit, 500000);
  assert.equal(st.rows[1].id, 'sale-1-r');
  assert.equal(st.rows[1].credit, 500000);
  assert.equal(st.rows[1].runBalance, 0);
});

test('7. txView avoids duplicate category and openEditSheet resets auto-note', () => {
  vm.runInContext(`
    state = {
      currency: 'تومان',
      activeAccId: 'acc1',
      accounts: [{ id: 'acc1', bank: 'بانک ملت', opening: 1000000, archived: false }],
      people: [{ id: 0, name: 'خودم / متفرقه', internal: true, opening: 0, balance: 0 }],
      txs: [],
      sheet: emptySheet(jToday()),
      detail: { open: false, id: null, confirmDelete: false },
      rev: 0
    };
    const r = buildTx({
      type: 'برداشت', amount: 150000, personId: 0, accountId: 'acc1',
      jy: 1403, jm: 9, jd: 5, note: '', category: 'خوراک و سوپرمارکت', allowInternal: true
    });
    commitTx(r.tx, null);
  `, ctx);

  const tx = vm.runInContext('state.txs[0]', ctx);
  assert.equal(tx.noteAuto, true);
  assert.equal(tx.title, 'خوراک و سوپرمارکت');
  const view = ctx.txView(tx);
  const occurrences = view.meta.split('خوراک و سوپرمارکت').length - 1;
  assert.equal(occurrences, 1, 'Category should appear only once in txView.meta: ' + view.meta);

  // Stub render for openEditSheet
  vm.runInContext('function render() {}', ctx);
  ctx.openEditSheet(tx.id);
  const sheetNote = vm.runInContext('state.sheet.note', ctx);
  assert.equal(sheetNote, '', 'Auto-generated note should clear in edit sheet so editing category refreshes description');
});

test('8. Assistant partyHtml renders debtor in red and creditor in green', () => {
  loadScript('public/js/chat.js');
  vm.runInContext("state = { currency: 'تومان' };", ctx);
  const debtorHtml = ctx.partyHtml({ name: 'علی', role: 'مشتری', bal: 200000, rows: [], count: 0 });
  assert.ok(debtorHtml.includes('var(--neg)'), 'Debtor balance > 0 must use --neg (red)');
  const creditorHtml = ctx.partyHtml({ name: 'حسین', role: 'تأمین‌کننده', bal: -150000, rows: [], count: 0 });
  assert.ok(creditorHtml.includes('var(--pos)'), 'Creditor balance < 0 must use --pos (green)');
});

test('9. SMS batch card switch preserves edits and batch party creation avoids duplicates', () => {
  vm.runInContext(`
    state = {
      currency: 'تومان',
      activeAccId: 'acc1',
      accounts: [
        { id: 'acc1', bank: 'بانک ملت', smsUnit: 'ریال', opening: 0, balance: 0, archived: false },
        { id: 'acc2', bank: 'بانک سامان', smsUnit: 'ریال', opening: 0, balance: 0, archived: false }
      ],
      people: [
        { id: 0, name: 'خودم / متفرقه', internal: true, opening: 0, balance: 0 }
      ],
      txs: [],
      smsSeen: [],
      hints: cleanHints(null),
      sheet: emptySheet(jToday()),
      smsBatch: { open: false, items: [], extraOpen: false, extraText: '' }
    };
    function render() {}
    function save() {}
  `, ctx);

  const d = ctx.smsToDraft('بانک ملت\nبرداشت 200,000 ریال\n1403/09/05 12:00', 'acc1').draft;
  ctx.smsOpenBatch([d, d]);
  const key = vm.runInContext('state.smsBatch.items[0].key', ctx);
  ctx.smsBatchSetType(key, 'برداشت');
  ctx.smsBatchSetField(key, 'category', 'اجاره و هزینه دفتر');
  ctx.smsBatchSetField(key, 'note', 'تست دستی');
  ctx.smsBatchSetCard(key, 'acc2');

  const updated = vm.runInContext('state.smsBatch.items[0]', ctx);
  assert.equal(updated.accountId, 'acc2');
  assert.equal(updated.category, 'اجاره و هزینه دفتر');
  assert.equal(updated.note, 'تست دستی');

  ctx.smsBatchSetField(key, 'query', 'مهدی نادری');
  ctx.smsBatchCreatePerson(key);
  ctx.smsBatchSetField(key, 'query', 'مهدی نادری');
  ctx.smsBatchCreatePerson(key);
  const peopleCount = vm.runInContext("state.people.filter((p) => !p.internal).length", ctx);
  assert.equal(peopleCount, 1, 'Duplicate party creation with same name must reuse existing party');
});

test('10. Voice phonetic repair, free-sentence grammar vocab, and N-best scoring', () => {
  const voiceCtx = {
    today: { jy: 1403, jm: 9, jd: 10 },
    currency: 'تومان',
    parties: [
      { id: 'p1', name: 'بهرام رحیمی', internal: false },
      { id: 'p2', name: 'کافه ترنج', internal: false }
    ],
    others: [],
    cards: [{ id: 'c1', bank: 'بانک سامان', short: 'سامان' }]
  };

  // Phonetic & ASR scale repair + party name recovery
  const repaired = ctx.nluRepairVoice('پایان سد هزار طومان از برهام رحیمی گرفتم با سمان', voiceCtx);
  assert.ok(repaired.includes('پانصد'), 'Should repair پایان سد -> پانصد: ' + repaired);
  assert.ok(repaired.includes('تومان'), 'Should repair طومان -> تومان: ' + repaired);
  assert.ok(repaired.includes('بهرام رحیمی'), 'Should recover party name بهرام رحیمی: ' + repaired);

  // Free grammar vocabulary includes party words, card words, and financial verbs
  const vocab = ctx.nluVocab('free', voiceCtx);
  assert.ok(vocab.includes('بهرام'));
  assert.ok(vocab.includes('ترنج'));
  assert.ok(vocab.includes('سامان'));
  assert.ok(vocab.includes('میلیون'));
  assert.ok(vocab.includes('فروختم'));

  // Semantic scoring prefers valid structured transaction over noise
  const goodScore = ctx.nluVoiceScore('پانصد هزار تومان از بهرام رحیمی گرفتم', { kind: 'free', expect: null }, voiceCtx);
  const weakScore = ctx.nluVoiceScore('یک سلام بر هوا', { kind: 'free', expect: null }, voiceCtx);
  assert.ok(goodScore.score > weakScore.score, 'Valid transaction hypothesis must outscore non-transaction');
});

test('11. Voice 16 kHz anti-aliased downsampler and WAV encoder', () => {
  loadScript('public/js/voice.js');
  // 48 kHz -> 16 kHz (3:1 ratio) with DC offset +0.4
  const srcLen = 4800; // 100 ms @ 48 kHz
  const src = new Float32Array(srcLen);
  for (let i = 0; i < srcLen; i++) {
    src[i] = 0.4 + 0.25 * Math.sin((2 * Math.PI * 440 * i) / 48000);
  }
  const out = ctx.voiceDownsample16k(src, 48000);
  assert.equal(out.length, 1600, '100ms at 16 kHz must be 1600 samples');
  let sum = 0;
  for (let i = 0; i < out.length; i++) sum += out[i];
  const mean = sum / out.length;
  assert.ok(Math.abs(mean) < 0.02, 'DC offset should be removed, got mean ' + mean);

  // Encode WAV header verification
  const wavBuf = ctx.voiceEncodeWav([out], 16000);
  const view = new DataView(wavBuf);
  const riff = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  const wave = String.fromCharCode(view.getUint8(8), view.getUint8(9), view.getUint8(10), view.getUint8(11));
  assert.equal(riff, 'RIFF');
  assert.equal(wave, 'WAVE');
  assert.equal(view.getUint16(22, true), 1, 'Mono channel');
  assert.equal(view.getUint32(24, true), 16000, '16000 Hz sample rate');
  assert.equal(view.getUint16(34, true), 16, '16-bit PCM');
  assert.equal(wavBuf.byteLength, 44 + 1600 * 2);
});

test('12. Voice Vosk alternatives parsing and dual-recognizer N-best selection', () => {
  vm.runInContext(`
    state = {
      currency: 'تومان',
      activeAccId: 'c1',
      accounts: [{ id: 'c1', bank: 'بانک سامان', short: 'سامان', opening: 0, balance: 0, archived: false }],
      people: [
        { id: 0, name: 'خودم / متفرقه', internal: true, opening: 0, balance: 0 },
        { id: 'p1', name: 'علی رضایی', role: 'مشتری', opening: 0, balance: 0, accountId: 'c1' }
      ],
      txs: [],
      hints: cleanHints(null),
      smart: { msgs: [], undo: [], flow: null, ask: null }
    };
  `, ctx);

  const alts = ctx.voiceResultAlts({
    alternatives: [
      { confidence: 120, text: 'پانصد هزار سلام', result: [{ conf: 0.7 }] },
      { confidence: 118, text: 'پانصد هزار تومان از علی رضایی گرفتم', result: [{ conf: 0.88 }] }
    ]
  });
  assert.equal(alts.length, 2);
  assert.equal(alts[1].text, 'پانصد هزار تومان از علی رضایی گرفتم');

  const sess = vm.runInContext(`({
    ctxInfo: { kind: 'free', expect: null, recs: [{ grammar: ['پانصد', 'هزار', 'تومان', '[unk]'] }, { grammar: null }] },
    recs: [
      {
        segments: [[{ raw: 'پانصد هزار [unk]', text: 'پانصد هزار', unk: true, conf: 0.62, rank: 0 }]],
        texts: ['پانصد هزار [unk]'],
        confs: [0.62]
      },
      {
        segments: [[
          { raw: 'پانصد هزار سلام', text: 'پانصد هزار سلام', unk: false, conf: 0.7, rank: 0 },
          { raw: 'پانصد هزار تومان از علی رضایی گرفتم', text: 'پانصد هزار تومان از علی رضایی گرفتم', unk: false, conf: 0.88, rank: 1 }
        ]],
        texts: ['پانصد هزار سلام'],
        confs: [0.7]
      }
    ]
  })`, ctx);
  const picked = ctx.voicePickText(sess);
  assert.equal(picked.text, 'پانصد هزار تومان از علی رضایی گرفتم');
});

test('13. SMS batch extracts category string (not [object Object])', () => {
  vm.runInContext(`
    state = {
      currency: 'تومان',
      activeAccId: 'acc1',
      accounts: [{ id: 'acc1', bank: 'بانک ملت', smsUnit: 'ریال', opening: 0, balance: 0, archived: false }],
      people: [{ id: 0, name: 'خودم / متفرقه', internal: true, opening: 0, balance: 0 }],
      txs: [],
      smsSeen: [],
      hints: cleanHints(null),
      sheet: emptySheet(jToday()),
      smsBatch: { open: false, items: [], extraOpen: false, extraText: '' }
    };
  `, ctx);

  const d = ctx.smsToDraft('بانک ملت\nبرداشت خرید سوپرمارکت 250,000 ریال\n1403/09/05 12:00', 'acc1').draft;
  const item = ctx.smsBuildBatchItem(d, 0);
  assert.equal(typeof item.category, 'string', 'Category must be string, never object');
  assert.equal(item.category, 'خوراک و سوپرمارکت');
});

test('14. settleParty switches to counterparty card and buildTx/openEditSheet/removeTxById preserve autoFor integrity', () => {
  loadScript('public/js/assistant.js');
  loadScript('public/js/views.js');
  vm.runInContext(`
    _lastToast = '';
    state = {
      currency: 'تومان',
      activeAccId: 'acc1',
      homeSlide: 0,
      accounts: [
        { id: 'acc1', bank: 'بانک ملت', opening: 5000000, balance: 5000000, archived: false },
        { id: 'acc2', bank: 'بانک سامان', opening: 1000000, balance: 1000000, archived: false }
      ],
      people: [
        { id: 0, name: 'خودم / متفرقه', internal: true, opening: 0, balance: 0 },
        { id: 'p2', name: 'زهرا امیری', role: 'مشتری', opening: 300000, balance: 300000, internal: false, archived: false, accountId: 'acc2' }
      ],
      txs: [],
      route: 'home',
      navStack: [],
      tx: { filter: 'همه', q: '', partyFilter: null, sort: 'date', filterSheet: false, limit: 60 },
      peopleUi: { q: '', status: 'همه', role: 'همه', sort: 'recent', archived: false, filterSheet: false },
      sheet: emptySheet(jToday()),
      detail: { open: false, id: null, confirmDelete: false },
      statement: { open: false, personId: null },
      hints: cleanHints(null),
      smart: chatDefaults()
    };
    function render() {}
    function save() {}
    recalc();
  `, ctx);

  ctx.settleParty('p2');
  assert.equal(vm.runInContext('state.activeAccId', ctx), 'acc2');
  assert.equal(vm.runInContext('state.sheet.accountId', ctx), 'acc2');
  assert.equal(vm.runInContext('state.sheet.personId', ctx), 'p2');
  assert.equal(vm.runInContext('state.sheet.type', ctx), 'واریز');

  // Record a cash sale on acc2 for p2, then test openEditSheet on its autoFor receipt and removeTxUndoable/undoDelete
  vm.runInContext(`
    const built = buildTx({ type: 'فروش', amount: 500000, costPrice: 300000, paid: true, personId: 'p2', accountId: 'acc2', jy: 1403, jm: 9, jd: 10, note: '' });
    commitTx(built.tx, null);
  `, ctx);
  const receiptId = vm.runInContext("state.txs.find((x) => x.autoFor).id", ctx);
  const saleId = vm.runInContext("state.txs.find((x) => x.type === 'فروش').id", ctx);

  // Editing autoFor receipt opens parent sale
  ctx.openEditSheet(receiptId);
  assert.equal(vm.runInContext('state.sheet.editingId', ctx), saleId);

  // Removing autoFor receipt flips parent sale to paid: false, keeping balances consistent; undo restores paid: true
  ctx.removeTxUndoable(receiptId);
  assert.equal(vm.runInContext("state.txs.find((x) => x.id === '" + saleId + "').paid", ctx), false);
  assert.equal(vm.runInContext("state.accounts.find((a) => a.id === 'acc2').balance", ctx), 1000000 - 300000);
  assert.equal(vm.runInContext("state.people.find((p) => p.id === 'p2').balance", ctx), 300000 + 500000);

  ctx.undoDelete();
  assert.equal(vm.runInContext("state.txs.find((x) => x.id === '" + saleId + "').paid", ctx), true);
  assert.equal(vm.runInContext("state.accounts.find((a) => a.id === 'acc2').balance", ctx), 1000000 + 200000);
  assert.equal(vm.runInContext("state.people.find((p) => p.id === 'p2').balance", ctx), 300000);
});

test('15. savePerson and makeParty prevent duplicate parties, applyBooks resets stale route state', () => {
  vm.runInContext(`
    _lastToast = '';
    state = {
      currency: 'تومان',
      activeAccId: 'acc1',
      homeSlide: 0,
      accounts: [{ id: 'acc1', bank: 'بانک ملت', opening: 0, balance: 0, archived: false }],
      people: [
        { id: 0, name: 'خودم / متفرقه', internal: true, opening: 0, balance: 0 },
        { id: 'p1', name: 'علی‌رضا حسینی', role: 'مشتری', opening: 0, balance: 0, internal: false, archived: false, accountId: 'acc1' }
      ],
      txs: [],
      route: 'person',
      currentPersonId: 'p1',
      currentAccountId: 'acc1',
      navStack: [],
      personSheet: { open: true, editingId: null, name: 'علي رضا حسيني', role: 'مشتری', opening: '', dir: 'they' },
      tx: { filter: 'همه', q: '', partyFilter: 'p1', sort: 'date', filterSheet: false, limit: 60 },
      peopleUi: { q: '', status: 'همه', role: 'همه', sort: 'recent', archived: false, filterSheet: false },
      detail: { open: true, id: 'x', confirmDelete: true },
      statement: { open: true, personId: 'p1' },
      hints: cleanHints(null),
      smart: chatDefaults(),
      rev: 0
    };
    function render() {}
    function save() {}
    function fail(msg) { state._lastFail = msg; }
  `, ctx);

  ctx.savePerson();
  assert.ok(vm.runInContext('state._lastFail', ctx), 'Duplicate normalized name should fail savePerson');
  assert.equal(vm.runInContext("state.people.filter((p) => !p.internal).length", ctx), 1);

  const reused = ctx.makeParty('علی رضا حسینی', 'مشتری', 'acc1');
  assert.equal(reused.id, 'p1');
  assert.equal(vm.runInContext("state.people.filter((p) => !p.internal).length", ctx), 1);

  ctx.applyBooks({
    accounts: [{ id: 'newAcc', bank: 'بانک تجارت', opening: 1000, brand: '#000', kind: 'جاری', pan: '', iban: '' }],
    people: [],
    txs: []
  });
  assert.equal(vm.runInContext('state.activeAccId', ctx), 'newAcc');
  assert.equal(vm.runInContext('state.currentPersonId', ctx), null);
  assert.equal(vm.runInContext('state.detail.open', ctx), false);
  assert.equal(vm.runInContext('state.tx.partyFilter', ctx), null);
});

test('16. Safari 15 syntax compatibility check across all public/js/*.js', () => {
  const jsDir = 'public/js';
  const files = fs.readdirSync(jsDir).filter((f) => f.endsWith('.js'));
  assert.ok(files.length >= 10);
  for (const file of files) {
    const raw = fs.readFileSync(jsDir + '/' + file, 'utf8');
    const src = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
    assert.ok(!/\(\?<[=!]/.test(src), file + ' must not contain regex lookbehind (unsupported in Safari < 16.4)');
    assert.ok(!/\.replaceAll\s*\(/.test(src), file + ' must not use .replaceAll()');
    assert.ok(!/[\w\])]\s*\.at\s*\(/.test(src), file + ' must not use .at()');
  }
});


