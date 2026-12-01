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
  navigator: {},
  document: {
    documentElement: { setAttribute() {} },
    addEventListener() {}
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

