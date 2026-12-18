'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = p => '₹' + (p / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
async function api(p, m = 'GET', b) {
  const r = await fetch('/api' + p, { method: m, headers: { 'Content-Type': 'application/json', 'X-VJ': '1' }, body: b ? JSON.stringify(b) : undefined });
  let d = {}; try { d = await r.json(); } catch {}
  if (r.status === 401 && !['/login'].includes(p)) showAuth('login', d.error);
  if (!r.ok) throw new Error(d.error || `Server returned ${r.status}`); return d;
}
const inp = (id, label, type = 'text', extra = '') => `<label>${label}<input id="${id}" type="${type}" ${extra}></label>`;
const val = id => $('#' + id).value;
const msg = (t, ok) => { const m = $('#msg'); m.className = ok ? 'ok' : 'err'; m.style.fontWeight = '600'; m.textContent = t; if (t) m.scrollIntoView({ block: 'center', behavior: 'smooth' }); };
const isMobile = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/i.test(navigator.userAgent));
const isWebKit = () => /AppleWebKit/i.test(navigator.userAgent) && !/Chrome|Chromium|CriOS|Edg|EdgiOS|OPR|Firefox|FxiOS/i.test(navigator.userAgent);
const preferReceipt = () => isMobile() || isWebKit();
function renderInvoiceHtml(s) {
  const sh = s.shop || {}, c = s.customer || {}, b = s.bill || { items: [] };
  const rows = b.items.map((it, n) => `<tr><td>${n + 1}</td><td><b>${esc(it.name)}</b>${it.category ? ' (' + esc(it.category) + ')' : ''}${it.description ? '<br><small>' + esc(it.description) + '</small>' : ''}<br><small>Tax ${(it.taxBps / 100).toFixed(2)}%</small></td><td>${inr(it.ratePaise)}</td><td>${(it.netMg / 1000).toFixed(3)} g</td><td>${inr(it.makingPaise)}</td><td>${inr((it.stonePaise || 0) + (it.otherPaise || 0))}</td><td>${inr(it.finalPaise - it.taxPaise)}</td></tr>`).join('');
  return `<div class="inv-paper"><div class="inv-hdr"><h2>${esc(sh.shop_name || 'Vinchurkar Jewellers')}</h2>` +
    (sh.est_year ? `<div><small>Est. ${esc(sh.est_year)}</small></div>` : '') +
    (sh.address ? `<div><small>${esc(sh.address)}</small></div>` : '') +
    ([sh.phone && 'Phone: ' + sh.phone, sh.email].filter(Boolean).length ? `<div><small>${esc([sh.phone && 'Phone: ' + sh.phone, sh.email].filter(Boolean).join(' | '))}</small></div>` : '') +
    (sh.gstin ? `<div><small>GSTIN: ${esc(sh.gstin)}</small></div>` : '') +
    `</div><h3 style="text-align:center;color:var(--ink);margin:6px 0">RETAIL INVOICE ${s.status === 'CANCELLED' ? '(CANCELLED)' : ''}</h3>` +
    `<div class="inv-meta"><div><b style="color:var(--gold)">Invoice No: ${esc(s.invoiceNo)}</b><br><b>Customer:</b> ${esc(c.name)}<br>${esc(c.address)}<br>Mobile: ${esc(c.mobile)}${c.gstin ? '<br>GSTIN: ' + esc(c.gstin) : ''}</div>` +
    `<div style="text-align:right">Date: ${esc(s.invoiceDate)}<br>Payment: ${esc(s.paymentMode)}</div></div>` +
    `<table><tr><th>#</th><th>Description</th><th>Rate/g</th><th>Weight</th><th>Making</th><th>Other</th><th>Amount</th></tr>${rows}</table>` +
    `<div class="inv-tot"><div><span>Subtotal</span><span>${inr(b.subtotal)}</span></div>` +
    (b.discount ? `<div><span>Discount</span><span>- ${inr(b.discount)}</span></div>` : '') +
    `<div><span>Taxable amount</span><span>${inr(b.taxable)}</span></div>` +
    (b.cgst ? `<div><span>CGST</span><span>${inr(b.cgst)}</span></div>` : '') +
    (b.sgst ? `<div><span>SGST</span><span>${inr(b.sgst)}</span></div>` : '') +
    (b.igst ? `<div><span>IGST</span><span>${inr(b.igst)}</span></div>` : '') +
    `<div><span>Grand total</span><span>${inr(b.taxable + b.tax)}</span></div>` +
    `<div><span>Rounding</span><span>${b.rounding < 0 ? '- ' : ''}${inr(Math.abs(b.rounding))}</span></div>` +
    `<div class="grand"><span>AMOUNT PAYABLE</span><span>${inr(b.total)}</span></div></div>` +
    (s.amountInWords ? `<p style="font-size:12px;font-style:italic;margin-top:10px">Amount in words: ${esc(s.amountInWords)}</p>` : '') +
    (sh.terms ? `<p style="font-size:11px;margin-top:10px"><b>Terms &amp; Conditions</b><br>${esc(sh.terms).replace(/\n/g, '<br>')}</p>` : '') +
    `<div class="inv-sign"><div>Customer Signature</div><div>Authorized Signature</div></div>` +
    (sh.footer ? `<p style="text-align:center;color:var(--gold);font-size:11px;margin-top:14px">${esc(sh.footer)}</p>` : '') +
    `</div>`;
}
async function fetchPdfBlob(no) {
  const r = await fetch(`/api/invoices/${encodeURIComponent(no)}/pdf`, { headers: { 'X-VJ': '1' } });
  if (r.status === 401) { let d = {}; try { d = await r.json(); } catch {} showAuth('login', d.error); throw new Error(d.error || 'Please sign in'); }
  if (!r.ok) { let d = {}; try { d = await r.json(); } catch {} throw new Error(d.error || 'Could not generate PDF'); }
  return r.blob();
}
async function fetchPdfUrl(no) {
  return URL.createObjectURL(await fetchPdfBlob(no));
}
function downloadBlobUrl(url, no) {
  const a = document.createElement('a'); a.href = url; a.download = `${no}.pdf`; document.body.appendChild(a); a.click(); a.remove();
}
async function saveOrSharePdf(no) {
  try {
    const blob = await fetchPdfBlob(no);
    const file = new File([blob], `${no}.pdf`, { type: 'application/pdf' });
    if (isMobile() && navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: `Invoice ${no}` });
      return;
    }
    const url = URL.createObjectURL(blob);
    downloadBlobUrl(url, no);
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  } catch (e) {
    if (e && e.name !== 'AbortError') alert(e.message || 'Could not save PDF');
  }
}
async function openPdfTab(no) {
  const win = window.open('', '_blank');
  if (win) { try { win.document.title = `Invoice ${no}`; win.document.body.innerHTML = '<p style="font-family:sans-serif;padding:24px">Loading PDF...</p>'; } catch {} }
  try {
    const url = await fetchPdfUrl(no);
    if (win) win.location.replace(url);
    else await saveOrSharePdf(no);
  } catch (e) { if (win) win.close(); alert(e.message); }
}
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
async function attachPreloadedPdf(no, { dlEl, tabEl, shareEl }) {
  try {
    const blob = await fetchPdfBlob(no);
    const url = URL.createObjectURL(blob);
    if (dlEl) { dlEl.href = url; dlEl.download = `${no}.pdf`; dlEl.onclick = null; }
    if (tabEl) {
      if (isStandalone()) {
        tabEl.href = url; tabEl.target = '_blank'; tabEl.removeAttribute('rel');
        tabEl.onclick = e => { e.preventDefault(); const w = window.open(url, '_blank'); if (!w) location.href = url; };
      } else {
        tabEl.href = `/api/invoices/${encodeURIComponent(no)}/pdf`;
        tabEl.target = '_blank'; tabEl.rel = 'noopener'; tabEl.onclick = null;
      }
    }
    if (shareEl && typeof File !== 'undefined' && navigator.canShare) {
      const file = new File([blob], `${no}.pdf`, { type: 'application/pdf' });
      if (navigator.canShare({ files: [file] })) {
        shareEl.style.display = 'inline-block';
        shareEl.onclick = () => navigator.share({ files: [file], title: `Invoice ${no}` }).catch(() => {});
      }
    }
    return url;
  } catch { return null; }
}
let activePdfUrl = null;
function closePdfModal() {
  document.body.classList.remove('printing-modal');
  $('#pdfModal').style.display = 'none';
  $('#pdfFrame').src = 'about:blank';
  $('#pdfSheet').innerHTML = '';
  $('#mShare').style.display = 'none';
  if (activePdfUrl) { URL.revokeObjectURL(activePdfUrl); activePdfUrl = null; }
}
$('#mClose').onclick = closePdfModal;
$('#pdfModal').onclick = e => { if (e.target.id === 'pdfModal') closePdfModal(); };
async function openPdf(no, download = false) {
  try {
    if (download) return await saveOrSharePdf(no);
    const snap = await api('/invoices/' + encodeURIComponent(no));
    const pdfApiUrl = `/api/invoices/${encodeURIComponent(no)}/pdf`;
    closePdfModal();
    document.body.classList.add('printing-modal');
    $('#pdfTitle').textContent = `Invoice ${no}`;
    $('#pdfSheet').innerHTML = renderInvoiceHtml(snap);
    $('#mTab').onclick = e => { e.preventDefault(); openPdfTab(no); };
    $('#mTab').href = pdfApiUrl;
    $('#mDl').onclick = e => { e.preventDefault(); saveOrSharePdf(no); };
    $('#mDl').href = `${pdfApiUrl}?download=1`;
    $('#mDl').download = `${no}.pdf`;
    if (preferReceipt()) {
      $('#pdfFrame').style.display = 'none';
      $('#pdfSheet').style.display = 'block';
      $('#mPrint').onclick = () => window.print();
    } else {
      $('#pdfSheet').style.display = 'none';
      $('#pdfFrame').style.display = 'block';
      $('#pdfFrame').src = pdfApiUrl;
      $('#mPrint').onclick = () => { try { $('#pdfFrame').contentWindow.focus(); $('#pdfFrame').contentWindow.print(); } catch { window.print(); } };
    }
    $('#pdfModal').style.display = 'flex';
    activePdfUrl = await attachPreloadedPdf(no, { dlEl: $('#mDl'), tabEl: $('#mTab'), shareEl: $('#mShare') });
  } catch (e) { alert(e.message); }
}

