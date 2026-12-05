/* =====================================================================
   naaiprem.foto — ใบเสนอราคา / สรุปการจอง (quote.html)
   • โหมดแก้ไข: เปรมกรอกฟอร์ม → เอกสารด้านข้างอัปเดตทันที → คัดลอกลิงก์ / ข้อความ / บันทึก PDF
   • โหมดดู (quote.html#q=...): ลูกค้าเห็นเฉพาะเอกสาร + ปุ่มจองคิวและแนบสลิป / บันทึก PDF / ทักเพจ
   ราคาแพ็กเกจ ตัวเลือกเพิ่ม และบัญชีรับมัดจำ ดึงจาก BOOKING ใน data.js / ข้อความเริ่มต้นจาก QUOTE
   ===================================================================== */
(() => {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (v) => Math.max(0, Math.round(Number(v) || 0));
  const baht = (n) => Number(n || 0).toLocaleString('en-US');
  const SITE = 'https://wedside-naaipremfoto.vercel.app/';
  const TYPES = BOOKING.types;
  const DEP = BOOKING.deposit || {};
  const DRAFT_KEY = 'naaiprem-quote-draft';

  /* ---------- วันที่ / เวลา ---------- */
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseYmd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
  const thLong = (s) => parseYmd(s).toLocaleDateString('th-TH', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const thShort = (s) => parseYmd(s).toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric' });
  const toMin = (hm) => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
  const toHM = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
  const fmtRanges = (r) => r.map(([a, b]) => `${a}–${b} น.`).join(' และ ');

  /* ---------- ราคา (ตรงกับ estimate() ใน main.js) ---------- */
  const typeOf = (id) => TYPES.find((t) => t.id === id) || TYPES[0];
  const pkgOf = (t, id) => t.packages.find((p) => p.id === id) || t.packages[0];
  function pkgPrice(p, h) {
    if (p.pairRate) return Math.floor(h / 2) * p.pairRate + (h % 2) * p.hourlyRate;
    if (p.hourlyRate) return h * p.hourlyRate;
    return p.amount || 0;
  }
  const addonFits = (a, p) => !a.pkgs || a.pkgs.includes(p.id);
  const addonAmount = (a, p) => a.byPkg?.[p.id] ?? a.amount ?? (a.perDay || 0) * (p.days || 1);

  function compute(s) {
    const t = typeOf(s.type); const p = pkgOf(t, s.pkg);
    const lines = [];
    const detail = [p.hourly && s.hours ? `${s.hours} ชั่วโมง` : '', p.days > 1 ? `${p.days} วันติดกัน` : ''].filter(Boolean).join(' · ');
    lines.push({ label: `${t.label} — ${p.label}`, detail, amount: num(s.price) });
    (t.addons || []).filter((a) => s.addons.includes(a.id) && addonFits(a, p))
      .forEach((a) => lines.push({ label: a.label, detail: a.detail || '', amount: addonAmount(a, p) }));
    if (num(s.travel)) lines.push({ label: 'ค่าเดินทาง', detail: s.province ? `ไป ${s.province}` : '', amount: num(s.travel) });
    s.items.filter((it) => it[0] && num(it[1])).forEach(([label, amt]) => lines.push({ label, detail: '', amount: num(amt) }));
    const subtotal = lines.reduce((a, l) => a + l.amount, 0);
    const discount = Math.min(num(s.discount), subtotal);
    const total = subtotal - discount;
    const deposit = Math.min(num(s.deposit), total);
    return { t, p, lines, subtotal, discount, total, deposit, remaining: total - deposit };
  }

  function defaultPerks(s) {
    const t = typeOf(s.type); const p = pkgOf(t, s.pkg);
    const out = [...(QUOTE.perks[t.id] || QUOTE.perks.other || [])];
    const ex = QUOTE.extraPerks || {};
    out.unshift(...(ex[`${t.id}.${p.id}`] || []));
    s.addons.forEach((a) => (ex[`${t.id}.${p.id}+${a}`] || []).forEach((x) => out.push(x)));
    return [...new Set(out)].join('\n');
  }
  const defaultTerms = () => (QUOTE.terms || []).join('\n');

  function dateText(s, p) {
    if (!s.date) return 'รอยืนยันวัน';
    return p.days > 1 ? `${thLong(s.date)} – ${thLong(addDays(s.date, p.days - 1))}` : thLong(s.date);
  }

  /* ---------- ลิงก์: ข้อมูลอยู่หลัง # (บีบอัดถ้าเบราว์เซอร์รองรับ) ---------- */
  const b64url = (bytes) => {
    let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  const unb64url = (str) => Uint8Array.from(atob(str.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  async function pack(obj) {
    const bytes = new TextEncoder().encode(JSON.stringify(obj));
    if (window.CompressionStream) {
      try {
        const out = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
        return 'z' + b64url(out);
      } catch (e) { /* ใช้แบบไม่บีบอัด */ }
    }
    return 'j' + b64url(bytes);
  }
  async function unpack(str) {
    const bytes = unb64url(str.slice(1));
    if (str[0] === 'z') {
      const out = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
      return JSON.parse(new TextDecoder().decode(out));
    }
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  async function viewLink(s) { return `${SITE}quote.html#q=${await pack(s)}`; }
  function bookingLink(s) {
    const t = typeOf(s.type); const p = pkgOf(t, s.pkg);
    const pf = { type: t.id, pkg: p.id, addons: s.addons, date: s.date, hours: s.hours, start: s.start,
      name: s.name, phone: s.phone, contact: s.contact, place: s.place, province: s.province };
    return `${SITE}booking.html#pf=${b64url(new TextEncoder().encode(JSON.stringify(pf)))}`;
  }

  /* ---------- เอกสาร ---------- */
  const DOCS = {
    quote: ['ใบเสนอราคา', 'Quotation'],
    summary: ['สรุปการจอง', 'Booking Summary'],
    confirm: ['ใบยืนยันการจอง', 'Booking Confirmation'],
  };
  const MARK = '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="20"/><path d="M17.50 20.25L37.13 8.92M24.00 16.50L43.63 27.83M30.50 20.25L30.50 42.92M30.50 27.75L10.87 39.08M24.00 31.50L4.37 20.17M17.50 27.75L17.50 5.08"/></svg>';
  const lines = (text) => String(text || '').split('\n').map((x) => x.trim()).filter(Boolean);

  function renderDoc(s) {
    const c = compute(s);
    const [title, en] = DOCS[s.doc] || DOCS.quote;
    const paid = s.doc === 'confirm' || s.paid;
    const terms = lines(s.terms);
    terms.push(num(s.travel) ? 'ราคานี้รวมค่าเดินทางแล้ว' : 'ราคายังไม่รวมค่าเดินทาง (ถ้ามี จะแจ้งก่อนยืนยัน)');
    if (s.doc === 'quote' && s.issued) terms.unshift(`ใบเสนอราคานี้ยืนราคาถึง ${thShort(addDays(s.issued, num(s.valid) || QUOTE.validDays))}`);
    const meta = [['เลขที่', s.no], ['วันที่ออก', s.issued ? thShort(s.issued) : '']];
    if (s.doc === 'quote' && s.issued) meta.push(['ยืนราคาถึง', thShort(addDays(s.issued, num(s.valid) || QUOTE.validDays))]);
    const job = [
      ['ประเภทงาน', `${c.t.label} · ${c.p.label.split(' · ')[0]}`], // ชื่อแพ็กเกจย่อ (ตัดส่วนหลัง · ) รายละเอียดเต็มอยู่ในตาราง
      ['วันที่', dateText(s, c.p)],
      ['เวลา', s.time || 'รอยืนยันเวลา'],
      ['สถานที่', [s.place, s.province].filter(Boolean).join(', ') || 'รอยืนยันสถานที่'],
    ];
    const cust = [['ชื่อ', s.name || '—'], ['โทร', s.phone], ['Facebook / LINE', s.contact]].filter(([, v]) => v);
    const kv = (rows) => rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('');

    return `
      <header class="doc__head">
        <div class="doc__brand">${MARK}<div><p class="doc__logo">naaiprem<span>.foto</span></p><p class="doc__sub">Photography</p></div></div>
        <div class="doc__title"><h1>${esc(title)}</h1><p>${esc(en)}</p></div>
      </header>
      <dl class="doc__meta">${kv(meta.filter(([, v]) => v))}</dl>

      <div class="doc__cols">
        <section class="doc__box"><h2>ลูกค้า</h2><dl class="doc__kv">${kv(cust)}</dl></section>
        <section class="doc__box"><h2>รายละเอียดงาน</h2><dl class="doc__kv">${kv(job)}</dl></section>
      </div>

      <table class="doc__table">
        <thead><tr><th>รายการ</th><th>จำนวนเงิน (บาท)</th></tr></thead>
        <tbody>${c.lines.map((l) => `<tr><td><b>${esc(l.label)}</b>${l.detail ? `<small>${esc(l.detail)}</small>` : ''}</td><td>${l.amount ? baht(l.amount) : 'สอบถามราคา'}</td></tr>`).join('')}</tbody>
      </table>

      <div class="doc__bottom">
        <section class="doc__perks">
          ${lines(s.perks).length ? `<h2>สิ่งที่ได้รับ</h2><ul>${lines(s.perks).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
        </section>
        <section class="doc__sum">
          ${c.discount ? `<div><span>รวม</span><b>${baht(c.subtotal)}</b></div><div><span>ส่วนลด</span><b>−${baht(c.discount)}</b></div>` : ''}
          <div class="doc__total"><span>ยอดรวมทั้งสิ้น</span><b>${baht(c.total)} <small>บาท</small></b></div>
          ${c.deposit ? `<div class="doc__dep${paid ? ' is-paid' : ''}"><span>${paid ? 'ชำระมัดจำแล้ว' : 'มัดจำเพื่อล็อกคิว'}${paid && s.paidDate ? ` · ${esc(thShort(s.paidDate))}` : ''}</span><b>${baht(c.deposit)}</b></div>
          <div><span>คงเหลือชำระวันถ่าย</span><b>${baht(c.remaining)}</b></div>` : ''}
          ${paid && c.deposit ? `<p class="doc__stamp">ยืนยันคิวแล้ว<small>รับมัดจำ ${baht(c.deposit)} บาท</small></p>` : ''}
        </section>
      </div>

      ${s.pay && !paid && c.deposit ? `
      <section class="doc__pay">
        ${DEP.qr ? `<img src="${esc(DEP.qr)}" alt="QR พร้อมเพย์สำหรับโอนมัดจำ" width="120" height="120">` : ''}
        <div>
          <h2>ช่องทางโอนมัดจำ</h2>
          <p>สแกน QR พร้อมเพย์ หรือโอนเข้าบัญชี</p>
          <p class="doc__acc"><b>${esc(DEP.bank || '')}</b><br>เลขที่บัญชี <b>${esc(DEP.accountNo || '')}</b><br>ชื่อบัญชี ${esc(DEP.accountName || '')}</p>
          <p class="doc__note">โอนแล้วแนบสลิปที่ลิงก์จองคิว หรือส่งสลิปทางแชทเพจ NAAI PREM</p>
        </div>
      </section>` : ''}

      ${terms.length ? `<section class="doc__terms"><h2>เงื่อนไข</h2><ol>${terms.map((x) => `<li>${esc(x)}</li>`).join('')}</ol></section>` : ''}

      <footer class="doc__foot">
        <p class="doc__thanks">ขอบคุณที่ไว้วางใจให้ naaiprem.foto เก็บวันสำคัญของคุณ</p>
        <p>โทร ${esc(CONTACT.phoneLabel)} · Facebook เพจ NAAI PREM · IG naaiprem_photo · ${esc(SITE.replace(/^https:\/\//, '').replace(/\/$/, ''))}</p>
        <div class="doc__sign"><span></span><p>ผู้เสนอราคา · เปรม (naaiprem.foto)</p></div>
      </footer>`;
  }

  function plainText(s, link) {
    const c = compute(s);
    const [title] = DOCS[s.doc] || DOCS.quote;
    const paid = s.doc === 'confirm' || s.paid;
    const L = [
      `📷 naaiprem.foto | ${title}${s.no ? ` ${s.no}` : ''}`,
      s.name ? `คุณ${s.name.replace(/^คุณ\s*/, '')}` : '',
      '━━━━━━━━━━━━',
      `งาน: ${c.t.label} · ${c.p.label}`,
      `วันที่: ${dateText(s, c.p)}`,
      `เวลา: ${s.time || 'รอยืนยัน'}`,
      [s.place, s.province].filter(Boolean).length ? `สถานที่: ${[s.place, s.province].filter(Boolean).join(', ')}` : '',
      '━━━━━━━━━━━━',
      ...c.lines.map((l) => `• ${l.label}  ${l.amount ? `${baht(l.amount)} บาท` : 'สอบถามราคา'}`),
      c.discount ? `• ส่วนลด  −${baht(c.discount)} บาท` : '',
      `รวมทั้งสิ้น ${baht(c.total)} บาท`,
      c.deposit ? `${paid ? '✅ ชำระมัดจำแล้ว' : 'มัดจำล็อกคิว'} ${baht(c.deposit)} บาท · คงเหลือชำระวันถ่าย ${baht(c.remaining)} บาท` : '',
      num(s.travel) ? '' : '(ยังไม่รวมค่าเดินทาง)',
    ];
    if (!paid && c.deposit && s.pay) L.push('━━━━━━━━━━━━', `โอนมัดจำ: ${DEP.bank || ''} ${DEP.accountNo || ''}`, `ชื่อบัญชี ${DEP.accountName || ''} (หรือสแกน QR พร้อมเพย์ในลิงก์)`);
    if (link) L.push('━━━━━━━━━━━━', `ดูรายละเอียดทั้งหมด${paid ? '' : ' และจองคิว/แนบสลิป'}:`, link);
    L.push('', 'ขอบคุณที่ไว้วางใจ naaiprem.foto ครับ 🙏');
    return L.filter((x) => x !== '').join('\n').replace(/\n━━━━━━━━━━━━\n━━━━━━━━━━━━/g, '\n━━━━━━━━━━━━');
  }

  /* ---------- แจ้งเตือนสั้นๆ / คัดลอก ---------- */
  const toast = (msg) => { const t = $('#toast'); t.textContent = msg; t.classList.add('is-on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('is-on'), 2600); };
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (e) {
      const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove(); return ok;
    }
  }
  function printDoc(s) {
    const old = document.title;
    document.title = [(DOCS[s.doc] || DOCS.quote)[0], s.no, s.name].filter(Boolean).join(' ');
    window.print();
    setTimeout(() => { document.title = old; }, 500);
  }

  /* =====================================================================
     โหมดดู (ลูกค้า)
     ===================================================================== */
  async function initView(code) {
    document.body.classList.add('is-view');
    let s;
    try { s = await unpack(code); } catch (e) { s = null; }
    if (!s || !s.type) {
      $('#doc').innerHTML = '<p class="doc__error">ลิงก์นี้ไม่สมบูรณ์ ลองคัดลอกลิงก์จากแชทใหม่อีกครั้ง หรือทักเพจ NAAI PREM</p>';
      return;
    }
    s = normalize(s);
    $('#doc').innerHTML = renderDoc(s);
    document.title = `${(DOCS[s.doc] || DOCS.quote)[0]}${s.no ? ` ${s.no}` : ''} — naaiprem.foto`;
    const paid = s.doc === 'confirm' || s.paid;
    $('#viewActions').innerHTML = `
      ${paid ? '' : `<a class="qb qb--primary qb--lg" href="${esc(bookingLink(s))}">ยืนยันจองคิว และแนบสลิปมัดจำ</a>`}
      <button type="button" class="qb qb--lg" data-act="print">บันทึกเป็น PDF</button>
      <a class="qb qb--lg" href="${esc(CONTACT.facebookPage)}" target="_blank" rel="noopener">สอบถามทางเพจ NAAI PREM</a>
      ${paid ? '' : '<p>กดยืนยันจองคิวแล้ว ระบบจะกรอกรายละเอียดให้ เลือกวันเวลาแล้วแนบสลิปมัดจำได้เลย</p>'}`;
    $('#viewActions').addEventListener('click', (e) => { if (e.target.closest('[data-act="print"]')) printDoc(s); });
  }

  /* =====================================================================
     โหมดแก้ไข (เปรม)
     ===================================================================== */
  const form = $('#qForm');
  const F = (n) => form.elements[n];

  function blank() {
    const today = ymd(new Date());
    const t = TYPES[0]; const p = t.packages[0];
    return {
      v: 1, doc: 'quote', no: nextNo(), issued: today, valid: QUOTE.validDays,
      name: '', phone: '', contact: '',
      type: t.id, pkg: p.id, hours: p.minHours || 1, start: '09:00', addons: [], date: '', time: p.ranges ? fmtRanges(p.ranges) : '',
      place: '', province: '', price: pkgPrice(p, p.minHours || 1), travel: 0, items: [], discount: 0,
      depPct: QUOTE.depositPercent, deposit: 0, paid: false, paidDate: '', pay: true,
      perks: '', terms: defaultTerms(),
    };
  }
  function normalize(s) {
    const b = blank();
    const o = { ...b, ...s };
    o.addons = Array.isArray(o.addons) ? o.addons : [];
    o.items = Array.isArray(o.items) ? o.items.filter(Array.isArray) : [];
    return o;
  }
  function nextNo() {
    const d = new Date();
    const key = `${String(d.getFullYear()).slice(2)}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
    let n = 1;
    try { n = Number(localStorage.getItem(`naaiprem-quote-seq-${key}`) || 0) + 1; localStorage.setItem(`naaiprem-quote-seq-${key}`, String(n)); } catch (e) { /* ไม่มี storage */ }
    return `NP-${key}-${pad(n)}`;
  }

  let state;
  let perksTouched = false;

  function fillTypes() {
    F('type').innerHTML = TYPES.map((t) => `<option value="${esc(t.id)}">${esc(t.label)}</option>`).join('');
  }
  function fillPkgs() {
    const t = typeOf(state.type);
    F('pkg').innerHTML = t.packages.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}${p.price ? ` · ${esc(p.price)}` : ''}</option>`).join('');
    F('pkg').value = pkgOf(t, state.pkg).id;
  }
  function fillHourly() {
    const p = pkgOf(typeOf(state.type), state.pkg);
    $('#qHourly').hidden = !p.hourly;
    if (!p.hourly) return;
    const min = p.minHours || 1; const max = p.maxHours || 8;
    state.hours = Math.min(Math.max(num(state.hours) || min, min), max);
    F('hours').innerHTML = Array.from({ length: max - min + 1 }, (_, i) => `<option value="${min + i}">${min + i} ชั่วโมง</option>`).join('');
    F('hours').value = String(state.hours);
    F('hours').disabled = min === max;
    const from = toMin(BOOKING.hourlyFrom || '06:00'); const until = toMin(BOOKING.hourlyUntil || '22:00');
    const opts = []; for (let m = from; m + state.hours * 60 <= until; m += 30) opts.push(toHM(m));
    if (!opts.includes(state.start)) state.start = opts[Math.min(6, opts.length - 1)] || '09:00';
    F('start').innerHTML = opts.map((x) => `<option value="${x}">${x} น.</option>`).join('');
    F('start').value = state.start;
  }
  function fillAddons() {
    const t = typeOf(state.type); const p = pkgOf(t, state.pkg);
    const list = (t.addons || []).filter((a) => addonFits(a, p));
    state.addons = state.addons.filter((id) => list.some((a) => a.id === id));
    $('#qAddons').innerHTML = list.map((a) => `<label class="f-check"><input type="checkbox" name="addon" value="${esc(a.id)}"${state.addons.includes(a.id) ? ' checked' : ''}>
      <span>${esc(a.label)} <em>+${baht(addonAmount(a, p))} บาท</em></span></label>`).join('');
  }
  function fillItems() {
    $('#qItems').innerHTML = state.items.map((it, i) => `<div class="f-item" data-i="${i}">
      <input aria-label="ชื่อรายการ" placeholder="ชื่อรายการ เช่น อัดรูป 4R 20 ใบ" value="${esc(it[0])}" data-k="0" maxlength="80">
      <input aria-label="จำนวนเงิน" type="number" min="0" inputmode="numeric" placeholder="บาท" value="${esc(it[1] || '')}" data-k="1">
      <button type="button" class="f-del" aria-label="ลบรายการ" data-act="del-item">×</button></div>`).join('');
  }
  // ราคาแพ็กเกจ + เวลา ตั้งใหม่เมื่อเปลี่ยนงาน/แพ็กเกจ/ชั่วโมง (แก้เองต่อได้)
  function autoFill() {
    const p = pkgOf(typeOf(state.type), state.pkg);
    state.price = pkgPrice(p, num(state.hours) || p.minHours || 1);
    state.time = p.hourly ? `${state.start}–${toHM(toMin(state.start) + num(state.hours) * 60)} น.` : (p.ranges ? fmtRanges(p.ranges) : '');
    if (!perksTouched) state.perks = defaultPerks(state);
  }
  function autoDeposit() {
    if (state.depPct == null) return;
    const total = compute(state).total;
    state.deposit = state.depPct >= 100 ? total : Math.round((total * state.depPct) / 100 / 100) * 100; // ปัดเป็นหลักร้อย
  }

  function writeForm() {
    ['doc', 'no', 'issued', 'valid', 'name', 'phone', 'contact', 'date', 'time', 'place', 'province', 'price', 'travel', 'discount', 'deposit', 'paidDate', 'perks', 'terms']
      .forEach((k) => { if (F(k) && document.activeElement !== F(k)) F(k).value = state[k] ?? ''; });
    F('type').value = state.type;
    F('paid').checked = Boolean(state.paid);
    F('pay').checked = state.pay !== false;
    $$('[data-show="quote"]', form).forEach((el) => { el.hidden = state.doc !== 'quote'; });
    $$('[data-show-paid]', form).forEach((el) => { el.hidden = !(state.paid || state.doc === 'confirm'); });
    $$('[data-dep]', form).forEach((b) => b.classList.toggle('is-on', state.depPct != null && Number(b.dataset.dep) === state.depPct));
  }
  function render() {
    $('#doc').innerHTML = renderDoc(state);
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ state, perksTouched })); } catch (e) { /* ไม่มี storage */ }
  }
  function refresh(full) {
    if (full) { fillPkgs(); fillHourly(); fillAddons(); }
    autoDeposit();
    writeForm();
    render();
  }

  function initEdit() {
    fillTypes();
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); } catch (e) { saved = null; }
    state = saved?.state ? normalize(saved.state) : blank();
    perksTouched = Boolean(saved?.perksTouched);
    if (!saved) autoFill();
    fillPkgs(); fillHourly(); fillAddons(); fillItems();
    refresh(false);

    form.addEventListener('input', (e) => {
      const el = e.target; const n = el.name;
      if (el.closest('.f-item')) {
        const i = Number(el.closest('.f-item').dataset.i);
        state.items[i][Number(el.dataset.k)] = el.dataset.k === '1' ? num(el.value) : el.value;
        return refresh(false);
      }
      if (!n || ['type', 'pkg', 'hours', 'start', 'addon', 'paid', 'pay'].includes(n)) return; // จัดการใน change
      state[n] = ['valid', 'price', 'travel', 'discount', 'deposit'].includes(n) ? num(el.value) : el.value;
      if (n === 'deposit') state.depPct = null; // พิมพ์ยอดเอง → ไม่คำนวณ % ให้อีก
      if (n === 'perks') perksTouched = true;
      if (n === 'doc') { // ใบยืนยัน = รับมัดจำแล้ว / ใบเสนอราคา = ยังไม่จ่าย
        if (el.value === 'confirm') { state.paid = true; if (!state.paidDate) state.paidDate = ymd(new Date()); } else if (el.value === 'quote') state.paid = false;
      }
      refresh(false);
    });
    form.addEventListener('change', (e) => {
      const el = e.target; const n = el.name;
      if (n === 'type') { state.type = el.value; state.pkg = typeOf(el.value).packages[0].id; state.addons = []; fillPkgs(); fillHourly(); fillAddons(); autoFill(); }
      else if (n === 'pkg') { state.pkg = el.value; fillHourly(); fillAddons(); autoFill(); }
      else if (n === 'hours') { state.hours = num(el.value); fillHourly(); autoFill(); }
      else if (n === 'start') { state.start = el.value; autoFill(); }
      else if (n === 'addon') { state.addons = $$('input[name="addon"]:checked', form).map((x) => x.value); if (!perksTouched) state.perks = defaultPerks(state); }
      else if (n === 'paid') { state.paid = el.checked; if (el.checked && !state.paidDate) state.paidDate = ymd(new Date()); if (el.checked && state.doc === 'quote') state.doc = 'confirm'; }
      else if (n === 'pay') state.pay = el.checked;
      else return;
      refresh(false);
    });
    form.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.dep != null) { state.depPct = Number(b.dataset.dep); return refresh(false); }
      const act = b.dataset.act;
      if (act === 'add-item') { state.items.push(['', 0]); fillItems(); $('#qItems .f-item:last-child input').focus(); refresh(false); }
      if (act === 'del-item') { state.items.splice(Number(b.closest('.f-item').dataset.i), 1); fillItems(); refresh(false); }
      if (act === 'reset-perks') { perksTouched = false; state.perks = defaultPerks(state); refresh(false); }
      if (act === 'reset-terms') { state.terms = defaultTerms(); refresh(false); }
    });

    $('.q-bar__actions').addEventListener('click', async (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (!act) return;
      if (act === 'print') printDoc(state);
      if (act === 'copy-link') { toast((await copy(await viewLink(state))) ? 'คัดลอกลิงก์แล้ว วางในแชทลูกค้าได้เลย' : 'คัดลอกไม่สำเร็จ'); }
      if (act === 'copy-text') { toast((await copy(plainText(state, await viewLink(state)))) ? 'คัดลอกข้อความแล้ว วางในแชทลูกค้าได้เลย' : 'คัดลอกไม่สำเร็จ'); }
      if (act === 'open-view') window.open(await viewLink(state), '_blank', 'noopener');
      if (act === 'new') {
        if (!confirm('เริ่มใบใหม่? ข้อมูลใบนี้ในฟอร์มจะถูกล้าง (ลิงก์ที่ส่งลูกค้าไปแล้วยังเปิดได้ตามเดิม)')) return;
        state = blank(); perksTouched = false; autoFill(); fillPkgs(); fillHourly(); fillAddons(); fillItems(); refresh(false);
        window.scrollTo({ top: 0 });
      }
    });
  }

  const code = location.hash.match(/^#q=([\w-]+)/)?.[1];
  if (code) initView(code); else initEdit();
})();
