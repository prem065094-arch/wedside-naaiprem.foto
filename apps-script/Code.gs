/* =====================================================================
   naaiprem.foto — ระบบรับจองคิว (Google Apps Script ผูกกับ Google Sheets)
   ---------------------------------------------------------------------
   วิธีติดตั้ง: ดู apps-script/SETUP.md
   • doGet  : ส่งช่วงเวลาที่ไม่ว่างให้ปฏิทินบนเว็บ (ไม่มีข้อมูลส่วนตัวของลูกค้า)
   • doPost : รับคำขอจอง / รับสลิปมัดจำ → บันทึกลงชีต + เก็บสลิปใน Drive + ส่งอีเมลแจ้ง
   • เปลี่ยนสถานะในชีตเป็น "มัดจำแล้ว" → ลง Google Calendar อัตโนมัติ / "ยกเลิก" → ลบออก
   • ทุกการจองมีลิงก์ "สรุปการจอง" (คอลัมน์สุดท้าย) ส่งให้ลูกค้าตรวจรายละเอียด — แก้แถวในชีตแล้วลิงก์อัปเดตเอง
   • แดชบอร์ด (ไฟล์ Admin.html): <URL เว็บแอปแบบ "เฉพาะฉัน">?page=admin — ดูภาพรวม จัดการการจอง/วันปิดรับ
     อัปโหลดรูปขึ้นเว็บ (ส่งเข้า GitHub → Vercel อัปเว็บเอง) รีวิวจริง และประกาศบนหน้าปก
   ===================================================================== */

const CONFIG = {
  SHEET_BOOKINGS: 'การจอง',
  SHEET_CLOSED: 'ปิดรับ',
  SLIP_FOLDER: 'naaiprem.foto — สลิปมัดจำ',
  NOTIFY_EMAIL: '',          // ว่าง = ส่งอีเมลแจ้งเตือนเข้าบัญชี Google ที่ติดตั้งสคริปต์
  BUFFER_MINUTES: 60,        // เวลากันไว้เดินทางก่อน-หลังแต่ละงาน (นาที)
  MIN_DAYS_AHEAD: 1,         // จองล่วงหน้าอย่างน้อยกี่วัน (1 = จองได้ตั้งแต่พรุ่งนี้)
  MAX_DAYS_AHEAD: 400,       // จองล่วงหน้าได้ไกลสุดกี่วัน
  STATUSES: ['รอคุย', 'รอตรวจสลิป', 'มัดจำแล้ว', 'ถ่ายแล้ว', 'ส่งงานแล้ว', 'ยกเลิก'],
  BLOCKING: ['รอตรวจสลิป', 'มัดจำแล้ว'],   // สถานะที่ทำให้ช่วงเวลานั้นขึ้น "ไม่ว่าง" บนเว็บ
  CALENDAR_STATUSES: ['มัดจำแล้ว', 'ถ่ายแล้ว', 'ส่งงานแล้ว'], // สถานะที่มีนัดใน Google Calendar
  MAX_SLIP_BYTES: 8 * 1024 * 1024,
  TZ: 'Asia/Bangkok',
  SITE_URL: 'https://wedside-naaipremfoto.vercel.app/', // ใช้สร้างลิงก์สรุปการจอง (quote.html) — เปลี่ยนโดเมนต้องแก้ตรงนี้
  GITHUB_REPO: 'prem065094-arch/wedside-naaiprem.foto',  // แดชบอร์ดอัปโหลดรูป/แก้ js/admin-data.js ผ่าน repo นี้
  GITHUB_BRANCH: 'main',                                  // Vercel อัปเว็บอัตโนมัติเมื่อมี commit ใหม่ใน branch นี้
};

const HEADERS = ['รหัสจอง', 'ส่งเมื่อ', 'สถานะ', 'ประเภทงาน', 'แพ็กเกจ', 'วันที่ถ่าย', 'ช่วงเวลา',
  'ชื่อ', 'เบอร์โทร', 'LINE / Facebook', 'สถานที่', 'จังหวัด', 'จำนวนคน', 'รู้จักจาก',
  'รายละเอียด', 'สลิป', 'แนบสลิปเมื่อ', 'หมายเหตุ (ของเรา)', 'calendar', 'สรุปการจอง'];
const COL = {}; // ชื่อคอลัมน์ → เลขคอลัมน์ (เริ่มที่ 1)
['code', 'created', 'status', 'type', 'pkg', 'date', 'time', 'name', 'phone', 'contact', 'place',
  'province', 'people', 'source', 'note', 'slip', 'slipAt', 'memo', 'events', 'summary'].forEach((k, i) => { COL[k] = i + 1; });

const THAI_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

