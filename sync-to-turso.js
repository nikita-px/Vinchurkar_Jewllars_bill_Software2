'use strict';
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs'), path = require('path'), os = require('os');
const { db, tx, ready, isRemote } = require('./src/db');

if (!isRemote) {
  console.error('Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN first.');
  process.exit(1);
}

const dir = process.env.VJ_DATA_DIR || path.join(process.env.APPDATA || path.join(os.homedir(), '.vinchurkar'), 'VinchurkarBilling');
const dbFile = path.join(dir, 'billing.db');
if (!fs.existsSync(dbFile)) {
  console.error('Local database not found:', dbFile);
  process.exit(1);
}

const local = new DatabaseSync(dbFile, { readOnly: true });

(async () => {
  await ready;
  const owner = local.prepare('SELECT * FROM owner').all();
  const settings = local.prepare('SELECT * FROM settings').all();
  const customers = local.prepare('SELECT * FROM customers').all();
  const counters = local.prepare('SELECT * FROM invoice_counters').all();
  const invoices = local.prepare('SELECT * FROM invoices').all();
  const items = local.prepare('SELECT * FROM invoice_items').all();

  await tx(async q => {
    for (const r of owner) await q.run('INSERT OR IGNORE INTO owner(id,name,email,username,pass_hash,created_at) VALUES(?,?,?,?,?,?)', r.id, r.name, r.email, r.username, r.pass_hash, r.created_at);
    for (const r of settings) await q.run('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)', r.key, r.value);
    for (const r of customers) await q.run('INSERT OR IGNORE INTO customers(id,name,address,mobile,email,gstin,notes,created_at) VALUES(?,?,?,?,?,?,?,?)', r.id, r.name, r.address, r.mobile, r.email, r.gstin, r.notes, r.created_at);
    for (const r of counters) await q.run('INSERT OR REPLACE INTO invoice_counters(year,last) VALUES(?,?)', r.year, r.last);
    for (const r of invoices) await q.run('INSERT OR IGNORE INTO invoices(id,invoice_no,invoice_date,created_at,customer_id,payment_mode,status,cancel_reason,subtotal_paise,discount_paise,taxable_paise,tax_paise,round_paise,total_paise,snapshot) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', r.id, r.invoice_no, r.invoice_date, r.created_at, r.customer_id, r.payment_mode, r.status, r.cancel_reason, r.subtotal_paise, r.discount_paise, r.taxable_paise, r.tax_paise, r.round_paise, r.total_paise, r.snapshot);
    for (const r of items) await q.run('INSERT OR IGNORE INTO invoice_items(id,invoice_id,name,category,gross_mg,stone_mg,net_mg,rate_paise,making_paise,stone_paise,other_paise,discount_paise,taxable_paise,tax_bps,final_paise) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', r.id, r.invoice_id, r.name, r.category, r.gross_mg, r.stone_mg, r.net_mg, r.rate_paise, r.making_paise, r.stone_paise, r.other_paise, r.discount_paise, r.taxable_paise, r.tax_bps, r.final_paise);
  });

  console.log(`Synced to Turso: ${owner.length} owner, ${customers.length} customers, ${invoices.length} invoices.`);
  local.close();
})().catch(e => { console.error(e); process.exit(1); });