// ---------- auth screens ----------
function showAuth(mode, note) {
  $('#app').style.display = 'none'; const a = $('#auth'); a.style.display = 'block'; clearTimeout(idle);
  const T = { setup: ['First-time setup', 'Create the one and only owner account.', inp('name', 'Owner name') + inp('email', 'Registered email', 'email') + inp('username', 'Username') + inp('password', 'Password (12+ chars, upper, lower, digit, symbol)', 'password', 'autocomplete="new-password"') + inp('confirm', 'Confirm password', 'password', 'autocomplete="new-password"'), 'Create owner account'],
    login: ['Sign in', note || 'Owner access only.', inp('username', 'Username') + inp('password', 'Password', 'password'), 'Sign in'],
    forgot: ['Forgot password', 'Enter your registered email to receive a 6-digit code.', inp('email', 'Registered email', 'email'), 'Send code'],
    reset: ['Reset password', 'Enter the code from your email (valid 5 minutes).', inp('email', 'Registered email', 'email') + inp('otp', '6-digit code', 'text', 'inputmode="numeric" maxlength="6"') + inp('password', 'New password', 'password') + inp('confirm', 'Confirm new password', 'password'), 'Set new password'] }[mode];
  a.innerHTML = `<h1>Vinchurkar Jewellers</h1><h3>${T[0]}</h3><p>${esc(T[1])}</p>${T[2]}<button class="p" id="go">${T[3]}</button><div id="msg"></div>` +
    (mode === 'login' ? '<p><a id="fp">Forgot password?</a></p>' : mode === 'forgot' || mode === 'reset' ? '<p><a id="bk">Back to sign in</a></p>' : '');
  if ($('#fp')) $('#fp').onclick = () => showAuth('forgot'); if ($('#bk')) $('#bk').onclick = () => showAuth('login');
  $('#go').onclick = async () => {
    try {
      const f = id => $('#' + id) ? val(id) : undefined;
      const body = { name: f('name'), email: f('email'), username: f('username'), password: f('password'), confirm: f('confirm'), otp: f('otp') };
      if (mode === 'setup' || mode === 'login') { await api('/' + mode, 'POST', body); enter(); }
      else if (mode === 'forgot') { const r = await api('/forgot', 'POST', body); msg(r.message, true); setTimeout(() => showAuth('reset'), 1200); }
      else { await api('/reset', 'POST', body); showAuth('login', 'Password updated. Please sign in.'); }
    } catch (e) { msg(e.message); }
  };
  a.querySelectorAll('input').forEach(i => i.onkeydown = e => { if (e.key === 'Enter') $('#go').click(); });
}
let idle, lastPing = 0; const IDLE = 5 * 60 * 1000;
function bump(keepServerAlive) {
  clearTimeout(idle);
  idle = setTimeout(() => api('/logout', 'POST').finally(() => showAuth('login', 'Locked after 5 minutes of inactivity.')), IDLE);
  if (keepServerAlive && Date.now() - lastPing > 60000) {
    lastPing = Date.now();
    fetch('/api/ping', { method: 'POST', headers: { 'X-VJ': '1' } }).catch(() => {});
  }
}
['click', 'keydown', 'touchstart'].forEach(e => document.addEventListener(e, () => { if ($('#app').style.display === 'block') bump(true); }, { passive: true }));
document.addEventListener('mousemove', () => { if ($('#app').style.display === 'block') bump(false); }, { passive: true });
function enter() { $('#auth').style.display = 'none'; $('#app').style.display = 'block'; lastPing = Date.now(); bump(false); go('dash'); }
$('#lock').onclick = () => api('/logout', 'POST').then(() => showAuth('login'));
document.querySelectorAll('nav [data-v]').forEach(b => b.onclick = () => go(b.dataset.v));
async function go(v) {
  document.querySelectorAll('nav [data-v]').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  try { await views[v](); } catch (e) { $('#main').innerHTML = `<p class="err">${esc(e.message)}</p>`; }
}
const bars = (data, h = 160) => { const mx = Math.max(1, ...data.map(d => d.value)), w = Math.max(12, Math.floor(640 / Math.max(1, data.length)));
  return `<svg viewBox="0 0 ${data.length * w + 10} ${h + 30}" style="width:100%;max-height:230px">` + data.map((d, i) => { const bh = d.value / mx * h;
    return `<rect x="${i * w + 4}" y="${h - bh}" width="${w - 6}" height="${bh}" fill="#B8902F"><title>${esc(d.label)}: ${inr(d.value)}</title></rect>${data.length <= 16 ? `<text x="${i * w + w / 2}" y="${h + 14}" font-size="9" text-anchor="middle">${esc(d.label.slice(5))}</text>` : ''}`; }).join('') + '</svg>'; };