/* ---------------------------------------------------------------------
   ติดตั้ง (กด Run ครั้งแรกครั้งเดียว — หรือใช้เมนู naaiprem.foto → ติดตั้ง/ซ่อมระบบ)
   --------------------------------------------------------------------- */
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setSpreadsheetTimeZone(CONFIG.TZ);

  // ชีตการจอง
  let sh = ss.getSheetByName(CONFIG.SHEET_BOOKINGS) || ss.insertSheet(CONFIG.SHEET_BOOKINGS, 0);
  sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold').setBackground('#f1f1f1');
  sh.setFrozenRows(1);
  sh.getRange(2, 1, sh.getMaxRows() - 1, HEADERS.length).setNumberFormat('@'); // เก็บเป็นข้อความ (เบอร์ 0 นำหน้าไม่หาย)
  sh.getRange(2, COL.status, sh.getMaxRows() - 1, 1).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(CONFIG.STATUSES, true).setAllowInvalid(false).build());
  const colors = { 'รอคุย': '#fff4cc', 'รอตรวจสลิป': '#ffe0b2', 'มัดจำแล้ว': '#c8e6c9', 'ถ่ายแล้ว': '#bbdefb', 'ส่งงานแล้ว': '#e0e0e0', 'ยกเลิก': '#ffcdd2' };
  const statusRange = sh.getRange(2, COL.status, sh.getMaxRows() - 1, 1);
  sh.setConditionalFormatRules(Object.keys(colors).map((k) => SpreadsheetApp.newConditionalFormatRule()
    .whenTextEqualTo(k).setBackground(colors[k]).setRanges([statusRange]).build()));
  sh.hideColumns(COL.events);
  [110, 130, 110, 100, 170, 100, 130, 150, 110, 140, 160, 100, 80, 120, 260, 90, 130, 200].forEach((w, i) => sh.setColumnWidth(i + 1, w));
  sh.setColumnWidth(COL.summary, 170);

  // ชีตปิดรับ (วันหยุด / ติดธุระ)
  let closed = ss.getSheetByName(CONFIG.SHEET_CLOSED) || ss.insertSheet(CONFIG.SHEET_CLOSED);
  closed.getRange(1, 1, 1, 4).setValues([['วันที่ (ปปปป-ดด-วว ค.ศ.)', 'เริ่ม (ว่าง = ทั้งวัน)', 'ถึง', 'หมายเหตุ']])
    .setFontWeight('bold').setBackground('#f1f1f1');
  closed.setFrozenRows(1);
  closed.getRange(2, 1, closed.getMaxRows() - 1, 3).setNumberFormat('@');
  closed.setColumnWidths(1, 4, 170);

  // โฟลเดอร์เก็บสลิป
  slipFolder_();

  // ลง/ลบ Google Calendar เมื่อเปลี่ยนสถานะ (ต้องใช้ trigger แบบติดตั้ง)
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'onStatusEdit')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('onStatusEdit').forSpreadsheet(ss).onEdit().create();

  // toast ไม่บล็อกสคริปต์ (alert จะค้างรอจนกว่าจะกดตกลงในชีต)
  ss.toast('ขั้นต่อไป: การทำให้ใช้งานได้ → เว็บแอป', 'ติดตั้งระบบจองเรียบร้อย ✅', 15);
  console.log('ติดตั้งระบบจองเรียบร้อย');
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('naaiprem.foto')
    .addItem('วิธีเปิดแดชบอร์ด', 'showDashboardHelp')
    .addItem('ข้อความส่งลูกค้า (แถวที่เลือก)', 'showSummaryMessage')
    .addItem('สร้างลิงก์สรุปการจองทุกแถว', 'refreshAllSummaries')
    .addSeparator()
    .addItem('ซิงก์ Google Calendar ทั้งหมด', 'syncAllCalendar')
    .addItem('ติดตั้ง / ซ่อมระบบ', 'setup')
    .addToUi();
}

/* ---------------------------------------------------------------------
   Web app
   --------------------------------------------------------------------- */
function doGet(e) {
  if (e && e.parameter && e.parameter.page === 'admin') return adminPage_();
  try {
    return json_(Object.assign({ ok: true }, availability_()));
  } catch (err) {
    console.error(err);
    return json_({ ok: false, error: 'โหลดตารางว่างไม่สำเร็จ' });
  }
}

function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (body.website) return json_({ ok: true, code: 'NP000000' }); // กันบอท (ช่องซ่อนที่คนจริงไม่กรอก)
    if (body.action === 'book') return json_(book_(body));
    if (body.action === 'slip') return json_(attachSlip_(body));
    return json_({ ok: false, error: 'คำขอไม่ถูกต้อง' });
  } catch (err) {
    if (err instanceof UserError) return json_({ ok: false, error: err.message, code: err.code });
    console.error(err);
    return json_({ ok: false, error: 'ระบบขัดข้องชั่วคราว กรุณาลองใหม่อีกครั้ง หรือทักแชทเพจ NAAI PREM' });
  }
}

class UserError extends Error {
  constructor(message, code) { super(message); this.code = code || ''; }
}

/* ---------- ตารางว่าง ---------- */
function availability_() {
  const today = todayStr_();
  const busy = {};
  const add = (date, ranges) => { (busy[date] = busy[date] || []).push(...ranges); };

  bookings_().forEach((b) => {
    if (b.date >= today && CONFIG.BLOCKING.indexOf(b.status) !== -1) add(b.date, parseRanges_(b.time));
  });
  closedDays_().forEach((c) => { if (c.date >= today) add(c.date, [c.range]); });

  return {
    busy: busy,
    buffer: CONFIG.BUFFER_MINUTES,
    minDate: addDays_(today, CONFIG.MIN_DAYS_AHEAD),
    maxDate: addDays_(today, CONFIG.MAX_DAYS_AHEAD),
  };
}

