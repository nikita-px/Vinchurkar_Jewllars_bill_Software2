'use strict';
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS owner(id INTEGER PRIMARY KEY CHECK(id=1), name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
    username TEXT NOT NULL UNIQUE, pass_hash TEXT NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS customers(id INTEGER PRIMARY KEY, name TEXT NOT NULL, address TEXT NOT NULL, mobile TEXT NOT NULL,
    email TEXT, gstin TEXT, notes TEXT, created_at TEXT NOT NULL, UNIQUE(mobile,name))`,
  `CREATE TABLE IF NOT EXISTS invoice_counters(year INTEGER PRIMARY KEY, last INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS invoices(id INTEGER PRIMARY KEY, invoice_no TEXT NOT NULL UNIQUE, invoice_date TEXT NOT NULL,
    created_at TEXT NOT NULL, customer_id INTEGER NOT NULL REFERENCES customers(id), payment_mode TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'FINAL' CHECK(status IN('FINAL','CANCELLED')), cancel_reason TEXT,
    subtotal_paise INTEGER NOT NULL, discount_paise INTEGER NOT NULL, taxable_paise INTEGER NOT NULL, tax_paise INTEGER NOT NULL,
    round_paise INTEGER NOT NULL, total_paise INTEGER NOT NULL, snapshot TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS invoice_items(id INTEGER PRIMARY KEY, invoice_id INTEGER NOT NULL REFERENCES invoices(id),
    name TEXT NOT NULL, category TEXT, gross_mg INTEGER, stone_mg INTEGER, net_mg INTEGER, rate_paise INTEGER, making_paise INTEGER,
    stone_paise INTEGER, other_paise INTEGER, discount_paise INTEGER, taxable_paise INTEGER, tax_bps INTEGER, final_paise INTEGER)`,
  `CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS otp(id INTEGER PRIMARY KEY, code_hmac TEXT NOT NULL, expires_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0, used INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS login_attempts(id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, ok INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS audit_logs(id INTEGER PRIMARY KEY, ts TEXT NOT NULL, event TEXT NOT NULL, detail TEXT)`,
  `CREATE INDEX IF NOT EXISTS ix_inv_date ON invoices(invoice_date)`,
  `CREATE INDEX IF NOT EXISTS ix_inv_cust ON invoices(customer_id)`,
  `CREATE INDEX IF NOT EXISTS ix_cust_mobile ON customers(mobile)`,
  `CREATE TRIGGER IF NOT EXISTS inv_immutable BEFORE UPDATE OF invoice_no,invoice_date,customer_id,payment_mode,total_paise,taxable_paise,
    tax_paise,subtotal_paise,snapshot ON invoices BEGIN SELECT RAISE(ABORT,'Finalised invoices are immutable'); END`,
  `CREATE TRIGGER IF NOT EXISTS inv_nodelete BEFORE DELETE ON invoices BEGIN SELECT RAISE(ABORT,'Invoices cannot be deleted'); END`,
  `CREATE TRIGGER IF NOT EXISTS items_noupdate BEFORE UPDATE ON invoice_items BEGIN SELECT RAISE(ABORT,'Immutable'); END`,
  `CREATE TRIGGER IF NOT EXISTS items_nodelete BEFORE DELETE ON invoice_items BEGIN SELECT RAISE(ABORT,'Immutable'); END`
];

let dir = process.env.VJ_DATA_DIR || path.join(process.env.APPDATA || path.join(os.homedir(), '.vinchurkar'), 'VinchurkarBilling');
try {
  fs.mkdirSync(path.join(dir, 'backups'), { recursive: true, mode: 0o700 });
} catch {
  dir = path.join(os.homedir(), '.vinchurkar', 'VinchurkarBilling');
  fs.mkdirSync(path.join(dir, 'backups'), { recursive: true, mode: 0o700 });
}

const keyFile = path.join(dir, 'server.key');
if (!process.env.OTP_SECRET && !fs.existsSync(keyFile)) fs.writeFileSync(keyFile, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
const secret = process.env.OTP_SECRET || fs.readFileSync(keyFile, 'utf8');

const tursoUrl = (process.env.TURSO_DATABASE_URL || '').trim();
const tursoToken = (process.env.TURSO_AUTH_TOKEN || '').trim();
const isRemote = !!tursoUrl;

let rawDb = null;
let db, tx, ready;

if (isRemote) {
  const baseEndpoint = tursoUrl.replace(/^libsql:\/\//i, 'https://').replace(/\/$/, '') + '/v2/pipeline';
  const encArg = v => {
    if (v === null || v === undefined) return { type: 'null' };
    if (typeof v === 'bigint') return { type: 'integer', value: String(v) };
    if (typeof v === 'number') return Number.isInteger(v) ? { type: 'integer', value: String(v) } : { type: 'float', value: v };
    return { type: 'text', value: String(v) };
  };
  const decVal = c => (!c || c.type === 'null') ? null : (c.type === 'integer' || c.type === 'float') ? Number(c.value) : c.value;
  const decResult = res => {
    const cols = (res.cols || []).map(c => c.name);
    const rows = (res.rows || []).map(r => Object.fromEntries(cols.map((k, i) => [k, decVal(r[i])])));
    return { rows, lastInsertRowid: res.last_insert_rowid ? Number(res.last_insert_rowid) : 0, changes: res.affected_row_count || 0 };
  };
  async function pipeline(endpoint, baton, stmts, closeAfter) {
    const requests = stmts.map(s => typeof s === 'string' ? { type: 'execute', stmt: { sql: s } } : { type: 'execute', stmt: { sql: s.sql, args: (s.args || []).map(encArg) } });
    if (closeAfter) requests.push({ type: 'close' });
    const r = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(tursoToken ? { Authorization: `Bearer ${tursoToken}` } : {}) },
      body: JSON.stringify({ baton, requests })
    });
    if (!r.ok) { const txt = await r.text().catch(() => ''); throw new Error(`Turso HTTP ${r.status}${txt ? ': ' + txt.slice(0, 200) : ''}`); }
    const data = await r.json();
    const results = (data.results || []).slice(0, stmts.length).map(item => {
      if (item.type === 'error') throw new Error(item.error?.message || 'Database error');
      return decResult(item.response.result);
    });
    return { baton: data.baton, baseUrl: data.base_url ? data.base_url.replace(/\/$/, '') + '/v2/pipeline' : endpoint, results };
  }
  const makeClient = (endpoint, baton, closeEach) => ({
    async get(sql, ...args) { return (await pipeline(endpoint, baton, [{ sql, args }], closeEach)).results[0].rows[0]; },
    async all(sql, ...args) { return (await pipeline(endpoint, baton, [{ sql, args }], closeEach)).results[0].rows; },
    async run(sql, ...args) { const r = (await pipeline(endpoint, baton, [{ sql, args }], closeEach)).results[0]; return { lastInsertRowid: r.lastInsertRowid, changes: r.changes }; },
    async exec(sql) { await pipeline(endpoint, baton, [sql], closeEach); }
  });
  db = makeClient(baseEndpoint, null, true);
  tx = async fn => {
    let endpoint = baseEndpoint;
    const open = await pipeline(endpoint, null, ['PRAGMA foreign_keys=ON', 'BEGIN IMMEDIATE'], false);
    let baton = open.baton;
    if (open.baseUrl) endpoint = open.baseUrl;
    const runTx = async stmts => {
      const res = await pipeline(endpoint, baton, stmts, false);
      if (res.baton) baton = res.baton;
      if (res.baseUrl) endpoint = res.baseUrl;
      return res;
    };
    const q = {
      async get(sql, ...args) { return (await runTx([{ sql, args }])).results[0].rows[0]; },
      async all(sql, ...args) { return (await runTx([{ sql, args }])).results[0].rows; },
      async run(sql, ...args) { const r = (await runTx([{ sql, args }])).results[0]; return { lastInsertRowid: r.lastInsertRowid, changes: r.changes }; },
      async exec(sql) { await runTx([sql]); }
    };
    try {
      const r = await fn(q);
      await pipeline(endpoint, baton, ['COMMIT'], true);
      return r;
    } catch (e) {
      if (baton) await pipeline(endpoint, baton, ['ROLLBACK'], true).catch(() => {});
      throw e;
    }
  };
  ready = pipeline(baseEndpoint, null, ['PRAGMA foreign_keys=ON', ...SCHEMA], true).then(() => {});
} else {
  rawDb = new DatabaseSync(path.join(dir, 'billing.db'));
  rawDb.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;');
  rawDb.exec(SCHEMA.join(';\n') + ';');
  db = {
    async get(sql, ...args) { return rawDb.prepare(sql).get(...args); },
    async all(sql, ...args) { return rawDb.prepare(sql).all(...args); },
    async run(sql, ...args) { return rawDb.prepare(sql).run(...args); },
    async exec(sql) { rawDb.exec(sql); }
  };
  tx = async fn => {
    rawDb.exec('BEGIN IMMEDIATE');
    try { const r = await fn(db); rawDb.exec('COMMIT'); return r; } catch (e) { rawDb.exec('ROLLBACK'); throw e; }
  };
  ready = Promise.resolve();
}

const audit = (event, detail = '', q = db) => q.run('INSERT INTO audit_logs(ts,event,detail) VALUES(?,?,?)', new Date().toISOString(), event, detail);
const getSettings = async (q = db) => Object.fromEntries((await q.all('SELECT key,value FROM settings')).map(r => [r.key, r.value]));
const closeDb = () => { if (rawDb) rawDb.close(); };

module.exports = { db, tx, audit, secret, dir, getSettings, ready, isRemote, closeDb };