const invTable = rows => `<table><tr><th>Invoice</th><th>Date</th><th>Customer</th><th>Mobile</th><th>Mode</th><th>Total</th><th>Status</th><th></th></tr>` +
  rows.map(r => `<tr><td>${esc(r.invoice_no)}</td><td>${r.invoice_date}</td><td>${esc(r.customer)}</td><td>${esc(r.mobile)}</td><td>${esc(r.payment_mode)}</td><td>${inr(r.total_paise)}</td><td>${r.status}</td>
  <td><a href="/api/invoices/${encodeURIComponent(r.invoice_no)}/pdf" data-pdf="${esc(r.invoice_no)}">View PDF</a> · <a href="/api/invoices/${encodeURIComponent(r.invoice_no)}/pdf?download=1" data-dl="${esc(r.invoice_no)}">Download</a>${r.status === 'FINAL' ? ` · <a data-cancel="${esc(r.invoice_no)}">Cancel</a>` : ''}</td></tr>`).join('') + '</table>';
function bindCancel(reload) {
  document.querySelectorAll('[data-pdf]').forEach(a => a.onclick = e => { e.preventDefault(); openPdf(a.dataset.pdf, false); });
  document.querySelectorAll('[data-dl]').forEach(a => a.onclick = e => { e.preventDefault(); saveOrSharePdf(a.dataset.dl); });
  document.querySelectorAll('[data-cancel]').forEach(a => a.onclick = async () => { const reason = prompt('Reason for cancelling ' + a.dataset.cancel + '?'); if (!reason) return;
    try { await api(`/invoices/${encodeURIComponent(a.dataset.cancel)}/cancel`, 'POST', { reason }); reload(); } catch (e) { alert(e.message); } });
}