/* ---------- รับคำขอจอง ---------- */
function book_(b) {
  const data = {
    type: text_(b.type, 50, true, 'ประเภทงาน'),
    pkg: text_(b.pkg, 80, true, 'แพ็กเกจ'),
    date: dateStr_(b.date),
    ranges: ranges_(b.ranges),
    name: text_(b.name, 100, true, 'ชื่อ'),
    phone: phone_(b.phone),
    contact: text_(b.contact, 100, false),
    place: text_(b.place, 200, true, 'สถานที่ถ่าย'),
    province: text_(b.province, 100, true, 'จังหวัด'),
    people: text_(b.people, 30, false),
    source: text_(b.source, 60, true, 'ช่องทางที่รู้จักเรา'),
    note: text_(b.note, 1500, false),
  };
  if (b.consent !== true) throw new UserError('กรุณายอมรับการเก็บข้อมูลเพื่อการนัดหมาย');

  const avail = availability_();
  if (data.date < avail.minDate || data.date > avail.maxDate) throw new UserError('วันที่นี้ไม่เปิดรับจองออนไลน์ กรุณาทักแชทเพื่อสอบถาม');
  rateCheck_(`book_${data.phone}`, 6); // นับเฉพาะที่จองสำเร็จ ลูกค้าที่เจอเวลาชนแล้วเลือกใหม่จะไม่โดนบล็อก

  // กดส่งซ้ำ (เช่น เน็ตหลุดตอนรอผล) → ตอบรหัสเดิม ไม่สร้างแถวซ้ำ
  const cache = CacheService.getScriptCache();
  const reqKey = /^[\w-]{8,64}$/.test(String(b.requestId || '')) ? `req_${b.requestId}` : '';

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const seen = reqKey && cache.get(reqKey);
    if (seen) return JSON.parse(seen);

    // ตรวจซ้ำในล็อก กันสองคนจองช่วงเดียวกันพร้อมกัน
    if (conflicts_(availability_().busy[data.date] || [], data.ranges)) {
      throw new UserError('ช่วงเวลานี้เพิ่งมีคนจองไป กรุณาเลือกเวลาอื่น', 'conflict');
    }
    const code = newCode_();
    const slipUrl = b.slip ? saveSlip_(b.slip, code) : '';
    const now = nowStr_();
    const row = [];
    row[COL.code - 1] = code;
    row[COL.created - 1] = now;
    row[COL.status - 1] = slipUrl ? 'รอตรวจสลิป' : 'รอคุย';
    row[COL.type - 1] = data.type;
    row[COL.pkg - 1] = data.pkg;
    row[COL.date - 1] = data.date;
    row[COL.time - 1] = formatRanges_(data.ranges);
    row[COL.name - 1] = data.name;
    row[COL.phone - 1] = data.phone;
    row[COL.contact - 1] = data.contact;
    row[COL.place - 1] = data.place;
    row[COL.province - 1] = data.province;
    row[COL.people - 1] = data.people;
    row[COL.source - 1] = data.source;
    row[COL.note - 1] = data.note;
    row[COL.slip - 1] = slipUrl;
    row[COL.slipAt - 1] = slipUrl ? now : '';
    row[COL.memo - 1] = '';
    row[COL.events - 1] = '';
    const rowNo = sheet_().getLastRow() + 1;
    writeRow_(sheet_(), rowNo, row);
    const links = summaryLinks_(row);
    setSummaryCell_(rowNo, links);
    SpreadsheetApp.flush();
    rateHit_(`book_${data.phone}`);
    const result = { ok: true, code: code, status: row[COL.status - 1] };
    if (reqKey) cache.put(reqKey, JSON.stringify(result), 21600);

    notify_(`📷 จองคิวใหม่ ${code} · ${data.type} ${thaiDate_(data.date)}`, [
      `รหัสจอง: ${code}`,
      `สถานะ: ${row[COL.status - 1]}`,
      `งาน: ${data.type} — ${data.pkg}`,
      `วันที่: ${thaiDate_(data.date)} เวลา ${formatRanges_(data.ranges)}`,
      `ชื่อ: ${data.name}`,
      `โทร: ${data.phone}`,
      `LINE / Facebook: ${data.contact || '-'}`,
      `สถานที่: ${data.place} จ.${data.province}`,
      `จำนวนคน: ${data.people || '-'}`,
      `รู้จักจาก: ${data.source}`,
      `รายละเอียด: ${data.note || '-'}`,
      slipUrl ? `สลิป: ${slipUrl}` : 'ยังไม่แนบสลิป',
      '',
      '━━━━━━━━━━━━ สรุปการจองส่งลูกค้า ━━━━━━━━━━━━',
      `ดูสรุป (หน้าที่ลูกค้าเห็น): ${links.view}`,
      `แก้ก่อนส่ง (เพิ่มค่าเดินทาง/ส่วนลด/มัดจำ): ${links.edit}`,
      '',
      'ข้อความพร้อมส่ง — คัดลอกไปวางในแชทลูกค้าได้เลย:',
      '',
      customerMessage_(row, links.view),
    ]);
    return result;
  } finally {
    lock.releaseLock();
  }
}

/* ---------- แนบสลิปภายหลัง (ใช้รหัสจอง + เบอร์โทร) ---------- */
function attachSlip_(b) {
  const code = String(b.code || '').trim().toUpperCase();
  const phone = phone_(b.phone);
  if (!b.slip) throw new UserError('กรุณาเลือกรูปสลิป');
  rateCheck_(`slip_${phone}`, 10);
  rateHit_(`slip_${phone}`); // นับทุกครั้ง กันการสุ่มเดารหัสจอง

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = sheet_();
    const last = sh.getLastRow();
    if (last < 2) throw new UserError('ไม่พบรหัสจองนี้');
    const values = sh.getRange(2, 1, last - 1, HEADERS.length).getDisplayValues();
    const i = values.findIndex((r) => r[COL.code - 1] === code && digits_(r[COL.phone - 1]) === phone);
    if (i === -1) throw new UserError('ไม่พบรหัสจองนี้ หรือเบอร์โทรไม่ตรงกับที่จองไว้');
    const r = values[i];
    if (r[COL.status - 1] === 'ยกเลิก') throw new UserError('การจองนี้ถูกยกเลิกแล้ว กรุณาทักแชทเพจ');

    const url = saveSlip_(b.slip, code);
    const rowNo = i + 2;
    const slips = r[COL.slip - 1] ? `${r[COL.slip - 1]}\n${url}` : url;
    writeRow_(sh, rowNo, [slips, nowStr_()], COL.slip);
    if (r[COL.status - 1] === 'รอคุย') writeRow_(sh, rowNo, ['รอตรวจสลิป'], COL.status);
    SpreadsheetApp.flush();

    notify_(`💸 แนบสลิปมัดจำ ${code} · ${r[COL.name - 1]}`, [
      `รหัสจอง: ${code}`,
      `งาน: ${r[COL.type - 1]} — ${r[COL.pkg - 1]}`,
      `วันที่: ${thaiDate_(r[COL.date - 1])} เวลา ${r[COL.time - 1]}`,
      `ชื่อ: ${r[COL.name - 1]} โทร ${r[COL.phone - 1]}`,
      `สลิป: ${url}`,
      'ตรวจยอดแล้วเปลี่ยนสถานะเป็น "มัดจำแล้ว" เพื่อลงปฏิทิน',
    ]);
    return { ok: true, code: code };
  } finally {
    lock.releaseLock();
  }
}

/* ---------------------------------------------------------------------
   สรุปการจอง (ลิงก์ quote.html ให้ลูกค้าตรวจรายละเอียด)
   ข้อมูลอยู่หลัง # ของลิงก์ (base64) — ไม่ถูกส่งไปเก็บที่เซิร์ฟเวอร์ไหน หน้าเว็บอ่านแล้วจัดหน้าเอกสารเอง
   --------------------------------------------------------------------- */
function summaryLinks_(r) {
  const data = {
    v: 1, code: r[COL.code - 1], created: r[COL.created - 1], status: r[COL.status - 1],
    type: r[COL.type - 1], pkg: r[COL.pkg - 1], date: r[COL.date - 1], time: r[COL.time - 1],
    name: r[COL.name - 1], phone: r[COL.phone - 1], contact: r[COL.contact - 1],
    place: r[COL.place - 1], province: r[COL.province - 1], people: r[COL.people - 1],
    note: String(r[COL.note - 1] || '').slice(0, 600),
  };
  const enc = Utilities.base64EncodeWebSafe(JSON.stringify(data), Utilities.Charset.UTF_8).replace(/=+$/, '');
  return { view: `${CONFIG.SITE_URL}quote.html#b=${enc}`, edit: `${CONFIG.SITE_URL}quote.html#e=${enc}` };
}

