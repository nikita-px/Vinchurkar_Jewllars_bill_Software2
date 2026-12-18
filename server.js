'use strict';
const express = require('express'), crypto = require('crypto'), path = require('path'), nodemailer = require('nodemailer');
const { db, tx, audit, secret, dir, getSettings, ready, isRemote } = require('./src/db');
const { calcBill, amountInWords } = require('./src/billing');
const { renderInvoiceBuffer } = require('./src/pdf');

const app = express();
const IDLE_MS = 5 * 60 * 1000, now = () => Date.now();
const today = () => new Date().toLocaleDateString('en-CA');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const fail = (res, code, msg) => res.status(code).json({ error: msg });
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };

app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({ 'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'self' blob:; frame-src 'self' blob:; worker-src 'self'; manifest-src 'self'; frame-ancestors 'self'", 'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' });
  if (req.method !== 'GET' && req.get('X-VJ') !== '1') return fail(res, 403, 'Forbidden'); // CSRF guard (plus SameSite=Lax)
  next();
});
app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/api', wrap(async (req, res, next) => { await ready; next(); }));

// ---------- password + validation ----------
const hashPw = pw => { const s = crypto.randomBytes(16); return 's1$' + s.toString('hex') + '$' + crypto.scryptSync(pw, s, 64, SCRYPT).toString('hex'); };
const checkPw = (pw, st) => { const [, s, h] = st.split('$'); return crypto.timingSafeEqual(crypto.scryptSync(pw, Buffer.from(s, 'hex'), 64, SCRYPT), Buffer.from(h, 'hex')); };
const DUMMY = hashPw('dummy-password-for-timing');
const strongPw = p => typeof p === 'string' && p.length >= 12 && p.length <= 128 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p) && /[^A-Za-z0-9]/.test(p);
const PW_MSG = 'Password must be 12+ characters with upper, lower, digit and symbol';
const emailOk = e => typeof e === 'string' && e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const mobileOf = m => { const x = String(m || '').replace(/[\s-]/g, '').replace(/^(\+91|91|0)/, ''); return /^[6-9]\d{9}$/.test(x) ? x : null; };
const gstinOk = g => !g || /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/.test(g);
const clean = (v, max) => String(v ?? '').trim().slice(0, max);

// ---------- sessions (HttpOnly cookie; server-side 5-minute idle expiry) ----------
const cookieOf = req => (req.get('cookie') || '').split(';').map(c => c.trim().split('=')).find(([k]) => k === 'vj_s')?.[1];
const requireAuth = wrap(async (req, res, next) => {
  const t = cookieOf(req); if (!t) return fail(res, 401, 'Please sign in');
  const h = sha(t), s = await db.get('SELECT * FROM sessions WHERE token_hash=?', h);
  if (!s) return fail(res, 401, 'Please sign in');
  if (now() - s.last_seen > IDLE_MS) { await db.run('DELETE FROM sessions WHERE token_hash=?', h); return fail(res, 401, 'Locked after 5 minutes of inactivity'); }
  await db.run('UPDATE sessions SET last_seen=? WHERE token_hash=?', now(), h); next();
});
async function startSession(res, req) {
  const t = crypto.randomBytes(32).toString('hex');
  await db.run('DELETE FROM sessions WHERE ?-last_seen>?', now(), IDLE_MS);
  await db.run('INSERT INTO sessions VALUES(?,?,?)', sha(t), now(), now());
  const isHttps = !!(req && (req.secure || req.get('x-forwarded-proto') === 'https'));
  res.set('Set-Cookie', `vj_s=${t}; HttpOnly; SameSite=Lax; Path=/${isHttps ? '; Secure' : ''}`);
}