const views = {
  async dash() {
    const s = await api('/reports/summary'), to = new Date().toLocaleDateString('en-CA'), from = new Date(Date.now() - 29 * 864e5).toLocaleDateString('en-CA');
    const r = await api(`/reports/range?from=${from}&to=${to}`), diff = s.month.t - s.prevMonth.t;
    $('#main').innerHTML = `<h2>Dashboard</h2><div class="cards"><div class="card">Today's sales<b>${inr(s.today.t)}</b>${s.today.n} bills</div><div class="card">This month<b>${inr(s.month.t)}</b>${s.month.n} invoices · vs last month ${diff >= 0 ? '+' : '-'}${inr(Math.abs(diff))}</div>
    <div class="card">Total invoices<b>${s.all}</b></div></div><button class="p" id="dashNewBill">+ New Bill</button>
    <h3>Last 30 days</h3>${bars(r.days.map(d => ({ label: d.d, value: d.t })))}<h3>Recent invoices</h3>${invTable(s.recent)}`; $('#dashNewBill').onclick = () => go('bill'); bindCancel(() => go('dash'));
  },
  async bill() {
    const st = await api('/settings'); const cats = ['Gold bangles', 'Gold chain', 'Gold ring', 'Gold necklace', 'Gold earrings', 'Gold coin', 'Silver jewellery', 'Other jewellery'];
    const hasGst = !!String(st.default_gst_pct ?? '').trim();
    const defTax = hasGst ? String(st.default_gst_pct).trim() : '0';
    const itemHtml = () => `<div class="item"><div class="row">${inp('', 'Item name', 'text', 'data-k="name" placeholder="e.g. Gold Ring"')}<label>Category<select data-k="category">${cats.map(c => `<option>${c}</option>`).join('')}</select></label>
      ${inp('', 'Gross weight (g)', 'text', 'data-k="grossWeight" inputmode="decimal" placeholder="e.g. 10.5"')}${inp('', 'Stone weight (g)', 'text', 'data-k="stoneWeight" inputmode="decimal" value="0"')}${inp('', 'Gold rate / g (₹)', 'text', 'data-k="rate" inputmode="decimal" placeholder="e.g. 7500"')}
      <label>Making type<select data-k="makingType"><option value="FIXED">Fixed ₹</option><option value="PERCENT">% of gold value</option><option value="PER_GRAM">₹ per gram</option></select></label>
      ${inp('', 'Making value', 'text', 'data-k="making" inputmode="decimal" value="0"')}${inp('', 'Stone charge ₹', 'text', 'data-k="stoneCharge" inputmode="decimal" value="0"')}${inp('', 'Other charge ₹', 'text', 'data-k="otherCharge" inputmode="decimal" value="0"')}
      ${inp('', 'Discount ₹', 'text', 'data-k="discount" inputmode="decimal" value="0"')}${inp('', 'GST % (0 if no GST)', 'text', `data-k="taxPercent" inputmode="decimal" placeholder="0" value="${esc(defTax)}"`)}${inp('', 'Description (optional)', 'text', 'data-k="description"')}</div>
      <button class="s rm" type="button">Remove</button></div>`;
    $('#main').innerHTML = `<h2>New Bill</h2>${!hasGst ? '<p class="warn">GST % is currently set to 0% (no GST). To apply GST, pick a Tax type below and enter GST % (or save default GST % in Settings).</p>' : ''}
      <div class="row">${inp('cn', 'Customer name')}${inp('cm', 'Mobile (10 digits)', 'tel', 'inputmode="tel"')}${inp('ce', 'Email (optional)', 'email')}${inp('cg', 'Customer GSTIN (optional)')}</div>${inp('ca', 'Address')}
      <div id="sug"></div><h3>Items</h3><div id="items">${itemHtml()}</div><button class="s" id="add">+ Add item</button>
      <div class="row"><label>Payment mode<select id="pm"><option>Cash</option><option>UPI</option><option>Card</option><option>Bank Transfer</option><option>Cheque</option></select></label>
      <label>Tax type<select id="intra"><option value="1"${hasGst ? ' selected' : ''}>Same state (CGST+SGST)</option><option value="0">Other state (IGST)</option><option value="none"${!hasGst ? ' selected' : ''}>No GST (0%)</option></select></label></div>
      <button class="p" id="calc">Calculate preview</button> <button class="p" id="save">Save &amp; generate PDF</button><div id="msg"></div><div id="prev"></div>`;
    $('#add').onclick = () => $('#items').insertAdjacentHTML('beforeend', itemHtml());
    $('#items').onclick = e => { if (e.target.classList.contains('rm')) e.target.closest('.item').remove(); };
    $('#intra').onchange = () => { if (val('intra') === 'none') document.querySelectorAll('[data-k="taxPercent"]').forEach(e => { e.value = '0'; }); };
    $('#cn').oninput = async () => { const q = val('cn'); if (q.length < 2) return $('#sug').innerHTML = ''; const c = await api('/customers?q=' + encodeURIComponent(q));
      $('#sug').innerHTML = c.map((x, i) => `<a data-i="${i}">${esc(x.name)} (${esc(x.mobile)})</a>`).join(' | ');
      $('#sug').querySelectorAll('a').forEach(a => a.onclick = () => { const x = c[a.dataset.i]; $('#cn').value = x.name; $('#cm').value = x.mobile; $('#ca').value = x.address; $('#ce').value = x.email || ''; $('#cg').value = x.gstin || ''; $('#sug').innerHTML = ''; }); };
    const cleanNum = (v, fb = '') => {
      const s = String(v ?? '').trim().replace(/^(?:₹|rs\.?\s*)/i, '').replace(/\s*(?:grams?|gms?|g|%)$/i, '').replace(/[,\s]/g, '');
      return s === '' ? fb : s;
    };
    const optNum = new Set(['stoneWeight', 'making', 'stoneCharge', 'otherCharge', 'discount', 'taxPercent']);
    const items = () => [...document.querySelectorAll('#items .item')].map(d => {
      const o = Object.fromEntries([...d.querySelectorAll('[data-k]')].map(e => [e.dataset.k, (optNum.has(e.dataset.k) || e.dataset.k === 'grossWeight' || e.dataset.k === 'rate') ? cleanNum(e.value, optNum.has(e.dataset.k) ? '0' : '') : e.value]));
      if (val('intra') === 'none') o.taxPercent = '0';
      return o;
    });
    const payload = () => ({ customer: { name: val('cn'), mobile: val('cm'), email: val('ce'), gstin: val('cg'), address: val('ca') }, items: items(), paymentMode: val('pm'), intraState: val('intra') !== '0' });
    const renderBreakdown = b => `<h3>Breakdown</h3><table><tr><th>Item</th><th>Net wt</th><th>Gold value</th><th>Making</th><th>Taxable</th><th>Tax</th><th>Amount</th></tr>${b.items.map(i => `<tr><td>${esc(i.name || 'Item')}</td><td>${(i.netMg / 1000).toFixed(3)} g</td><td>${inr(i.goldValue)}</td><td>${inr(i.makingPaise)}</td><td>${inr(i.taxablePaise)}</td><td>${inr(i.taxPaise)}</td><td>${inr(i.finalPaise)}</td></tr>`).join('')}</table>
      <p>Subtotal ${inr(b.subtotal)} · Discount ${inr(b.discount)} · Taxable ${inr(b.taxable)} · CGST ${inr(b.cgst)} · SGST ${inr(b.sgst)} · IGST ${inr(b.igst)} · Rounding ${inr(b.rounding)}</p><h2>Payable ${inr(b.total)}</h2>`;
    $('#calc').onclick = async () => {
      const btn = $('#calc'); if (btn.disabled) return;
      btn.disabled = true; btn.textContent = 'Calculating...';
      try {
        const b = await api('/calc', 'POST', payload()); msg('', true);
        $('#prev').innerHTML = renderBreakdown(b);
        $('#prev').scrollIntoView({ block: 'center', behavior: 'smooth' });
      } catch (e) { $('#prev').innerHTML = ''; msg(e.message); }
      finally { btn.disabled = false; btn.textContent = 'Calculate preview'; }
    };
    const commitInvoice = async () => {
      const btn = $('#confirmSave') || $('#save');
      if (btn) { btn.disabled = true; btn.textContent = 'Saving...'; }
      try {
        const r = await api('/invoices', 'POST', payload());
        msg(`Saved ${r.invoiceNo} — ${inr(r.total)}.`, true);
        const pdfUrl = `/api/invoices/${encodeURIComponent(r.invoiceNo)}/pdf`;
        $('#prev').innerHTML = `<div class="item"><h3>Invoice ${esc(r.invoiceNo)} Saved (${inr(r.total)})</h3>
          <button class="p" id="openPdf">Print / View</button>
          <button class="s" id="sharePdf" style="display:none;margin-left:8px">Share PDF</button>
          <a class="s" id="openTabPdf" style="margin-left:8px" href="${pdfUrl}" target="_blank" rel="noopener">Open Full PDF</a>
          <a class="s" id="dlPdf" style="margin-left:8px" href="${pdfUrl}?download=1" download="${esc(r.invoiceNo)}.pdf">Download PDF</a>
          <button class="s" id="toggleReceipt" style="margin-left:8px">Receipt View</button>
          <div id="pdfPreviewWrap" style="margin-top:12px"></div></div>`;
        $('#openPdf').onclick = () => openPdf(r.invoiceNo, false);
        $('#openTabPdf').onclick = e => { e.preventDefault(); openPdfTab(r.invoiceNo); };
        $('#dlPdf').onclick = e => { e.preventDefault(); saveOrSharePdf(r.invoiceNo); };
        attachPreloadedPdf(r.invoiceNo, { dlEl: $('#dlPdf'), tabEl: $('#openTabPdf'), shareEl: $('#sharePdf') });
        let snapCache = null, showingReceipt = preferReceipt();
        const showWrap = async () => {
          try {
            if (showingReceipt) {
              if (!snapCache) snapCache = await api('/invoices/' + encodeURIComponent(r.invoiceNo));
              $('#pdfPreviewWrap').innerHTML = renderInvoiceHtml(snapCache);
              $('#toggleReceipt').textContent = 'PDF Frame';
            } else {
              $('#pdfPreviewWrap').innerHTML = `<iframe src="${pdfUrl}" title="Invoice ${esc(r.invoiceNo)}" style="width:100%;height:540px;border:1px solid var(--line);border-radius:6px;background:#fff"></iframe>`;
              $('#toggleReceipt').textContent = 'Receipt View';
            }
          } catch (pdfErr) {
            $('#pdfPreviewWrap').innerHTML = `<p class="err">Preview unavailable (${esc(pdfErr.message)}). Use Open Full PDF or Download PDF above.</p>`;
          }
        };
        $('#toggleReceipt').onclick = () => { showingReceipt = !showingReceipt; showWrap(); };
        await showWrap();
        $('#prev').scrollIntoView({ block: 'start', behavior: 'smooth' });
      } catch (e) { msg(e.message); if (btn) { btn.disabled = false; btn.textContent = 'Confirm & Generate PDF'; } }
    };
    $('#save').onclick = async () => {
      const btn = $('#save'); if (btn.disabled) return;
      btn.disabled = true; btn.textContent = 'Checking...';
      try {
        const p = payload();
        if (!p.customer.name.trim() || !p.customer.address.trim() || !p.customer.mobile.trim()) {
          return msg('Enter customer name, 10-digit mobile number, and address first.');
        }
        const b = await api('/calc', 'POST', p);
        msg('', true);
        $('#prev').innerHTML = `<div id="confirmBox" class="warn" style="margin-top:10px;border:2px solid var(--gold);padding:12px"><b>Finalise this invoice for ${inr(b.total)}?</b> It cannot be edited afterwards.<br>
          <button class="p" id="confirmSave">Confirm &amp; Generate PDF</button> <button class="s" id="cancelSave" style="margin-left:8px">Edit</button></div>${renderBreakdown(b)}`;
        $('#confirmSave').onclick = commitInvoice;
        $('#cancelSave').onclick = () => { $('#prev').innerHTML = renderBreakdown(b); };
        $('#confirmBox').scrollIntoView({ block: 'center', behavior: 'smooth' });
      } catch (e) { msg(e.message + ' (check Gross weight, Gold rate, and GST %)'); }
      finally { btn.disabled = false; btn.textContent = 'Save & generate PDF'; }
    };
  },
  async search() {
    $('#main').innerHTML = `<h2>Search Bill</h2>${inp('no', 'Invoice number (e.g. VJ-2026-000001)')}<button class="p" id="f">Find</button><div id="msg"></div><div id="res"></div>`;
    $('#no').onkeydown = e => { if (e.key === 'Enter') $('#f').click(); };
    $('#f').onclick = async () => { try { const s = await api('/invoices/' + encodeURIComponent(val('no').trim().toUpperCase())); msg('', true);
      $('#res').innerHTML = `<h3>${esc(s.invoiceNo)} ${s.status === 'CANCELLED' ? '(CANCELLED: ' + esc(s.cancelReason) + ')' : ''}</h3><p>${s.invoiceDate} · ${esc(s.paymentMode)}<br><b>${esc(s.customer.name)}</b>, ${esc(s.customer.address)}<br>${esc(s.customer.mobile)}</p>
      <table><tr><th>Item</th><th>Net wt</th><th>Rate/g</th><th>Making</th><th>Amount</th></tr>${s.bill.items.map(i => `<tr><td>${esc(i.name)}</td><td>${(i.netMg / 1000).toFixed(3)} g</td><td>${inr(i.ratePaise)}</td><td>${inr(i.makingPaise)}</td><td>${inr(i.finalPaise)}</td></tr>`).join('')}</table>
      <p>CGST ${inr(s.bill.cgst)} · SGST ${inr(s.bill.sgst)} · IGST ${inr(s.bill.igst)} · Rounding ${inr(s.bill.rounding)}</p><h3>Payable ${inr(s.bill.total)}</h3>
      <button class="p" id="sView">View / Print PDF</button> <button class="s" id="sShare" style="display:none">Share PDF</button> <a class="s" id="sTab" href="/api/invoices/${encodeURIComponent(s.invoiceNo)}/pdf" target="_blank" rel="noopener">Open Full PDF</a> <a class="s" id="sDl" href="/api/invoices/${encodeURIComponent(s.invoiceNo)}/pdf?download=1" download="${esc(s.invoiceNo)}.pdf">Download PDF</a>`;
      $('#sView').onclick = () => openPdf(s.invoiceNo, false);
      $('#sTab').onclick = e => { e.preventDefault(); openPdfTab(s.invoiceNo); };
      $('#sDl').onclick = e => { e.preventDefault(); saveOrSharePdf(s.invoiceNo); };
      attachPreloadedPdf(s.invoiceNo, { dlEl: $('#sDl'), tabEl: $('#sTab'), shareEl: $('#sShare') }); } catch (e) { $('#res').innerHTML = ''; msg(e.message); } };
  },
  async history() {
    $('#main').innerHTML = `<h2>Invoice History</h2><div class="row">${inp('q', 'Invoice / name / mobile')}${inp('from', 'From', 'date')}${inp('to', 'To', 'date')}<label>Mode<select id="mode"><option value="">All</option><option>Cash</option><option>UPI</option><option>Card</option><option>Bank Transfer</option><option>Cheque</option></select></label></div><button class="p" id="f">Filter</button><div id="list"></div>`;
    const load = async () => { const p = new URLSearchParams({ q: val('q'), from: val('from'), to: val('to'), mode: val('mode') }); $('#list').innerHTML = invTable(await api('/invoices?' + p)); bindCancel(load); };
    $('#f').onclick = load; load();
  },
  async reports() {
    const t = new Date().toLocaleDateString('en-CA');
    $('#main').innerHTML = `<h2>Sales Reports</h2><p class="warn">Totals count FINAL invoices only (amount payable, after discount, tax and rounding). Cancelled invoices are excluded.</p><div class="row">${inp('from', 'From', 'date', `value="${t.slice(0, 8)}01"`)}${inp('to', 'To', 'date', `value="${t}"`)}</div><button class="p" id="f">Show</button> <button class="s" id="csv">Export CSV</button><div id="msg"></div><div id="out"></div>`;
    let last; $('#f').onclick = async () => { try { last = await api(`/reports/range?from=${val('from')}&to=${val('to')}`); const tot = last.days.reduce((a, d) => a + d.t, 0), n = last.days.reduce((a, d) => a + d.n, 0); msg('', true);
      $('#out').innerHTML = `<div class="cards"><div class="card">Total<b>${inr(tot)}</b></div><div class="card">Invoices<b>${n}</b></div><div class="card">Average<b>${inr(n ? Math.round(tot / n) : 0)}</b></div></div>${bars(last.days.map(d => ({ label: d.d, value: d.t })))}
      <table><tr><th>Date</th><th>Invoices</th><th>Sales</th></tr>${last.days.map(d => `<tr><td>${d.d}</td><td>${d.n}</td><td>${inr(d.t)}</td></tr>`).join('')}</table><h3>By payment mode</h3>${bars(last.byMode.map(m => ({ label: '0000-' + m.mode, value: m.t })))}
      <table><tr><th>Mode</th><th>Invoices</th><th>Sales</th></tr>${last.byMode.map(m => `<tr><td>${esc(m.mode)}</td><td>${m.n}</td><td>${inr(m.t)}</td></tr>`).join('')}</table>`; } catch (e) { msg(e.message); } };
    $('#csv').onclick = () => { if (!last) return; const csv = 'date,invoices,sales_inr\n' + last.days.map(d => `${d.d},${d.n},${(d.t / 100).toFixed(2)}`).join('\n');
      const u = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
      const a = document.createElement('a'); a.href = u; a.download = 'sales.csv'; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(u), 5000); };
  },
  async settings() {
    const s = await api('/settings'), F = [['shop_name', 'Shop name'], ['address', 'Address'], ['phone', 'Phone'], ['email', 'Shop email'], ['gstin', 'GSTIN (if applicable)'], ['est_year', 'Establishment year'], ['footer', 'Invoice footer'],
      ['terms', 'Terms & conditions'], ['inv_prefix', 'Invoice prefix (e.g. VJ)'], ['default_gst_pct', 'Default GST % (confirm current rate with your CA)'], ['wm_text', 'Watermark text'], ['wm_opacity', 'Watermark opacity (0.03–0.3)'], ['wm_size', 'Watermark size (20–90)']];
    $('#main').innerHTML = `<h2>Settings</h2><p class="warn">Enter your real business details. Nothing is pre-filled with invented data.</p><div class="row">${F.map(([k, l]) => inp('s_' + k, l, 'text', `value="${esc(s[k] || '')}"`)).join('')}</div>
      <button class="p" id="sv">Save</button> <button class="s" id="bk">Create backup now</button><div id="msg"></div>`;
    $('#sv').onclick = async () => { try { await api('/settings', 'PUT', Object.fromEntries(F.map(([k]) => [k, val('s_' + k)]))); msg('Saved', true); } catch (e) { msg(e.message); } };
    $('#bk').onclick = async () => { try { const r = await api('/backup', 'POST'); msg('Backup created: ' + r.file, true); } catch (e) { msg(e.message); } };
  }
};
let deferredPrompt;
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault(); deferredPrompt = e; $('#installApp').style.display = 'block';
});
$('#installApp').onclick = async () => {
  if (!deferredPrompt) return;
  deferredPrompt.prompt(); await deferredPrompt.userChoice; deferredPrompt = null; $('#installApp').style.display = 'none';
};
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
(async () => { const s = await api('/state'); if (!s.setup) showAuth('setup'); else if (s.authed) enter(); else showAuth('login'); })();