function setSummaryCell_(row, links) {
  const text = 'ดูสรุป · แก้ก่อนส่ง';
  const rich = SpreadsheetApp.newRichTextValue().setText(text)
    .setLinkUrl(0, 6, links.view)
    .setLinkUrl(9, text.length, links.edit)
    .build();
  sheet_().getRange(row, COL.summary).setRichTextValue(rich);
}

function refreshSummary_(row) {
  const r = sheet_().getRange(row, 1, 1, HEADERS.length).getDisplayValues()[0];
  if (!r[COL.code - 1]) return null;
  const links = summaryLinks_(r);
  setSummaryCell_(row, links);
  return { r: r, links: links };
}

function refreshAllSummaries() {
  const last = sheet_().getLastRow();
  for (let row = 2; row <= last; row++) refreshSummary_(row);
  SpreadsheetApp.getActiveSpreadsheet().toast('สร้างลิงก์สรุปการจองครบทุกแถวแล้ว', 'naaiprem.foto', 8);
}

function customerMessage_(r, link) {
  const name = String(r[COL.name - 1] || '').replace(/^คุณ\s*/, '');
  const paid = CONFIG.CALENDAR_STATUSES.indexOf(r[COL.status - 1]) !== -1;
  return [
    `สวัสดีครับคุณ${name} 😊 ขอบคุณที่จองคิวกับ naaiprem.foto`,
    `สรุปรายละเอียดการจอง (รหัส ${r[COL.code - 1]})`,
    `งาน: ${r[COL.type - 1]} · ${String(r[COL.pkg - 1] || '').split(' · ')[0]}`,
    `วันที่: ${thaiDate_(r[COL.date - 1])} เวลา ${r[COL.time - 1]}`,
    `สถานที่: ${r[COL.place - 1]} จ.${r[COL.province - 1]}`,
    '',
    'ดูรายละเอียดทั้งหมดได้ที่ลิงก์นี้ครับ',
    link,
    '',
    paid ? 'คิวของคุณยืนยันเรียบร้อยแล้ว แล้วเจอกันวันงานนะครับ 🙏'
      : 'รบกวนตรวจสอบวันที่ เวลา และสถานที่ ถ้าถูกต้องตอบกลับว่า "ถูกต้อง" ได้เลย มีส่วนไหนต้องแก้แจ้งได้เลยครับ 🙏',
  ].join('\n');
}

// เมนู: เลือกแถวการจองในชีต → แสดงข้อความพร้อมลิงก์ให้คัดลอกไปส่งลูกค้า
function showSummaryMessage() {
  const sh = SpreadsheetApp.getActiveSheet();
  const ui = SpreadsheetApp.getUi();
  const row = sh.getActiveRange() ? sh.getActiveRange().getRow() : 0;
  if (sh.getName() !== CONFIG.SHEET_BOOKINGS || row < 2) { ui.alert('เลือกแถวการจองในชีต "การจอง" ก่อน แล้วกดเมนูนี้อีกครั้ง'); return; }
  const res = refreshSummary_(row);
  if (!res) { ui.alert('แถวนี้ไม่มีรหัสจอง'); return; }
  const msg = customerMessage_(res.r, res.links.view);
  const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const html = HtmlService.createHtmlOutput(`
    <div style="font-family:sans-serif;font-size:14px">
      <p style="margin:0 0 8px">ข้อความสำหรับ <b>${esc(res.r[COL.name - 1])}</b> (${esc(res.r[COL.code - 1])})</p>
      <textarea id="m" style="width:100%;height:260px;font-size:13px;line-height:1.5">${esc(msg)}</textarea>
      <p style="display:flex;gap:8px;margin:10px 0 0">
        <button onclick="var t=document.getElementById('m');t.select();document.execCommand('copy');this.textContent='คัดลอกแล้ว ✓'" style="padding:8px 16px">คัดลอกข้อความ</button>
        <a href="${esc(res.links.view)}" target="_blank" style="padding:8px 12px">เปิดดูสรุป</a>
        <a href="${esc(res.links.edit)}" target="_blank" style="padding:8px 12px">แก้ก่อนส่ง</a>
      </p>
    </div>`).setWidth(520).setHeight(390);
  ui.showModalDialog(html, 'ข้อความส่งลูกค้า');
}

/* ---------------------------------------------------------------------
   Google Calendar
   --------------------------------------------------------------------- */
function onStatusEdit(e) {
  const range = e && e.range;
  if (!range || range.getSheet().getName() !== CONFIG.SHEET_BOOKINGS) return;
  const first = range.getColumn();
  const lastCol = first + range.getNumColumns() - 1;
  const rows = [];
  for (let row = Math.max(range.getRow(), 2); row <= range.getLastRow(); row++) rows.push(row);
  // แก้ข้อมูลงาน/ลูกค้า/สถานะ → สร้างลิงก์สรุปใหม่ให้ตรงกับชีต
  if (first <= COL.note && lastCol >= COL.status) rows.forEach(refreshSummary_);
  if (COL.status < first || COL.status > lastCol) return;
  rows.forEach(syncRow_);
}

function syncAllCalendar() {
  const last = sheet_().getLastRow();
  for (let row = 2; row <= last; row++) syncRow_(row);
  SpreadsheetApp.getActiveSpreadsheet().toast('ซิงก์ Google Calendar เรียบร้อย', 'naaiprem.foto', 8);
}

function syncRow_(row) {
  const sh = sheet_();
  const r = sh.getRange(row, 1, 1, HEADERS.length).getDisplayValues()[0];
  if (!r[COL.code - 1]) return;
  const want = CONFIG.CALENDAR_STATUSES.indexOf(r[COL.status - 1]) !== -1;
  const ids = r[COL.events - 1] ? r[COL.events - 1].split(',') : [];
  const cal = CalendarApp.getDefaultCalendar();

  if (want && !ids.length) {
    const newIds = parseRanges_(r[COL.time - 1]).map(([start, end]) => cal.createEvent(
      `📷 ${r[COL.type - 1]} · ${r[COL.name - 1]}`,
      toDate_(r[COL.date - 1], start),
      toDate_(r[COL.date - 1], end),
      {
        location: [r[COL.place - 1], r[COL.province - 1]].filter(String).join(', '),
        description: [
          `รหัสจอง ${r[COL.code - 1]} · ${r[COL.pkg - 1]}`,
          `โทร ${r[COL.phone - 1]} · LINE/FB ${r[COL.contact - 1] || '-'}`,
          `จำนวนคน ${r[COL.people - 1] || '-'}`,
          r[COL.note - 1],
          r[COL.memo - 1],
        ].filter(String).join('\n'),
      },
    ).getId());
    writeRow_(sh, row, [newIds.join(',')], COL.events);
  } else if (!want && ids.length) {
    ids.forEach((id) => { const ev = cal.getEventById(id); if (ev) ev.deleteEvent(); });
    writeRow_(sh, row, [''], COL.events);
  }
}