// ---------- setup / login ----------
app.get('/api/state', wrap(async (req, res) => {
  const t = cookieOf(req), s = t && await db.get('SELECT last_seen FROM sessions WHERE token_hash=?', sha(t));
  res.json({ setup: !!(await db.get('SELECT 1 FROM owner')), authed: !!(s && now() - s.last_seen <= IDLE_MS) });
}));
app.post('/api/setup', wrap(async (req, res) => {
  const { name, email, username, password, confirm } = req.body || {};
  if (!clean(name, 100) || !emailOk(email) || !/^[A-Za-z0-9_.-]{3,32}$/.test(username || '')) return fail(res, 400, 'Check name, email and username');
  if (password !== confirm) return fail(res, 400, 'Passwords do not match');
  if (!strongPw(password)) return fail(res, 400, PW_MSG);
  const pwHash = hashPw(password);
  try {
    await tx(async q => { // owner.id CHECK(id=1) + PRIMARY KEY makes a second owner impossible at the DB level
      if (await q.get('SELECT 1 FROM owner')) throw new Error('EXISTS');
      await q.run('INSERT INTO owner VALUES(1,?,?,?,?,?)', clean(name, 100), email.toLowerCase(), username.toLowerCase(), pwHash, new Date().toISOString());
      const d = { shop_name: 'Vinchurkar Jewellers', inv_prefix: 'VJ', wm_text: 'VINCHURKAR JEWELLERS', wm_opacity: '0.12', wm_size: '56',
        default_gst_pct: '', terms: '1. Goods once sold will not be taken back.\n2. Subject to local jurisdiction.' };
      const entries = Object.entries(d);
      await q.run(`INSERT INTO settings VALUES ${entries.map(() => '(?,?)').join(',')}`, ...entries.flat());
      await audit('OWNER_CREATED', '', q);
    });
  } catch (e) {
    console.error('setup error:', e.message);
    return fail(res, 403, e.message === 'EXISTS' ? 'Setup already completed' : 'Could not complete setup');
  }
  await startSession(res, req); res.json({ ok: true });
}));
app.post('/api/login', wrap(async (req, res) => {
  const { username, password } = req.body || {};
  const since = now() - 15 * 60 * 1000, f = await db.all('SELECT ts FROM login_attempts WHERE ok=0 AND ts>? ORDER BY ts DESC', since);
  const wait = f.length < 3 ? 0 : Math.min(2 ** (f.length - 2), 900) * 1000;
  if (f.length && now() - f[0].ts < wait) return fail(res, 429, `Too many attempts. Try again in ${Math.ceil((wait - (now() - f[0].ts)) / 1000)}s`);
  const o = await db.get('SELECT * FROM owner');
  const ok = checkPw(String(password || '').slice(0, 128), o ? o.pass_hash : DUMMY) && !!o && String(username || '').toLowerCase() === o.username;
  await db.run('INSERT INTO login_attempts(ts,ok) VALUES(?,?)', now(), ok ? 1 : 0);
  if (!ok) { await audit('LOGIN_FAILED'); return fail(res, 401, 'Invalid username or password'); }
  await db.run('DELETE FROM login_attempts WHERE ts<?', since); await audit('LOGIN_OK'); await startSession(res, req); res.json({ ok: true });
}));
app.post('/api/logout', wrap(async (req, res) => { const t = cookieOf(req); if (t) await db.run('DELETE FROM sessions WHERE token_hash=?', sha(t)); res.json({ ok: true }); }));

