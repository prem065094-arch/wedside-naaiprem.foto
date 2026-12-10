/* =====================================================================
   naaiprem.foto — ใบเสนอราคา / สรุปการจอง (quote.html)
   • โหมดแก้ไข: เปรมกรอกฟอร์ม → เอกสารด้านข้างอัปเดตทันที → คัดลอกลิงก์ / ข้อความ / บันทึก PDF
   • โหมดดู (quote.html#q=...): ลูกค้าเห็นเฉพาะเอกสาร + ปุ่มจองคิวและแนบสลิป / บันทึก PDF / ทักเพจ
   • สรุปการจองอัตโนมัติ (quote.html#b=...): Apps Script สร้างลิงก์จากแถวในชีตการจอง → ลูกค้าตรวจรายละเอียด
     #e=... = ข้อมูลการจองเดียวกัน แต่เปิดในฟอร์มให้เปรมแก้ก่อนส่ง (เพิ่มค่าเดินทาง ส่วนลด ฯลฯ)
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
  if (typeof applyAdminPrices === 'function') applyAdminPrices(); // ราคาที่แก้ในแดชบอร์ด (js/admin-data.js)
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
    lines.push({ label: `${t.label} — ${s.pkgFree || p.label}`, detail, amount: num(s.price) });
    if (!s.pkgFree) (t.addons || []).filter((a) => s.addons.includes(a.id) && addonFits(a, p))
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

  /* ---------- การจองจากชีต (Apps Script) → ข้อมูลเอกสาร ----------
     ช่อง "แพ็กเกจ" ในชีต = "<แพ็กเกจ>[ (3 ชม.)][ + <ตัวเลือกเพิ่ม>] · <ยอดรวม>" (ดู pkgLabel/totalText ใน main.js) */
  const STATUS_TEXT = {
    'รอคุย': 'รอยืนยันรายละเอียด', 'รอตรวจสลิป': 'ได้รับสลิปแล้ว · รอตรวจยอด', 'มัดจำแล้ว': 'ยืนยันคิวแล้ว',
    'ถ่ายแล้ว': 'ถ่ายเสร็จแล้ว', 'ส่งงานแล้ว': 'ส่งงานแล้ว', 'ยกเลิก': 'ยกเลิกแล้ว',
  };
  const PAID_STATUSES = ['มัดจำแล้ว', 'ถ่ายแล้ว', 'ส่งงานแล้ว'];
  function fromBooking(b) {
    const t = TYPES.find((x) => x.label === b.type) || TYPES.find((x) => x.id === 'other') || TYPES[0];
    const raw = String(b.pkg || '');
    const cut = raw.lastIndexOf(' · ');
    const left = cut === -1 ? raw : raw.slice(0, cut);
    const totalTxt = cut === -1 ? '' : raw.slice(cut + 3);
    const p = t.packages.filter((x) => left.startsWith(x.label)).sort((a, z) => z.label.length - a.label.length)[0];
    const rest = p ? left.slice(p.label.length) : '';
    const hours = num((rest.match(/\((\d+) ชม\.\)/) || [])[1]);
    const addonLabels = rest.split(' + ').slice(1).map((x) => x.trim());
    const addons = p ? (t.addons || []).filter((a) => addonLabels.includes(a.label) && addonFits(a, p)).map((a) => a.id) : [];
    const paid = PAID_STATUSES.includes(b.status);
    const s = normalize({
      src: 'b', doc: paid ? 'confirm' : 'summary', no: String(b.code || ''), issued: String(b.created || '').slice(0, 10),
      status: String(b.status || ''), name: b.name, phone: b.phone, contact: b.contact,
      type: t.id, pkg: p ? p.id : t.packages[0].id, hours: hours || (p && p.minHours) || 1, addons,
      date: /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') ? b.date : '',
      time: String(b.time || '').split(',').map((x) => x.trim().replace('-', '–')).filter(Boolean).map((x) => `${x} น.`).join(' และ '),
      place: b.place, province: b.province, people: b.people, note: String(b.note || '').slice(0, 600),
      paid, paidDate: '', pay: true, perks: '', travel: 0, items: [], discount: 0,
      depPct: paid ? 0 : QUOTE.depositPercent,
    });
    const pk = pkgOf(t, s.pkg);
    if (p) s.price = pkgPrice(pk, s.hours);
    else { s.pkgFree = left || t.label; s.price = num(totalTxt.replace(/[^\d]/g, '')); } // จับคู่ไม่ได้ → ใช้ข้อความ/ยอดจากชีต
    if (p && p.hourly) s.start = (s.time.match(/^(\d{2}:\d{2})/) || [])[1] || s.start;
    s.perks = defaultPerks(s);
    // ล็อกราคาตามที่ลูกค้าจอง: ถ้าเปลี่ยนราคาในแดชบอร์ดทีหลัง ยอดในชีตยังเป็นยอดเดิม
    // → ไม่แยกรายการตามราคาใหม่ แต่รวมแพ็กเกจ + ตัวเลือกเพิ่มเป็นบรรทัดเดียวในยอดที่จองไว้
    const booked = num(totalTxt.replace(/[^\d]/g, ''));
    if (p && booked && booked !== compute(s).total) {
      const names = (t.addons || []).filter((a) => s.addons.includes(a.id)).map((a) => a.label);
      if (names.length) s.pkgFree = [p.label, ...names].join(' + ');
      s.price = booked;
    }
    const total = compute(s).total;
    s.deposit = s.depPct ? Math.round((total * s.depPct) / 100 / 100) * 100 : 0;
    return s;
  }
  async function readHash(prefix) {
    const m = location.hash.match(new RegExp(`^#${prefix}=([\\w-]+)`));
    if (!m) return null;
    try {
      return JSON.parse(new TextDecoder().decode(unb64url(m[1])));
    } catch (e) { return null; }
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

  const slipLink = (s) => `${SITE}booking.html#pf=${b64url(new TextEncoder().encode(JSON.stringify({ slipCode: s.no, phone: s.phone })))}`;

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
    const fromSheet = s.src === 'b';
    const meta = fromSheet
      ? [['รหัสจอง', s.no], ['วันที่จอง', s.issued ? thShort(s.issued) : ''], ['สถานะ', STATUS_TEXT[s.status] || s.status]]
      : [['เลขที่', s.no], ['วันที่ออก', s.issued ? thShort(s.issued) : '']];
    if (s.doc === 'quote' && s.issued) meta.push(['ยืนราคาถึง', thShort(addDays(s.issued, num(s.valid) || QUOTE.validDays))]);
    const job = [
      ['ประเภทงาน', `${c.t.label} · ${c.p.label.split(' · ')[0]}`], // ชื่อแพ็กเกจย่อ (ตัดส่วนหลัง · ) รายละเอียดเต็มอยู่ในตาราง
      ['วันที่', dateText(s, c.p)],
      ['เวลา', s.time || 'รอยืนยันเวลา'],
      ['สถานที่', [s.place, s.province].filter(Boolean).join(', ') || 'รอยืนยันสถานที่'],
    ];
    if (s.people) job.push(['จำนวนคน', s.people]);
    const cust = [['ชื่อ', s.name || '—'], ['โทร', s.phone], ['Facebook / LINE', s.contact]].filter(([, v]) => v);
    const kv = (rows) => rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('');

    return `
      <header class="doc__head">
        <div class="doc__brand">${MARK}<div><p class="doc__logo">naaiprem<span>.foto</span></p><p class="doc__sub">Photography</p></div></div>
        <div class="doc__title"><h1>${esc(title)}</h1><p>${esc(en)}</p></div>
      </header>
      <dl class="doc__meta">${kv(meta.filter(([, v]) => v))}</dl>
      ${fromSheet && s.status === 'ยกเลิก' ? '<p class="doc__check is-cancel">การจองนี้ถูกยกเลิกแล้ว หากมีข้อสงสัย ทักเพจ NAAI PREM ได้เลย</p>'
        : fromSheet && !paid ? '<p class="doc__check"><b>กรุณาตรวจสอบรายละเอียดการจอง</b> วันที่ เวลา และสถานที่ หากมีส่วนไหนไม่ถูกต้อง แจ้งเราทางเพจ NAAI PREM ได้เลย</p>' : ''}

      <div class="doc__cols">
        <section class="doc__box"><h2>ลูกค้า</h2><dl class="doc__kv">${kv(cust)}</dl></section>
        <section class="doc__box"><h2>รายละเอียดงาน</h2><dl class="doc__kv">${kv(job)}</dl></section>
      </div>

      ${s.note ? `<section class="doc__msg"><h2>รายละเอียดเพิ่มเติมจากลูกค้า</h2><p>${esc(s.note)}</p></section>` : ''}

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
          ${paid ? `<p class="doc__stamp">ยืนยันคิวแล้ว${c.deposit ? `<small>รับมัดจำ ${baht(c.deposit)} บาท</small>` : ''}</p>` : ''}
        </section>
      </div>

      ${s.pay && !paid && c.deposit ? `
      <section class="doc__pay">
        ${DEP.qr ? `<img src="${esc(DEP.qr)}" alt="QR พร้อมเพย์สำหรับโอนมัดจำ" width="120" height="120">` : ''}
        <div>
          <h2>ช่องทางโอนมัดจำ</h2>
          <p>สแกน QR พร้อมเพย์ หรือโอนเข้าบัญชี</p>
          <p class="doc__acc"><b>${esc(DEP.bank || '')}</b><br>เลขที่บัญชี <b>${esc(DEP.accountNo || '')}</b><br>ชื่อบัญชี ${esc(DEP.accountName || '')}</p>
          <p class="doc__note">โอนแล้วแนบสลิป${fromSheet ? 'ด้วยรหัสจอง ' + esc(s.no) : 'ที่ลิงก์จองคิว'} หรือส่งสลิปทางแชทเพจ NAAI PREM</p>
        </div>
      </section>` : ''}

      ${terms.length ? `<section class="doc__terms"><h2>เงื่อนไข</h2><ol>${terms.map((x) => `<li>${esc(x)}</li>`).join('')}</ol></section>` : ''}

      <footer class="doc__foot">
        <p class="doc__thanks">ขอบคุณที่ไว้วางใจให้ naaiprem.foto เก็บวันสำคัญของคุณ</p>
        <p>โทร ${esc(CONTACT.phoneLabel)} · Facebook เพจ NAAI PREM · IG naaiprem_photo · ${esc(SITE.replace(/^https:\/\//, '').replace(/\/$/, ''))}</p>
        <div class="doc__sign"><span></span><p>${s.doc === 'quote' ? 'ผู้เสนอราคา' : 'ผู้รับจอง'} · เปรม (naaiprem.foto)</p></div>
      </footer>`;
  }

  function plainText(s, link) {
    const c = compute(s);
    const [title] = DOCS[s.doc] || DOCS.quote;
    const paid = s.doc === 'confirm' || s.paid;
    const L = [
      `📷 naaiprem.foto | ${title}${s.no ? ` ${s.no}` : ''}`,
      s.name ? `คุณ${s.name.replace(/^คุณ\s*/, '')}` : '',
      s.src === 'b' && !paid ? 'รบกวนตรวจสอบรายละเอียดด้านล่าง ถ้าถูกต้องตอบกลับว่า "ถูกต้อง" ได้เลย มีส่วนไหนต้องแก้แจ้งได้เลยครับ' : '',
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
    if (link) L.push('━━━━━━━━━━━━', `ดูรายละเอียดทั้งหมด${paid ? '' : s.src === 'b' ? ' และแนบสลิปมัดจำ' : ' และจองคิว/แนบสลิป'}:`, link);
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
  async function initView(code, booking) {
    document.body.classList.add('is-view');
    let s;
    if (booking) s = fromBooking(booking);
    else { try { s = await unpack(code); } catch (e) { s = null; } }
    if (!s || !s.type) {
      $('#doc').innerHTML = '<p class="doc__error">ลิงก์นี้ไม่สมบูรณ์ ลองคัดลอกลิงก์จากแชทใหม่อีกครั้ง หรือทักเพจ NAAI PREM</p>';
      return;
    }
    s = normalize(s);
    $('#doc').innerHTML = renderDoc(s);
    document.title = `${(DOCS[s.doc] || DOCS.quote)[0]}${s.no ? ` ${s.no}` : ''} — naaiprem.foto`;
    const paid = s.doc === 'confirm' || s.paid;
    const page = `<a class="qb qb--lg" href="${esc(CONTACT.facebookPage)}" target="_blank" rel="noopener">${s.src === 'b' && !paid ? 'ยืนยัน / แจ้งแก้ไขทางเพจ' : 'สอบถามทางเพจ NAAI PREM'}</a>`;
    const pdf = '<button type="button" class="qb qb--lg" data-act="print">บันทึกเป็น PDF</button>';
    if (s.src === 'b') { // การจองที่มีอยู่แล้ว: แนบสลิปด้วยรหัสจอง (ไม่สร้างการจองซ้ำ)
      const needSlip = s.status === 'รอคุย';
      $('#viewActions').innerHTML = `
        ${needSlip ? `<a class="qb qb--primary qb--lg" href="${esc(slipLink(s))}">แนบสลิปมัดจำ</a>` : ''}
        ${page}${pdf}
        <p>${needSlip ? 'ข้อมูลถูกต้องแล้ว โอนมัดจำแล้วกดแนบสลิปได้เลย (กรอกรหัสจองและเบอร์ให้แล้ว)'
          : s.status === 'รอตรวจสลิป' ? 'ได้รับสลิปของคุณแล้ว เรากำลังตรวจยอดและจะยืนยันคิวให้เร็วที่สุด' : ''}</p>`;
    } else {
      $('#viewActions').innerHTML = `
        ${paid ? '' : `<a class="qb qb--primary qb--lg" href="${esc(bookingLink(s))}">ยืนยันจองคิว และแนบสลิปมัดจำ</a>`}
        ${pdf}${page}
        ${paid ? '' : '<p>กดยืนยันจองคิวแล้ว ระบบจะกรอกรายละเอียดให้ เลือกวันเวลาแล้วแนบสลิปมัดจำได้เลย</p>'}`;
    }
    $('#viewActions').addEventListener('click', (e) => { if (e.target.closest('[data-act="print"]')) printDoc(s); });
  }

  /* =====================================================================
     โหมดแก้ไข (เปรม)
     ===================================================================== */
  const form = $('#qForm');
  const F = (n) => form.elements[n];

  function blank(keepNo) { // keepNo = ไม่ต้องออกเลขใบใหม่ (ใช้เติมค่าที่ขาด)
    const today = ymd(new Date());
    const t = TYPES[0]; const p = t.packages[0];
    return {
      v: 1, doc: 'quote', no: keepNo ? '' : nextNo(), issued: today, valid: QUOTE.validDays,
      name: '', phone: '', contact: '',
      type: t.id, pkg: p.id, hours: p.minHours || 1, start: '09:00', addons: [], date: '', time: p.ranges ? fmtRanges(p.ranges) : '',
      place: '', province: '', price: pkgPrice(p, p.minHours || 1), travel: 0, items: [], discount: 0,
      depPct: QUOTE.depositPercent, deposit: 0, paid: false, paidDate: '', pay: true,
      perks: '', terms: defaultTerms(),
    };
  }
  function normalize(s) {
    const b = blank(true);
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

  function initEdit(booking) {
    fillTypes();
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); } catch (e) { saved = null; }
    if (booking) { // เปิดจากอีเมล/ชีต: ใช้ข้อมูลการจอง แล้วลบ # ออก (รีเฟรชจะไม่ทับสิ่งที่แก้ไว้)
      state = fromBooking(booking); perksTouched = false; saved = { state };
      history.replaceState(null, '', location.pathname);
    } else {
      state = saved?.state ? normalize(saved.state) : blank();
      perksTouched = Boolean(saved?.perksTouched);
    }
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

  (async () => {
    const code = location.hash.match(/^#q=([\w-]+)/)?.[1];
    const booking = await readHash('b');
    const editBooking = await readHash('e');
    if (code || booking) initView(code, booking);
    else initEdit(editBooking);
  })();
})();