/* ---------------------------------------------------------------------
   Helpers
   --------------------------------------------------------------------- */
function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function sheet_() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG.SHEET_BOOKINGS);
  if (!sh) throw new Error('ไม่พบชีต "การจอง" — กด Run ฟังก์ชัน setup ก่อน');
  return sh;
}

// เขียนค่าเป็นข้อความเสมอ และกันสูตร (ค่าที่ขึ้นต้นด้วย = + - @) ไม่ให้ชีตนำไปคำนวณ
function writeRow_(sh, row, values, startCol) {
  const safe = values.map((v) => {
    const s = v == null ? '' : String(v);
    return /^[=+\-@]/.test(s) ? `'${s}` : s;
  });
  if (row > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 200); // ชีตเต็ม → เพิ่มแถว (ได้รูปแบบ/ตัวเลือกสถานะจากแถวก่อนหน้า)
  sh.getRange(row, startCol || 1, 1, safe.length).setNumberFormat('@').setValues([safe]);
}

function bookings_() {
  const sh = sheet_();
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, HEADERS.length).getDisplayValues().map((r) => ({
    status: r[COL.status - 1],
    date: normDate_(r[COL.date - 1]),
    time: r[COL.time - 1],
  }));
}

function closedDays_() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG.SHEET_CLOSED);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, 3).getDisplayValues()
    .map((r) => {
      const date = normDate_(r[0]);
      const start = normTime_(r[1]);
      const end = normTime_(r[2]);
      return { date: date, range: start && end && start < end ? [start, end] : ['00:00', '24:00'] };
    })
    .filter((c) => /^\d{4}-\d{2}-\d{2}$/.test(c.date));
}

function conflicts_(busy, ranges) {
  const buf = CONFIG.BUFFER_MINUTES;
  return ranges.some(([s, e]) => busy.some(([bs, be]) =>
    toMin_(s) < toMin_(be) + buf && toMin_(bs) < toMin_(e) + buf));
}

function parseRanges_(str) {
  return String(str || '').split(',').map((x) => x.trim().split('-').map(normTime_))
    .filter((r) => r.length === 2 && r[0] && r[1] && r[0] < r[1]);
}
function formatRanges_(ranges) { return ranges.map((r) => r.join('-')).join(', '); }

function ranges_(v) {
  if (!Array.isArray(v) || !v.length || v.length > 3) throw new UserError('กรุณาเลือกช่วงเวลา');
  const out = v.map((r) => [normTime_(r && r[0]), normTime_(r && r[1])]);
  if (out.some(([s, e]) => !s || !e || s >= e)) throw new UserError('ช่วงเวลาไม่ถูกต้อง');
  return out;
}

function normTime_(v) {
  const m = String(v || '').trim().match(/^(\d{1,2})[:.](\d{2})$/);
  if (!m) return '';
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 24 || min > 59 || (h === 24 && min > 0)) return '';
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

// รับได้ทั้ง 2026-11-02 และ 2/11/2026 (กรณีพิมพ์เองในชีต)
function normDate_(v) {
  const s = String(v || '').trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) {
    const y = Number(m[3]) > 2400 ? Number(m[3]) - 543 : Number(m[3]); // รองรับปี พ.ศ.
    return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return s;
}

function dateStr_(v) {
  const s = String(v || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new UserError('กรุณาเลือกวันที่');
  return s;
}

function text_(v, max, required, label) {
  const s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);
  if (required && !s) throw new UserError(`กรุณากรอก${label}`);
  return s;
}

function digits_(v) { return String(v || '').replace(/\D/g, ''); }

function phone_(v) {
  const d = digits_(v);
  if (!/^0\d{8,9}$/.test(d)) throw new UserError('กรุณากรอกเบอร์โทรให้ถูกต้อง (9–10 หลัก)');
  return d;
}

// จำกัดจำนวนครั้งต่อเบอร์โทรใน 1 ชั่วโมง (กันสแปม)
function rateCheck_(key, max) {
  if (Number(CacheService.getScriptCache().get(key) || 0) >= max) {
    throw new UserError('ส่งคำขอบ่อยเกินไป กรุณารอสักครู่ หรือทักแชทเพจ NAAI PREM');
  }
}
function rateHit_(key) {
  const cache = CacheService.getScriptCache();
  cache.put(key, String(Number(cache.get(key) || 0) + 1), 3600);
}

function newCode_() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // ตัดตัวที่สับสนง่าย (O/0, I/1)
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid());
  let code = 'NP';
  for (let i = 0; i < 6; i++) code += chars[(bytes[i] + 256) % chars.length];
  return code;
}

function slipFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('SLIP_FOLDER_ID');
  if (id) {
    try { return DriveApp.getFolderById(id); } catch (err) { /* โฟลเดอร์ถูกลบ → สร้างใหม่ */ }
  }
  const folder = DriveApp.createFolder(CONFIG.SLIP_FOLDER);
  props.setProperty('SLIP_FOLDER_ID', folder.getId());
  return folder;
}

function saveSlip_(dataUrl, code) {
  const m = String(dataUrl).match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!m) throw new UserError('ไฟล์สลิปต้องเป็นรูปภาพ (JPG / PNG)');
  const bytes = Utilities.base64Decode(m[2]);
  if (bytes.length > CONFIG.MAX_SLIP_BYTES) throw new UserError('ไฟล์สลิปใหญ่เกินไป');
  const ext = m[1].split('/')[1].replace('jpeg', 'jpg');
  const stamp = Utilities.formatDate(new Date(), CONFIG.TZ, 'yyyyMMdd-HHmmss');
  return slipFolder_().createFile(Utilities.newBlob(bytes, m[1], `${code}-${stamp}.${ext}`)).getUrl();
}