// ---------- email OTP password recovery ----------
const hm = c => crypto.createHmac('sha256', secret).update(c).digest('hex');
async function sendOtp(to, code) {
  if (!process.env.SMTP_HOST) { console.warn('SMTP not configured; OTP email not sent.'); return; }
  const port = +process.env.SMTP_PORT || 587;
  const tr = nodemailer.createTransport({ host: process.env.SMTP_HOST, port, secure: port === 465, requireTLS: port !== 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } });
  await tr.sendMail({ from: process.env.SMTP_FROM || process.env.SMTP_USER, to, subject: 'Vinchurkar Jewellers password reset code',
    text: `Your one-time code is ${code}. It expires in 5 minutes. If you did not request it, ignore this email.` });
}
app.post('/api/forgot', wrap(async (req, res) => {
  const email = String((req.body || {}).email || '').toLowerCase(), o = await db.get('SELECT email FROM owner');
  res.json({ ok: true, message: 'If that address is registered, a code has been sent.' }); // identical response either way
  if (!o || o.email !== email) return;
  const last = await db.get('SELECT created_at FROM otp ORDER BY id DESC LIMIT 1');
  if (last && now() - last.created_at < 60000) return; // 60s cooldown
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  await tx(async q => { await q.run('UPDATE otp SET used=1 WHERE used=0'); await q.run('INSERT INTO otp(code_hmac,expires_at,created_at) VALUES(?,?,?)', hm(code), now() + 300000, now()); });
  sendOtp(email, code).catch(e => console.error('OTP email failed:', e.code || 'error'));
}));
app.post('/api/reset', wrap(async (req, res) => {
  const { email, otp, password, confirm } = req.body || {};
  if (password !== confirm || !strongPw(password)) return fail(res, 400, password !== confirm ? 'Passwords do not match' : PW_MSG);
  const bad = () => fail(res, 400, 'Invalid or expired code');
  const o = await db.get('SELECT email FROM owner'), r = await db.get('SELECT * FROM otp WHERE used=0 ORDER BY id DESC LIMIT 1');
  if (!o || o.email !== String(email || '').toLowerCase() || !r || r.expires_at < now() || r.attempts >= 5) return bad();
  await db.run('UPDATE otp SET attempts=attempts+1 WHERE id=?', r.id);
  const a = Buffer.from(hm(String(otp || ''))), b = Buffer.from(r.code_hmac);
  if (!crypto.timingSafeEqual(a, b)) return bad();
  const pwHash = hashPw(password);
  await tx(async q => { await q.run('UPDATE otp SET used=1 WHERE id=?', r.id); await q.run('UPDATE owner SET pass_hash=? WHERE id=1', pwHash);
    await q.run('DELETE FROM sessions'); await q.run('DELETE FROM login_attempts'); await audit('PASSWORD_RESET', '', q); });
  res.json({ ok: true });
}));

// ---------- everything below requires login ----------
const api = express.Router(); api.use(requireAuth); app.use('/api', api);