function notify_(subject, lines) {
  const to = CONFIG.NOTIFY_EMAIL || Session.getEffectiveUser().getEmail();
  if (!to) return;
  const url = SpreadsheetApp.getActiveSpreadsheet().getUrl();
  MailApp.sendEmail(to, subject, `${lines.join('\n')}\n\nเปิดชีตการจอง: ${url}`);
}

function todayStr_() { return Utilities.formatDate(new Date(), CONFIG.TZ, 'yyyy-MM-dd'); }
function nowStr_() { return Utilities.formatDate(new Date(), CONFIG.TZ, 'yyyy-MM-dd HH:mm'); }

function addDays_(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return Utilities.formatDate(t, 'UTC', 'yyyy-MM-dd');
}

function toMin_(hm) { const [h, m] = hm.split(':').map(Number); return h * 60 + m; }

function toDate_(dateStr, hm) {
  if (hm === '24:00') return Utilities.parseDate(`${addDays_(dateStr, 1)} 00:00`, CONFIG.TZ, 'yyyy-MM-dd HH:mm');
  return Utilities.parseDate(`${dateStr} ${hm}`, CONFIG.TZ, 'yyyy-MM-dd HH:mm');
}

function thaiDate_(dateStr) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  return `${d} ${THAI_MONTHS[m - 1]} ${y + 543}`;
}


/* =====================================================================
   แดชบอร์ด naaiprem (Admin.html)
   • Deploy แยกอีกอัน: Deploy → New deployment → Web app → Execute as: Me / Who has access: Only myself
   • เปิด <URL ของ deployment นั้น>?page=admin (ต้องล็อกอินบัญชี Google เจ้าของ)
   • ทุกฟังก์ชัน admin… เช็กเจ้าของก่อนเสมอ — เรียกผ่านลิงก์จองสาธารณะ (ไม่ล็อกอิน) จะถูกปฏิเสธ
   ===================================================================== */
const ADMIN_FILE = 'js/admin-data.js';
const CATEGORIES = { wedding: 'งานแต่ง', graduation: 'รับปริญญา', portfolio: 'พอร์ตนักเรียน', ordination: 'งานบวช' };

function isOwner_() {
  try {
    const who = Session.getActiveUser().getEmail();
    return Boolean(who) && who === Session.getEffectiveUser().getEmail();
  } catch (err) { return false; }
}
function owner_() {
  if (!isOwner_()) throw new Error('ไม่มีสิทธิ์ใช้งาน — เปิดแดชบอร์ดจากลิงก์ของเจ้าของ และล็อกอินบัญชี Google ของคุณ');
}

function adminPage_() {
  if (!isOwner_()) {
    return HtmlService.createHtmlOutput('<p style="font-family:sans-serif;padding:40px;line-height:1.7">หน้านี้สำหรับเจ้าของเว็บเท่านั้น<br>เปิดจากลิงก์แดชบอร์ด (Deploy แบบ "Only myself") และล็อกอินบัญชี Google ของคุณ</p>')
      .setTitle('naaiprem · แดชบอร์ด');
  }
  return HtmlService.createHtmlOutputFromFile('Admin')
    .setTitle('naaiprem · แดชบอร์ด')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function showDashboardHelp() {
  SpreadsheetApp.getUi().alert('เปิดแดชบอร์ด naaiprem',
    'ใช้ลิงก์ที่บันทึกไว้ตอนติดตั้ง (ลงท้ายด้วย /exec?page=admin)\n\n' +
    'ถ้ายังไม่มี: Apps Script → Deploy → New deployment → Web app\n' +
    'Execute as: Me · Who has access: Only myself → Deploy\n' +
    'คัดลอก URL แล้วต่อท้ายด้วย ?page=admin แล้วบันทึกไว้ใน Bookmark', SpreadsheetApp.getUi().ButtonSet.OK);
}

/* ---------- การจอง ---------- */
function bookingObj_(r, rowNo) {
  const pkg = String(r[COL.pkg - 1] || '');
  const cut = pkg.lastIndexOf(' · ');
  const totalTxt = cut === -1 ? '' : pkg.slice(cut + 3);
  const links = summaryLinks_(r);
  return {
    row: rowNo, code: r[COL.code - 1], created: r[COL.created - 1], status: r[COL.status - 1],
    type: r[COL.type - 1], pkg: cut === -1 ? pkg : pkg.slice(0, cut), totalText: totalTxt,
    total: Number(totalTxt.replace(/[^\d]/g, '')) || 0, from: /เริ่มต้น/.test(totalTxt),
    date: normDate_(r[COL.date - 1]) || r[COL.date - 1], time: r[COL.time - 1],
    name: r[COL.name - 1], phone: r[COL.phone - 1], contact: r[COL.contact - 1],
    place: r[COL.place - 1], province: r[COL.province - 1], people: r[COL.people - 1],
    source: r[COL.source - 1], note: r[COL.note - 1], slip: r[COL.slip - 1], slipAt: r[COL.slipAt - 1],
    memo: r[COL.memo - 1], view: links.view, edit: links.edit,
  };
}

function findRow_(code) {
  const sh = sheet_();
  const last = sh.getLastRow();
  if (last < 2) throw new Error('ไม่พบรหัสจอง');
  const codes = sh.getRange(2, COL.code, last - 1, 1).getDisplayValues().map((x) => x[0]);
  const i = codes.indexOf(String(code));
  if (i === -1) throw new Error('ไม่พบรหัสจอง ' + code);
  return i + 2;
}

function adminLoad() {
  owner_();
  const sh = sheet_();
  const last = sh.getLastRow();
  const rows = last < 2 ? [] : sh.getRange(2, 1, last - 1, HEADERS.length).getDisplayValues();
  const bookings = rows.map((r, i) => (r[COL.code - 1] ? bookingObj_(r, i + 2) : null)).filter(Boolean);
  const cl = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG.SHEET_CLOSED);
  const cLast = cl ? cl.getLastRow() : 1;
  const closed = cLast < 2 ? [] : cl.getRange(2, 1, cLast - 1, 4).getDisplayValues()
    .map((r, i) => ({ row: i + 2, date: normDate_(r[0]) || r[0], start: r[1], end: r[2], note: r[3] }))
    .filter((c) => c.date);
  return {
    bookings: bookings, closed: closed, statuses: CONFIG.STATUSES, today: todayStr_(),
    sheetUrl: SpreadsheetApp.getActiveSpreadsheet().getUrl(), site: CONFIG.SITE_URL,
    github: { ready: Boolean(PropertiesService.getScriptProperties().getProperty('GH_TOKEN')), repo: CONFIG.GITHUB_REPO },
  };
}

function adminSetStatus(code, status) {
  owner_();
  if (CONFIG.STATUSES.indexOf(status) === -1) throw new Error('สถานะไม่ถูกต้อง');
  const row = findRow_(code);
  sheet_().getRange(row, COL.status).setValue(status); // แก้ด้วยสคริปต์ onEdit ไม่ทำงาน → ซิงก์เอง
  syncRow_(row);
  const res = refreshSummary_(row);
  return bookingObj_(res.r, row);
}

function adminSaveMemo(code, memo) {
  owner_();
  const row = findRow_(code);
  writeRow_(sheet_(), row, [String(memo || '').slice(0, 1000)], COL.memo);
  return true;
}

function adminMessage(code) {
  owner_();
  const res = refreshSummary_(findRow_(code));
  return customerMessage_(res.r, res.links.view);
}

/* ---------- วันปิดรับ ---------- */
function adminAddClosed(date, start, end, note) {
  owner_();
  const d = normDate_(date);
  if (!d) throw new Error('วันที่ไม่ถูกต้อง');
  const s = start ? normTime_(start) : '';
  const e = end ? normTime_(end) : '';
  if ((start && !s) || (end && !e) || (s && e && s >= e) || (Boolean(s) !== Boolean(e))) throw new Error('ช่วงเวลาไม่ถูกต้อง (เว้นว่างทั้งคู่ = ปิดทั้งวัน)');
  const cl = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG.SHEET_CLOSED);
  writeRow_(cl, cl.getLastRow() + 1, [d, s, e, String(note || '').slice(0, 200)]);
  return true;
}

function adminRemoveClosed(row, date) {
  owner_();
  const cl = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG.SHEET_CLOSED);
  const cur = normDate_(cl.getRange(row, 1).getDisplayValue());
  if (row < 2 || cur !== date) throw new Error('ข้อมูลเปลี่ยนไปแล้ว ลองรีเฟรชแดชบอร์ด');
  cl.deleteRow(row);
  return true;
}

/* ---------- GitHub (อัปโหลดรูป / แก้ admin-data.js) ---------- */
function gh_(method, path, body) {
  const token = PropertiesService.getScriptProperties().getProperty('GH_TOKEN');
  if (!token) throw new Error('ยังไม่ได้ใส่ GitHub token — ไปที่แท็บ "ตั้งค่า"');
  const opts = {
    method: method, muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
  };
  if (body) { opts.contentType = 'application/json'; opts.payload = JSON.stringify(body); }
  const res = UrlFetchApp.fetch('https://api.github.com' + path, opts);
  const code = res.getResponseCode();
  const txt = res.getContentText();
  if (code >= 300) {
    let msg = txt.slice(0, 200);
    try { msg = JSON.parse(txt).message || msg; } catch (err) { /* ใช้ข้อความดิบ */ }
    throw new Error('GitHub ' + code + ': ' + msg);
  }
  return txt ? JSON.parse(txt) : {};
}

function ghFile_(path) {
  const f = gh_('get', '/repos/' + CONFIG.GITHUB_REPO + '/contents/' + path + '?ref=' + CONFIG.GITHUB_BRANCH);
  return Utilities.newBlob(Utilities.base64Decode(String(f.content || '').replace(/\s/g, ''))).getDataAsString('UTF-8');
}

function adminSaveToken(token) {
  owner_();
  const props = PropertiesService.getScriptProperties();
  const old = props.getProperty('GH_TOKEN');
  props.setProperty('GH_TOKEN', String(token || '').trim());
  try {
    const repo = gh_('get', '/repos/' + CONFIG.GITHUB_REPO);
    if (!repo.permissions || !repo.permissions.push) throw new Error('token นี้ไม่มีสิทธิ์เขียน (Contents: Read and write)');
    return 'เชื่อม GitHub สำเร็จ ✓ ' + repo.full_name;
  } catch (err) {
    if (old) props.setProperty('GH_TOKEN', old); else props.deleteProperty('GH_TOKEN');
    throw err;
  }
}

// ข้อมูลเว็บปัจจุบัน: รูปทั้งหมดใน GALLERY (data.js) + ADMIN (admin-data.js) ล่าสุดจาก GitHub
function adminSite() {
  owner_();
  const dataJs = ghFile_('js/data.js');
  const site = new Function(dataJs + '\nreturn { GALLERY: GALLERY, COVER: COVER, STRIP: STRIP, REVIEWS: REVIEWS, BOOKING: BOOKING, QUOTE: QUOTE };')();
  let admin = { photos: [], hidden: [], reviews: [], hideSampleReviews: false, notice: '', prices: {}, depositPercent: null };
  try {
    const txt = ghFile_(ADMIN_FILE);
    const m = txt.match(/const ADMIN = (\{[\s\S]*\});/);
    if (m) admin = Object.assign(admin, JSON.parse(m[1]));
  } catch (err) { /* ยังไม่มีไฟล์ → เริ่มว่าง */ }
  return {
    gallery: site.GALLERY.map((g) => ({ src: g.src, category: g.category, title: g.title, width: g.width, height: g.height })),
    cover: site.COVER, strip: site.STRIP, sampleReviews: site.REVIEWS.length, admin: admin, site: CONFIG.SITE_URL,
    // ราคาตั้งต้นจาก data.js (แดชบอร์ดเก็บเฉพาะตัวที่แก้ไว้ใน ADMIN.prices)
    booking: site.BOOKING.types.map((t) => ({
      id: t.id, label: t.label,
      packages: t.packages.map((p) => ({ id: p.id, label: p.label, amount: p.amount, hourlyRate: p.hourlyRate, pairRate: p.pairRate,
        from: !!p.from, hourly: !!p.hourly, minHours: p.minHours, maxHours: p.maxHours })),
      addons: (t.addons || []).map((a) => ({ id: a.id, label: a.label, amount: a.amount, byPkg: a.byPkg || null })),
    })),
    depositPercent: site.QUOTE.depositPercent,
  };
}