api.post('/ping', (req, res) => res.json({ ok: true }));
api.get('/settings', wrap(async (req, res) => res.json(await getSettings())));
api.put('/settings', wrap(async (req, res) => {
  const allowed = ['shop_name', 'address', 'phone', 'email', 'gstin', 'est_year', 'footer', 'terms', 'wm_text', 'wm_opacity', 'wm_size', 'inv_prefix', 'default_gst_pct'];
  const b = req.body || {}; if (!gstinOk(b.gstin || '')) return fail(res, 400, 'Invalid GSTIN format');
  if (b.inv_prefix !== undefined && !/^[A-Z0-9-]{1,10}$/.test(b.inv_prefix)) return fail(res, 400, 'Invoice prefix: 1-10 capitals/digits');
  await tx(async q => { for (const k of allowed) if (b[k] !== undefined) await q.run('INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, clean(b[k], 1000)); await audit('SETTINGS_CHANGED', Object.keys(b).join(','), q); });
  res.json({ ok: true });
}));
api.get('/customers', wrap(async (req, res) => {
  const q = '%' + clean(req.query.q, 50) + '%';
  res.json(await db.all('SELECT * FROM customers WHERE name LIKE ? OR mobile LIKE ? ORDER BY name LIMIT 20', q, q));
}));
api.post('/calc', (req, res) => { try { res.json(calcBill(req.body.items, { intraState: req.body.intraState !== false })); } catch (e) { fail(res, 400, e.message); } });

api.post('/invoices', wrap(async (req, res) => {
  try {
    const { customer: c = {}, items, paymentMode, intraState } = req.body || {};
    const mobile = mobileOf(c.mobile);
    if (!clean(c.name, 100) || !clean(c.address, 300) || !mobile) return fail(res, 400, 'Customer name, address and a valid Indian mobile number are required');
    if (c.email && !emailOk(c.email)) return fail(res, 400, 'Invalid customer email');
    if (!gstinOk(clean(c.gstin, 15).toUpperCase())) return fail(res, 400, 'Invalid customer GSTIN');
    if (!['Cash', 'UPI', 'Card', 'Bank Transfer', 'Cheque'].includes(paymentMode)) return fail(res, 400, 'Invalid payment mode');
    if (!(items || []).every(i => clean(i.name, 100))) return fail(res, 400, 'Every item needs a name');
    const bill = calcBill(items, { intraState: intraState !== false }), shop = await getSettings(), date = today();
    const inv = await tx(async q => {
      let cust = await q.get('SELECT * FROM customers WHERE mobile=? AND lower(name)=lower(?)', mobile, clean(c.name, 100));
      if (!cust) cust = await q.get('INSERT INTO customers(name,address,mobile,email,gstin,notes,created_at) VALUES(?,?,?,?,?,?,?) RETURNING *',
        clean(c.name, 100), clean(c.address, 300), mobile, clean(c.email, 254), clean(c.gstin, 15).toUpperCase(), clean(c.notes, 500), new Date().toISOString());
      const year = +date.slice(0, 4), n = (await q.get('INSERT INTO invoice_counters VALUES(?,1) ON CONFLICT(year) DO UPDATE SET last=last+1 RETURNING last', year)).last;
      const invoiceNo = `${shop.inv_prefix || 'VJ'}-${year}-${String(n).padStart(6, '0')}`;
      const snapshot = { invoiceNo, invoiceDate: date, paymentMode, customer: { name: cust.name, address: cust.address, mobile: cust.mobile, email: cust.email, gstin: cust.gstin }, shop, bill };
      const invId = (await q.get(`INSERT INTO invoices(invoice_no,invoice_date,created_at,customer_id,payment_mode,subtotal_paise,discount_paise,taxable_paise,tax_paise,round_paise,total_paise,snapshot)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`, invoiceNo, date, new Date().toISOString(), cust.id, paymentMode, bill.subtotal, bill.discount, bill.taxable, bill.tax, bill.rounding, bill.total, JSON.stringify(snapshot))).id;
      const itemPh = '(?,?,?,?,?,?,?,?,?,?,?,?,?,?)';
      await q.run(`INSERT INTO invoice_items(invoice_id,name,category,gross_mg,stone_mg,net_mg,rate_paise,making_paise,stone_paise,other_paise,discount_paise,taxable_paise,tax_bps,final_paise) VALUES ${bill.items.map(() => itemPh).join(',')}`,
        ...bill.items.flatMap(i => [invId, i.name, i.category, i.grossMg, i.stoneMg, i.netMg, i.ratePaise, i.makingPaise, i.stonePaise, i.otherPaise, i.discountPaise, i.taxablePaise, i.taxBps, i.finalPaise]));
      await audit('INVOICE_CREATED', invoiceNo, q); return { invoiceNo, total: bill.total };
    });
    res.json(inv);
  } catch (e) { console.error('create invoice:', e.message); fail(res, 400, /Invalid|must|exceeds|Add at least|Too many/.test(e.message) ? e.message : `Could not save invoice (${e.message})`); }
}));
const listSql = `SELECT i.invoice_no,i.invoice_date,i.payment_mode,i.status,i.total_paise,c.name customer,c.mobile FROM invoices i JOIN customers c ON c.id=i.customer_id`;
api.get('/invoices', wrap(async (req, res) => {
  const q = req.query, w = [], p = [];
  if (q.q) { w.push('(i.invoice_no LIKE ? OR c.name LIKE ? OR c.mobile LIKE ?)'); const l = '%' + clean(q.q, 50) + '%'; p.push(l, l, l); }
  if (/^\d{4}-\d{2}-\d{2}$/.test(q.from || '')) { w.push('i.invoice_date>=?'); p.push(q.from); }
  if (/^\d{4}-\d{2}-\d{2}$/.test(q.to || '')) { w.push('i.invoice_date<=?'); p.push(q.to); }
  if (q.mode) { w.push('i.payment_mode=?'); p.push(clean(q.mode, 20)); }
  res.json(await db.all(listSql + (w.length ? ' WHERE ' + w.join(' AND ') : '') + ' ORDER BY i.id DESC LIMIT 200', ...p));
}));
const byNo = no => db.get('SELECT * FROM invoices WHERE invoice_no=?', no);
api.get('/invoices/:no', wrap(async (req, res) => { const i = await byNo(req.params.no); if (!i) return fail(res, 404, 'Invoice not found');
  const snap = JSON.parse(i.snapshot);
  res.json({ ...snap, status: i.status, cancelReason: i.cancel_reason, amountInWords: amountInWords(snap.bill.total) }); }));
api.get('/invoices/:no/pdf', wrap(async (req, res) => {
  const i = await byNo(req.params.no);
  if (!i) return fail(res, 404, 'Invoice not found');
  try {
    const buf = await renderInvoiceBuffer(JSON.parse(i.snapshot));
    const disp = req.query.download === '1' ? 'attachment' : 'inline';
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Length': String(buf.length),
      'Content-Disposition': `${disp}; filename="${i.invoice_no}.pdf"`,
      'Content-Security-Policy': "frame-ancestors 'self'",
      'Cache-Control': 'private, max-age=0, must-revalidate'
    });
    res.send(buf);
  } catch (e) {
    console.error('render pdf:', e.message);
    fail(res, 500, 'Could not generate PDF');
  }
}));
api.post('/invoices/:no/cancel', wrap(async (req, res) => {
  const i = await byNo(req.params.no), reason = clean((req.body || {}).reason, 200);
  if (!i) return fail(res, 404, 'Invoice not found'); if (i.status === 'CANCELLED') return fail(res, 400, 'Already cancelled'); if (!reason) return fail(res, 400, 'Reason required');
  await tx(async q => { await q.run("UPDATE invoices SET status='CANCELLED',cancel_reason=? WHERE id=?", reason, i.id); await audit('INVOICE_CANCELLED', i.invoice_no, q); }); res.json({ ok: true });
}));

// ---------- reports: only FINAL invoices count; cancelled excluded; total = amount payable (after discount, tax, rounding) ----------
api.get('/reports/summary', wrap(async (req, res) => {
  const d = today(), m = d.slice(0, 7), pm = new Date(+d.slice(0, 4), +d.slice(5, 7) - 2, 1).toLocaleDateString('en-CA').slice(0, 7);
  const agg = (w, ...p) => db.get(`SELECT COUNT(*) n, COALESCE(SUM(total_paise),0) t FROM invoices WHERE status='FINAL' AND ${w}`, ...p);
  res.json({ today: await agg('invoice_date=?', d), month: await agg('substr(invoice_date,1,7)=?', m), prevMonth: await agg('substr(invoice_date,1,7)=?', pm),
    all: (await db.get('SELECT COUNT(*) n FROM invoices')).n, recent: await db.all(listSql + ' ORDER BY i.id DESC LIMIT 8'),
    byMode: await db.all("SELECT payment_mode mode,COUNT(*) n,SUM(total_paise) t FROM invoices WHERE status='FINAL' AND invoice_date=? GROUP BY payment_mode", d) });
}));
api.get('/reports/range', wrap(async (req, res) => {
  const from = req.query.from, to = req.query.to; if (!/^\d{4}-\d{2}-\d{2}$/.test(from || '') || !/^\d{4}-\d{2}-\d{2}$/.test(to || '') || from > to) return fail(res, 400, 'Choose a valid date range');
  res.json({ days: await db.all("SELECT invoice_date d,COUNT(*) n,SUM(total_paise) t FROM invoices WHERE status='FINAL' AND invoice_date BETWEEN ? AND ? GROUP BY d ORDER BY d", from, to),
    byMode: await db.all("SELECT payment_mode mode,COUNT(*) n,SUM(total_paise) t FROM invoices WHERE status='FINAL' AND invoice_date BETWEEN ? AND ? GROUP BY payment_mode", from, to) });
}));
api.post('/backup', wrap(async (req, res) => {
  if (isRemote) { await audit('BACKUP_CREATED', 'turso-cloud'); return res.json({ ok: true, file: 'Turso Cloud (replicated automatically)' }); }
  const f = path.join(dir, 'backups', `billing-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
  await db.exec(`VACUUM INTO '${f.replace(/'/g, "''")}'`); await audit('BACKUP_CREATED'); res.json({ ok: true, file: f });
}));
api.get('/audit', wrap(async (req, res) => res.json(await db.all('SELECT ts,event,detail FROM audit_logs ORDER BY id DESC LIMIT 100'))));

app.use((e, req, res, next) => { console.error(e.message); fail(res, 500, 'Something went wrong'); });
const PORT = +process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';
if (require.main === module) ready.then(() => app.listen(PORT, HOST, () => console.log(`Vinchurkar Billing running at http://${HOST}:${PORT} (${isRemote ? 'Turso Cloud' : 'Local SQLite'})`))).catch(e => { console.error('DB init failed:', e); process.exit(1); });
module.exports = app;