function adminBlob(b64) {
  owner_();
  if (!/^[A-Za-z0-9+/=]+$/.test(String(b64 || '')) || b64.length > 12 * 1024 * 1024) throw new Error('ไฟล์รูปไม่ถูกต้องหรือใหญ่เกินไป');
  return gh_('post', '/repos/' + CONFIG.GITHUB_REPO + '/git/blobs', { content: b64, encoding: 'base64' }).sha;
}

function cleanAdmin_(a) {
  const str = (v, max) => String(v == null ? '' : v).slice(0, max);
  const okSrc = (src) => /^images\/(wedding|graduation|portfolio|ordination)\/[\w-]+\.jpg$/.test(String(src || ''));
  return {
    photos: (a.photos || []).filter((p) => okSrc(p.src) && CATEGORIES[p.category]).slice(0, 500).map((p) => ({
      src: p.src, category: p.category, title: str(p.title, 80), alt: str(p.alt, 200),
      width: Math.round(Number(p.width)) || 0, height: Math.round(Number(p.height)) || 0,
      cover: Boolean(p.cover), strip: Boolean(p.strip), added: str(p.added, 10),
    })),
    hidden: (a.hidden || []).filter(okSrc).slice(0, 2000),
    reviews: (a.reviews || []).filter((r) => r && r.name && r.text).slice(0, 60).map((r) => ({
      name: str(r.name, 60), category: CATEGORIES[r.category] ? r.category : 'wedding', detail: str(r.detail, 80), text: str(r.text, 600),
    })),
    hideSampleReviews: Boolean(a.hideSampleReviews),
    notice: str(a.notice, 160).trim(),
    prices: cleanPrices_(a.prices),
    depositPercent: (function (d) { return d === '' || d == null || !isFinite(Number(d)) ? null : Math.max(0, Math.min(100, Math.round(Number(d)))); })(a.depositPercent),
  };
}

// ADMIN.prices: { 'wedding.ceremony': 5500, 'portfolio.solo.pair': 1000, 'wedding.+photographer': 4000, 'ordination.+photographer.day1': 3500 }
function cleanPrices_(p) {
  const out = {};
  Object.keys(p || {}).slice(0, 200).forEach((k) => {
    const v = Number(p[k]);
    if (/^[a-z0-9]+\.\+?[a-z0-9]+(\.[a-z0-9]+)?$/.test(k) && isFinite(v) && v >= 0 && v <= 1000000) out[k] = Math.round(v);
  });
  return out;
}

function adminFile_(a) {
  return '/* ไฟล์นี้แก้ผ่าน "แดชบอร์ด naaiprem" (Apps Script) — รูปที่อัปโหลด / ซ่อนรูป / รีวิวจริง / ประกาศ / ราคา / มัดจำ\n' +
    '   แก้ด้วยมือได้ แต่ต้องเป็น JSON ที่ถูกต้อง (main.js / quote.js อ่านค่าเหล่านี้ตอนเปิดเว็บ)\n' +
    '   prices = ราคาที่แก้ทับ BOOKING ใน data.js (ดู applyAdminPrices ใน data.js) */\n' +
    'const ADMIN = ' + JSON.stringify(a, null, 2) + ';\n';
}

// commit เดียว: ไฟล์รูปใหม่ (blob ที่อัปไว้แล้ว) + ลบไฟล์รูป + admin-data.js → Vercel อัปเว็บอัตโนมัติ
function adminCommit(admin, blobs, deletes, message) {
  owner_();
  const repo = '/repos/' + CONFIG.GITHUB_REPO;
  const okPath = (p) => /^images\/(wedding|graduation|portfolio|ordination|cover|strip)\/[\w-]+\.jpg$/.test(String(p || ''));
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const head = gh_('get', repo + '/git/ref/heads/' + CONFIG.GITHUB_BRANCH).object.sha;
    const base = gh_('get', repo + '/git/commits/' + head);
    const tree = [];
    (blobs || []).filter((b) => okPath(b.path) && /^[0-9a-f]{40}$/.test(b.sha))
      .forEach((b) => tree.push({ path: b.path, mode: '100644', type: 'blob', sha: b.sha }));
    if (deletes && deletes.length) {
      // ลบเฉพาะไฟล์ที่มีอยู่จริง (ไม่งั้น GitHub ตอบ error)
      const all = gh_('get', repo + '/git/trees/' + base.tree.sha + '?recursive=1').tree.map((t) => t.path);
      deletes.filter((p) => okPath(p) && all.indexOf(p) !== -1)
        .forEach((p) => tree.push({ path: p, mode: '100644', type: 'blob', sha: null }));
    }
    if (admin) tree.push({ path: ADMIN_FILE, mode: '100644', type: 'blob', content: adminFile_(cleanAdmin_(admin)) });
    if (!tree.length) return { sha: head, nothing: true };
    const newTree = gh_('post', repo + '/git/trees', { base_tree: base.tree.sha, tree: tree });
    const commit = gh_('post', repo + '/git/commits', {
      message: '[แดชบอร์ด] ' + String(message || 'อัปเดตเว็บ').slice(0, 120), tree: newTree.sha, parents: [head],
    });
    gh_('patch', repo + '/git/refs/heads/' + CONFIG.GITHUB_BRANCH, { sha: commit.sha });
    return { sha: commit.sha };
  } finally {
    lock.releaseLock();
  }
}

// สถานะเว็บ: commit ล่าสุด + ผล deploy ของ Vercel (Vercel รายงานสถานะกลับไปที่ GitHub)
function adminDeployStatus() {
  owner_();
  const repo = '/repos/' + CONFIG.GITHUB_REPO;
  const c = gh_('get', repo + '/commits/' + CONFIG.GITHUB_BRANCH);
  let state = 'unknown';
  try {
    const d = gh_('get', repo + '/commits/' + c.sha + '/status');
    state = d.total_count ? d.state : 'unknown';
    if (state === 'unknown') {
      const runs = gh_('get', repo + '/deployments?sha=' + c.sha + '&per_page=1');
      if (runs.length) {
        const st = gh_('get', repo + '/deployments/' + runs[0].id + '/statuses?per_page=1');
        if (st.length) state = st[0].state;
      }
    }
  } catch (err) { /* ไม่มีสถานะ */ }
  return { sha: c.sha.slice(0, 7), message: c.commit.message.split('\n')[0], date: c.commit.author.date, state: state };
}
