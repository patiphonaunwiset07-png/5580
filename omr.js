// ================= ระบบใบฝนคำตอบและสแกนแบบ ZipGrade (OMR) v56 =================

const OMR_VIEW_W = 1000;
const OMR_VIEW_H = 1414;
const OMR_M_LEFT = 70;
const OMR_M_RIGHT = 930;
const OMR_M_TOP = 70;
const OMR_M_BOTTOM = 1344;
const OMR_M_SIZE = 44;
const OMR_FRAME_W = OMR_M_RIGHT - OMR_M_LEFT;   // 860
const OMR_FRAME_H = OMR_M_BOTTOM - OMR_M_TOP;   // 1274

const OMR_MAX_QUESTIONS = 10;
const OMR_MAX_STUDENTS = 50;
const OMR_COLS = 25;
const OMR_COL_X0 = 116;
const OMR_COL_DX = 32;
const OMR_Q_Y0 = 305;
const OMR_Q_DY = 98;
const OMR_BUBBLE_R = 10.5;
const OMR_CHOICE_X0 = 156;
const OMR_CHOICE_DX = 150;
const OMR_CHOICE_R = 13.5;
const OMR_SAT_X0 = 156;
const OMR_SAT_DX = 148;
const OMR_SAT_R = 13.5;
const OMR_QUIZ_KEYS = ['ก', 'ข', 'ค', 'ง'];
const OMR_SAT_LEVELS = [
  { val: '5', label: '5', desc: 'มากที่สุด' },
  { val: '4', label: '4', desc: 'มาก' },
  { val: '3', label: '3', desc: 'ปานกลาง' },
  { val: '2', label: '2', desc: 'น้อย' },
  { val: '1', label: '1', desc: 'น้อยที่สุด' }
];
function omrGetSessionType() {
  return dashboardCache?.settings?.session_type || 'who_is_it';
}

// ช่องฝนเลขที่ผู้ตอบ (หลักสิบ 0..5, หลักหน่วย 0..9)
const OMR_ID_TENS_Y = 146;
const OMR_ID_ONES_Y = 186;
const OMR_ID_X0 = 588;
const OMR_ID_DX = 30;
const OMR_ID_R = 9.5;

const omrState = {
  stream: null,
  imageCanvas: null,       // working canvas holding captured/uploaded image
  corners: null,           // [{x,y}, {x,y}, {x,y}, {x,y}] = TL, TR, BL, BR
  draggingCornerIdx: -1,
  sensitivity: 36,
  room: '',
  detectedRespondentNo: null,
  detectedAnswers: [],     // array of arrays of student numbers (e.g. [[3, 12], [5], ...])
  overlayBubbles: [],      // for visual feedback on canvas
  hasImage: false,
  autoScan: true,
  scanTimer: null,
  stableFrames: 0,
  lastLiveCorners: null,
  liveWorkCanvas: null
};

function omrNorm(x, y) {
  return {
    u: (x - OMR_M_LEFT) / OMR_FRAME_W,
    v: (y - OMR_M_TOP) / OMR_FRAME_H
  };
}

function omrGetRoomStudents(room) {
  const all = dashboardCache?.allStudents || [];
  if (!room) return [];
  return all
    .filter(s => (s.classroom || 'ทั่วไป') === room)
    .sort((a, b) => (parseInt(a.no, 10) || 9999) - (parseInt(b.no, 10) || 9999));
}

function omrGetMaxNo(roomStudents) {
  let maxNo = 0;
  roomStudents.forEach((s, idx) => {
    const n = parseInt(s.no, 10) || (idx + 1);
    if (n > maxNo) maxNo = n;
  });
  return Math.min(OMR_MAX_STUDENTS, Math.max(maxNo, Math.min(roomStudents.length, OMR_MAX_STUDENTS), 1));
}

function omrStudentDisplayKey(student) {
  if (!student) return '';
  const useNickname = dashboardCache?.settings?.use_nickname !== false;
  const shortFirst = String(student.full_name || '')
    .replace(/^(นางสาว|นาย|น\.ส\.|ด\.ช\.|ด\.ญ\.|เด็กชาย|เด็กหญิง)\s*/g, '')
    .trim()
    .split(/\s+/)[0];
  if (useNickname) {
    return (student.nickname || '').trim() || shortFirst || student.full_name;
  }
  return shortFirst || student.full_name;
}

function refreshOmrTab() {
  const allStudents = dashboardCache?.allStudents || [];
  const rooms = Array.from(new Set(allStudents.map(s => s.classroom || 'ทั่วไป'))).sort(compareClassrooms);

  const printSel = document.getElementById('omrPrintRoomSelect');
  const scanSel = document.getElementById('omrScanRoomSelect');
  const currentFilter = document.getElementById('adminClassroomFilter')?.value || 'ALL';

  [printSel, scanSel].forEach(sel => {
    if (!sel) return;
    const prev = sel.value;
    if (rooms.length === 0) {
      sel.innerHTML = '<option value="">ยังไม่มีรายชื่อนักเรียนในรอบนี้</option>';
      return;
    }
    sel.innerHTML = rooms.map(r => {
      const cnt = allStudents.filter(s => (s.classroom || 'ทั่วไป') === r).length;
      return `<option value="${escapeHtml(r)}">ห้อง ${escapeHtml(r)} (${cnt} คน)</option>`;
    }).join('');
    if (rooms.includes(prev)) {
      sel.value = prev;
    } else if (currentFilter !== 'ALL' && rooms.includes(currentFilter)) {
      sel.value = currentFilter;
    } else {
      sel.value = rooms[0];
    }
  });

  if (scanSel) omrState.room = scanSel.value || '';

  const sType = omrGetSessionType();
  const titleEl = document.getElementById('omrPrintSectionTitle');
  const refWrap = document.getElementById('omrIncludeRefWrap');
  const refBtn = document.getElementById('omrPrintRefOnlyBtn');
  const modeSel = document.getElementById('omrPrintModeSelect');
  const respSel = document.getElementById('omrRespondentSelect');

  if (titleEl) {
    titleEl.textContent = sType === 'quiz'
      ? '🖨️ 1. พิมพ์กระดาษคำตอบแบบทดสอบ OMR (ตัวเลือก ก ข ค ง + มาร์ก 4 มุม)'
      : sType === 'satisfaction'
        ? '🖨️ 1. พิมพ์ใบแบบประเมินความพึงพอใจ OMR (ระดับ 5–1 ไม่ระบุชื่อ + มาร์ก 4 มุม)'
        : '🖨️ 1. พิมพ์ใบฝนคำตอบแบบ ZipGrade (ฝนเลขที่เพื่อน + มาร์ก 4 มุม)';
  }
  refWrap?.classList.toggle('hidden', sType !== 'who_is_it');
  refBtn?.classList.toggle('hidden', sType !== 'who_is_it');
  if (printSel) printSel.classList.toggle('hidden', sType === 'satisfaction');
  if (modeSel) modeSel.classList.toggle('hidden', sType === 'satisfaction');
  if (respSel) respSel.closest('div')?.classList.toggle('hidden', sType === 'satisfaction');

  renderOmrPrintPreview();
  populateOmrRespondentSelect();
}

// ==============================================================================
// PART 1: GENERATOR — พิมพ์ใบฝนคำตอบแบบ ZipGrade (SVG A4) + โพยเลขที่เพื่อน
// ==============================================================================
function buildOmrSheetSvg(options) {
  const {
    sessionTitle,
    classroom,
    student,        // null for blank sheet
    questions,      // activeQuestions.slice(0, 10)
    maxNo,
    maxSelect
  } = options;

  const sType = omrGetSessionType();
  const stNo = student ? (parseInt(student.no, 10) || 0) : 0;
  const stName = student ? formatFullName(student) : '';
  const tensDigit = stNo > 0 && stNo <= 59 ? Math.floor(stNo / 10) : -1;
  const onesDigit = stNo > 0 && stNo <= 59 ? (stNo % 10) : -1;

  const mHalf = OMR_M_SIZE / 2;
  const markers = [
    [OMR_M_LEFT, OMR_M_TOP],
    [OMR_M_RIGHT, OMR_M_TOP],
    [OMR_M_LEFT, OMR_M_BOTTOM],
    [OMR_M_RIGHT, OMR_M_BOTTOM]
  ];

  let svg = `<svg class="omr-svg-sheet" viewBox="0 0 ${OMR_VIEW_W} ${OMR_VIEW_H}" xmlns="http://www.w3.org/2000/svg">`;
  svg += `<rect x="0" y="0" width="${OMR_VIEW_W}" height="${OMR_VIEW_H}" fill="#ffffff"/>`;

  // 4 มาร์กสี่เหลี่ยมสีดำ 4 มุม (Fiducial Markers)
  markers.forEach(([mx, my]) => {
    svg += `<rect x="${mx - mHalf}" y="${my - mHalf}" width="${OMR_M_SIZE}" height="${OMR_M_SIZE}" fill="#000000"/>`;
  });

  // เส้นกรอบบางเชื่อมพื้นที่ด้านใน
  svg += `<rect x="102" y="102" width="796" height="1210" fill="none" stroke="#cbd5e1" stroke-width="1.5" rx="8"/>`;

  const sheetHeading = sType === 'quiz'
    ? 'กระดาษคำตอบแบบทดสอบ (OMR)'
    : sType === 'satisfaction'
      ? 'แบบประเมินความพึงพอใจ (OMR)'
      : 'ใบฝนคำตอบ "ใครเอ่ย" (OMR)';
  const defaultTitle = sType === 'quiz'
    ? 'แบบทดสอบออนไลน์'
    : sType === 'satisfaction'
      ? 'แบบประเมินความพึงพอใจ'
      : 'แบบสอบถามใครเอ่ย';

  if (sType === 'satisfaction') {
    // หัวกระดาษแบบประเมินความพึงพอใจ (ไม่ระบุชื่อ ไม่มีช่องเลขที่)
    svg += `<text x="500" y="142" text-anchor="middle" font-family="Prompt, sans-serif" font-size="25" font-weight="700" fill="#0f172a">${escapeHtml(sheetHeading)}</text>`;
    svg += `<text x="500" y="172" text-anchor="middle" font-family="Prompt, sans-serif" font-size="15" font-weight="600" fill="#334155">${escapeHtml(sessionTitle || defaultTitle)}</text>`;
    svg += `<text x="500" y="200" text-anchor="middle" font-family="Prompt, sans-serif" font-size="12.5" fill="#475569">แบบประเมินนี้ไม่ระบุชื่อผู้ตอบ • ฝนทึบเต็มวงด้วยดินสอ 2B หรือปากกาดำ</text>`;
    svg += `<line x1="112" y1="224" x2="888" y2="224" stroke="#94a3b8" stroke-width="1.5"/>`;
    svg += `<text x="120" y="248" font-family="Prompt, sans-serif" font-size="12" font-weight="600" fill="#475569">คำชี้แจง: ฝนวงกลมเลือกระดับความพึงพอใจ 1 ช่องต่อหัวข้อ (5 = มากที่สุด, 4 = มาก, 3 = ปานกลาง, 2 = น้อย, 1 = น้อยที่สุด)</text>`;
  } else {
    const ruleNoteText = sType === 'quiz'
      ? '(ฝนทึบเต็มวงด้วยดินสอ 2B หรือปากกาดำ • เลือกคำตอบที่ถูกที่สุด 1 ข้อ)'
      : `(ฝนทึบเต็มวงด้วยดินสอ 2B หรือปากกาดำ • เลือกได้สูงสุด ${maxSelect} คน/ข้อ)`;
    svg += `<text x="120" y="136" font-family="Prompt, sans-serif" font-size="24" font-weight="700" fill="#0f172a">${escapeHtml(sheetHeading)}</text>`;
    svg += `<text x="120" y="162" font-family="Prompt, sans-serif" font-size="14" font-weight="600" fill="#334155">${escapeHtml(sessionTitle || defaultTitle)} • ห้อง ${escapeHtml(classroom)}</text>`;
    svg += `<text x="120" y="190" font-family="Prompt, sans-serif" font-size="13.5" fill="#0f172a">ชื่อ-สกุล: ${stName ? escapeHtml(stName) : '........................................................'}</text>`;
    svg += `<text x="120" y="216" font-family="Prompt, sans-serif" font-size="13.5" fill="#0f172a">เลขที่: ${stNo > 0 ? escapeHtml(String(stNo)) : '........'}   <tspan fill="#475569" font-size="11.5">${escapeHtml(ruleNoteText)}</tspan></text>`;

    // กล่องฝนเลขที่ผู้ตอบ (หลักสิบ 0-5, หลักหน่วย 0-9)
    svg += `<rect x="524" y="114" width="358" height="98" fill="#f8fafc" stroke="#94a3b8" stroke-width="1.4" rx="6"/>`;
    svg += `<text x="536" y="132" font-family="Prompt, sans-serif" font-size="11.5" font-weight="700" fill="#1e293b">เลขที่ผู้ตอบ${student ? ' (ระบบฝนให้แล้ว)' : ' (ให้นักเรียนฝนเลขที่ตัวเอง)'}</text>`;
    svg += `<text x="536" y="${OMR_ID_TENS_Y + 4}" font-family="Prompt, sans-serif" font-size="11" font-weight="600" fill="#334155">หลักสิบ</text>`;
    svg += `<text x="536" y="${OMR_ID_ONES_Y + 4}" font-family="Prompt, sans-serif" font-size="11" font-weight="600" fill="#334155">หลักหน่วย</text>`;

    for (let d = 0; d <= 5; d++) {
      const cx = OMR_ID_X0 + d * OMR_ID_DX;
      const filled = tensDigit === d;
      svg += `<circle cx="${cx}" cy="${OMR_ID_TENS_Y}" r="${OMR_ID_R}" fill="${filled ? '#000000' : '#ffffff'}" stroke="#0f172a" stroke-width="1.6"/>`;
      svg += `<text x="${cx}" y="${OMR_ID_TENS_Y + 4}" text-anchor="middle" font-family="Prompt, sans-serif" font-size="10.5" font-weight="600" fill="${filled ? '#ffffff' : '#334155'}">${d}</text>`;
    }
    for (let d = 0; d <= 9; d++) {
      const cx = OMR_ID_X0 + d * OMR_ID_DX;
      const filled = onesDigit === d;
      svg += `<circle cx="${cx}" cy="${OMR_ID_ONES_Y}" r="${OMR_ID_R}" fill="${filled ? '#000000' : '#ffffff'}" stroke="#0f172a" stroke-width="1.6"/>`;
      svg += `<text x="${cx}" y="${OMR_ID_ONES_Y + 4}" text-anchor="middle" font-family="Prompt, sans-serif" font-size="10.5" font-weight="600" fill="${filled ? '#ffffff' : '#334155'}">${d}</text>`;
    }

    svg += `<line x1="112" y1="234" x2="888" y2="234" stroke="#94a3b8" stroke-width="1.5"/>`;
    const instrText = sType === 'quiz'
      ? 'คำชี้แจง: ฝนวงกลมเลือกคำตอบที่ถูกต้องที่สุดเพียง 1 ตัวเลือก (ก, ข, ค หรือ ง) ในแต่ละข้อ'
      : 'คำชี้แจง: ฝนวงกลมตรง "เลขที่เพื่อน" ที่ตรงกับคำถามในแต่ละข้อ (ดูเลขที่เพื่อนจากใบรายชื่อประจำห้อง • หากไม่มีไม่ต้องฝน)';
    svg += `<text x="120" y="254" font-family="Prompt, sans-serif" font-size="12" font-weight="600" fill="#475569">${escapeHtml(instrText)}</text>`;
  }

  // วาดข้อคำถามตามโหมด
  const qSlice = questions.slice(0, OMR_MAX_QUESTIONS);
  qSlice.forEach((qObj, qIdx) => {
    const yBase = OMR_Q_Y0 + qIdx * OMR_Q_DY;
    const titleText = String(qObj.title || `ข้อที่ ${qIdx + 1}`).slice(0, 86);

    if (qIdx % 2 === 1) {
      svg += `<rect x="108" y="${yBase - 22}" width="784" height="${OMR_Q_DY - 4}" fill="#f8fafc" rx="5"/>`;
    }
    svg += `<text x="118" y="${yBase - 4}" font-family="Prompt, sans-serif" font-size="13.5" font-weight="700" fill="#0f172a">${escapeHtml(titleText)}</text>`;

    if (sType === 'satisfaction') {
      if ((qObj.question_type || 'rating') === 'comment') {
        svg += `<line x1="126" y1="${yBase + 28}" x2="874" y2="${yBase + 28}" stroke="#94a3b8" stroke-width="1.2" stroke-dasharray="4 4"/>`;
        svg += `<line x1="126" y1="${yBase + 56}" x2="874" y2="${yBase + 56}" stroke="#94a3b8" stroke-width="1.2" stroke-dasharray="4 4"/>`;
      } else {
        OMR_SAT_LEVELS.forEach((lv, i) => {
          const cx = OMR_SAT_X0 + i * OMR_SAT_DX;
          const cy = yBase + 30;
          svg += `<circle cx="${cx}" cy="${cy}" r="${OMR_SAT_R}" fill="#ffffff" stroke="#0f172a" stroke-width="1.7"/>`;
          svg += `<text x="${cx}" y="${cy + 4.5}" text-anchor="middle" font-family="Prompt, sans-serif" font-size="12" font-weight="700" fill="#0f172a">${lv.label}</text>`;
          svg += `<text x="${cx + 22}" y="${cy + 4}" font-family="Prompt, sans-serif" font-size="11.5" fill="#475569">${lv.desc}</text>`;
        });
      }
    } else if (sType === 'quiz') {
      const opts = Array.isArray(qObj.options_json) ? qObj.options_json : [];
      OMR_QUIZ_KEYS.forEach((k, i) => {
        const cx = OMR_CHOICE_X0 + i * OMR_CHOICE_DX;
        const cy = yBase + 30;
        const optText = String(opts[i] || '').trim().slice(0, 14);
        svg += `<circle cx="${cx}" cy="${cy}" r="${OMR_CHOICE_R}" fill="#ffffff" stroke="#0f172a" stroke-width="1.7"/>`;
        svg += `<text x="${cx}" y="${cy + 4.5}" text-anchor="middle" font-family="Prompt, sans-serif" font-size="12.5" font-weight="700" fill="#0f172a">${k}</text>`;
        if (optText) {
          svg += `<text x="${cx + 20}" y="${cy + 4}" font-family="Prompt, sans-serif" font-size="10.5" fill="#475569">${escapeHtml(optText)}</text>`;
        }
      });
    } else {
      for (let num = 1; num <= maxNo; num++) {
        const col = (num - 1) % OMR_COLS;
        const row = Math.floor((num - 1) / OMR_COLS);
        const cx = OMR_COL_X0 + col * OMR_COL_DX;
        const cy = yBase + 24 + row * 32;
        svg += `<circle cx="${cx}" cy="${cy}" r="${OMR_BUBBLE_R}" fill="#ffffff" stroke="#0f172a" stroke-width="1.5"/>`;
        svg += `<text x="${cx}" y="${cy + 3.8}" text-anchor="middle" font-family="Prompt, sans-serif" font-size="9.5" font-weight="600" fill="#334155">${num}</text>`;
      }
    }
  });

  const footerNote = sType === 'quiz'
    ? 'ห้ามขีดเขียนหรือพับทับสี่เหลี่ยมสีดำทั้ง 4 มุม • ระบบ OMR แบบทดสอบออนไลน์'
    : sType === 'satisfaction'
      ? 'ห้ามขีดเขียนหรือพับทับสี่เหลี่ยมสีดำทั้ง 4 มุม • ระบบ OMR แบบประเมินความพึงพอใจ'
      : 'ห้ามขีดเขียนหรือพับทับสี่เหลี่ยมสีดำทั้ง 4 มุม • ระบบ OMR แบบสอบถามใครเอ่ย';
  svg += `<text x="500" y="1300" text-anchor="middle" font-family="Prompt, sans-serif" font-size="11" fill="#64748b">${escapeHtml(footerNote)}</text>`;
  svg += `</svg>`;
  return `<div class="omr-print-page">${svg}</div>`;
}

function buildPeerReferenceSheetHtml(classroom, roomStudents, sessionTitle) {
  const rowsHtml = roomStudents.map((s, idx) => {
    const no = parseInt(s.no, 10) || (idx + 1);
    const full = formatFullName(s);
    const nick = (s.nickname || '').trim();
    return `
      <div class="border border-slate-300 rounded-md px-2.5 py-1.5 flex items-center gap-2 text-xs">
        <span class="w-7 h-7 rounded-full bg-slate-900 text-white font-bold flex items-center justify-center shrink-0">${no}</span>
        <div class="min-w-0 leading-tight">
          <div class="font-semibold text-slate-900 truncate">${escapeHtml(full)}</div>
          ${nick ? `<div class="text-[11px] text-slate-500">ชื่อเล่น: ${escapeHtml(nick)}</div>` : ''}
        </div>
      </div>
    `;
  }).join('');

  return `
    <div class="omr-print-page omr-ref-page">
      <div style="padding: 12mm 14mm; font-family: 'Prompt', sans-serif; color: #0f172a;">
        <div style="text-align:center; margin-bottom: 10px; border-bottom: 2px solid #0f172a; padding-bottom: 8px;">
          <div style="font-size: 18pt; font-weight: 700;">📋 โพยเลขที่เพื่อนประจำห้อง ${escapeHtml(classroom)}</div>
          <div style="font-size: 11pt; color: #475569;">${escapeHtml(sessionTitle || 'แบบสอบถามใครเอ่ย')} • ใช้ดูเลขที่เพื่อนสำหรับฝนในใบคำตอบ OMR</div>
        </div>
        <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px;">
          ${rowsHtml}
        </div>
      </div>
    </div>
  `;
}

function renderOmrPrintPreview() {
  const previewEl = document.getElementById('omrPrintPreviewBox');
  const metaEl = document.getElementById('omrPrintMetaText');
  const room = document.getElementById('omrPrintRoomSelect')?.value || '';
  const mode = document.getElementById('omrPrintModeSelect')?.value || 'per_student';
  if (!previewEl) return;

  const sType = omrGetSessionType();
  const roomStudents = omrGetRoomStudents(room);
  const activeQuestions = dashboardCache?.activeQuestions || [];
  if (sType !== 'satisfaction' && (!room || roomStudents.length === 0)) {
    previewEl.innerHTML = '<div class="text-center text-xs text-slate-400 py-8">กรุณาเพิ่มหรือดึงรายชื่อนักเรียนเข้ารอบนี้ก่อนพิมพ์ใบฝน OMR</div>';
    if (metaEl) metaEl.textContent = '';
    return;
  }
  if (activeQuestions.length === 0) {
    previewEl.innerHTML = '<div class="text-center text-xs text-slate-400 py-8">ยังไม่มีคำถามที่เปิดใช้งานในรอบนี้</div>';
    if (metaEl) metaEl.textContent = '';
    return;
  }

  const maxNo = omrGetMaxNo(roomStudents);
  const maxSelect = dashboardCache?.settings?.max_select || 3;
  const curSType = dashboardCache?.settings?.session_type || 'who_is_it';
  const sessionTitle = dashboardCache?.settings?.title || (curSType === 'quiz' ? 'แบบทดสอบออนไลน์' : curSType === 'satisfaction' ? 'แบบประเมินความพึงพอใจ' : 'แบบสอบถามใครเอ่ย');
  const sampleStudent = mode === 'per_student' ? roomStudents[0] : null;
  const qUsed = Math.min(activeQuestions.length, OMR_MAX_QUESTIONS);

  if (metaEl) {
    const sheetCount = sType === 'satisfaction' ? 1 : (mode === 'per_student' ? roomStudents.length : 1);
    let warn = '';
    if (activeQuestions.length > OMR_MAX_QUESTIONS) {
      warn += ` (ใบ OMR รองรับสูงสุด ${OMR_MAX_QUESTIONS} ข้อแรก)`;
    }
    metaEl.textContent = sType === 'satisfaction'
      ? `แบบประเมินไม่ระบุชื่อ (ระดับ 5–1) • ${qUsed} ข้อ • เตรียมพิมพ์ 1 แผ่นต้นฉบับ${warn}`
      : sType === 'quiz'
        ? `แบบทดสอบ (ก ข ค ง) • ห้อง ${room} • ${qUsed} ข้อ • เตรียมพิมพ์ ${sheetCount} แผ่น${warn}`
        : `ห้อง ${room} • เลขที่ 1–${maxNo} • ${qUsed} ข้อ • เตรียมพิมพ์ ${sheetCount} แผ่น${warn}`;
  }

  previewEl.innerHTML = buildOmrSheetSvg({
    sessionTitle,
    classroom: room,
    student: sampleStudent,
    questions: activeQuestions,
    maxNo,
    maxSelect
  });
}

function printOmrSheets(includeRefOnly = false) {
  const room = document.getElementById('omrPrintRoomSelect')?.value || '';
  const mode = document.getElementById('omrPrintModeSelect')?.value || 'per_student';
  const includeRef = document.getElementById('omrIncludeRefCheck')?.checked;
  const roomStudents = omrGetRoomStudents(room);
  const activeQuestions = dashboardCache?.activeQuestions || [];

  const sType = omrGetSessionType();
  if (sType !== 'satisfaction' && (!room || roomStudents.length === 0)) {
    return showToast('กรุณาเลือกห้องเรียนที่มีรายชื่อนักเรียนก่อน', true);
  }
  if (!includeRefOnly && activeQuestions.length === 0) {
    return showToast('ยังไม่มีคำถามที่เปิดใช้งานในรอบนี้', true);
  }

  const maxNo = omrGetMaxNo(roomStudents);
  const maxSelect = dashboardCache?.settings?.max_select || 3;
  const defaultTitle = sType === 'quiz'
    ? 'แบบทดสอบออนไลน์'
    : sType === 'satisfaction'
      ? 'แบบประเมินความพึงพอใจ'
      : 'แบบสอบถามใครเอ่ย';
  const sessionTitle = dashboardCache?.settings?.title || defaultTitle;

  const pages = [];
  if (includeRefOnly) {
    if (sType !== 'who_is_it') {
      return showToast('โหมดนี้ไม่มีใบโพยเลขที่เพื่อนครับ', true);
    }
    pages.push(buildPeerReferenceSheetHtml(room, roomStudents, sessionTitle));
  } else {
    if (sType === 'who_is_it' && includeRef) {
      pages.push(buildPeerReferenceSheetHtml(room, roomStudents, sessionTitle));
    }
    if (sType === 'satisfaction') {
      pages.push(buildOmrSheetSvg({
        sessionTitle,
        classroom: '',
        student: null,
        questions: activeQuestions,
        maxNo,
        maxSelect
      }));
    } else if (mode === 'per_student') {
      roomStudents.forEach(st => {
        pages.push(buildOmrSheetSvg({
          sessionTitle,
          classroom: room,
          student: st,
          questions: activeQuestions,
          maxNo,
          maxSelect
        }));
      });
    } else {
      pages.push(buildOmrSheetSvg({
        sessionTitle,
        classroom: room,
        student: null,
        questions: activeQuestions,
        maxNo,
        maxSelect
      }));
    }
  }

  const printRoot = document.getElementById('topLevelOmrPrintRoot');
  if (!printRoot) return;
  printRoot.innerHTML = pages.join('');

  let pageStyle = document.getElementById('omrPortraitPageStyle');
  if (!pageStyle) {
    pageStyle = document.createElement('style');
    pageStyle.id = 'omrPortraitPageStyle';
    document.head.appendChild(pageStyle);
  }
  pageStyle.textContent = '@page { size: A4 portrait; margin: 0; }';

  const prevDocTitle = document.title;
  const pdfPrefix = sType === 'quiz'
    ? 'กระดาษคำตอบแบบทดสอบ'
    : sType === 'satisfaction'
      ? 'แบบประเมินความพึงพอใจ'
      : (includeRefOnly ? 'โพยเลขที่เพื่อน' : 'ใบฝนคำตอบใครเอ่ย');
  const roomSuffix = (sType !== 'satisfaction' && room) ? ` - ${room}` : '';
  document.title = `${pdfPrefix} - ${sessionTitle}${roomSuffix}`;

  document.body.classList.add('printing-omr');
  const cleanup = () => {
    document.body.classList.remove('printing-omr');
    if (pageStyle) pageStyle.textContent = '';
    printRoot.innerHTML = '';
    document.title = prevDocTitle;
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  setTimeout(() => window.print(), 100);
}

// ==============================================================================
// PART 2: CAMERA & PHOTO CAPTURE
// ==============================================================================
function playOmrBeep() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.14);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.15);
  } catch (_) {}
}

function toggleOmrAutoScan() {
  omrState.autoScan = !omrState.autoScan;
  omrState.stableFrames = 0;
  const btn = document.getElementById('omrAutoToggleBtn');
  if (btn) {
    btn.textContent = omrState.autoScan ? '⚡ ออโต้: เปิด' : '✋ ออโต้: ปิด';
    btn.className = omrState.autoScan
      ? 'px-3 py-1.5 rounded-full bg-emerald-500/90 text-white text-[11px] font-bold shadow-sm transition'
      : 'px-3 py-1.5 rounded-full bg-slate-600/90 text-white text-[11px] font-bold shadow-sm transition';
  }
}

async function startOmrCamera() {
  const video = document.getElementById('omrVideo');
  const wrap = document.getElementById('omrCameraWrap');
  const startBtn = document.getElementById('omrStartCamBtn');

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    return showToast('เบราว์เซอร์นี้ไม่รองรับการเปิดกล้องโดยตรง กรุณาใช้ปุ่ม "เลือกรูป / อัปโหลด" แทน', true);
  }

  try {
    stopOmrCamera();
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1920 },
        height: { ideal: 1080 }
      },
      audio: false
    });
    omrState.stream = stream;
    omrState.stableFrames = 0;
    omrState.lastLiveCorners = null;
    if (video) {
      video.srcObject = stream;
      await video.play();
    }
    wrap?.classList.remove('hidden');
    startBtn?.classList.add('hidden');
    wrap?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    startOmrLiveDetectionLoop();
  } catch (err) {
    showToast('เปิดกล้องไม่สำเร็จ: ' + (err.message || 'กรุณาอนุญาตสิทธิ์กล้อง หรือใช้ปุ่มอัปโหลดรูปแทน'), true);
  }
}

function stopOmrCamera() {
  if (omrState.scanTimer) {
    clearInterval(omrState.scanTimer);
    omrState.scanTimer = null;
  }
  omrState.stableFrames = 0;
  omrState.lastLiveCorners = null;
  if (omrState.stream) {
    omrState.stream.getTracks().forEach(t => t.stop());
    omrState.stream = null;
  }
  const video = document.getElementById('omrVideo');
  if (video) video.srcObject = null;
  const ov = document.getElementById('omrLiveOverlay');
  if (ov) {
    const octx = ov.getContext('2d');
    octx && octx.clearRect(0, 0, ov.width, ov.height);
  }
  document.getElementById('omrCameraWrap')?.classList.add('hidden');
  document.getElementById('omrStartCamBtn')?.classList.remove('hidden');
}

function validateOmrQuadGeometry(corners, w, h) {
  if (!corners || corners.length !== 4) return false;
  const [tl, tr, bl, br] = corners;
  if (tl.fallback || tr.fallback || bl.fallback || br.fallback) return false;

  const topW = Math.hypot(tr.x - tl.x, tr.y - tl.y);
  const botW = Math.hypot(br.x - bl.x, br.y - bl.y);
  const leftH = Math.hypot(bl.x - tl.x, bl.y - tl.y);
  const rightH = Math.hypot(br.x - tr.x, br.y - tr.y);

  const avgW = (topW + botW) / 2;
  const avgH = (leftH + rightH) / 2;
  const minDim = Math.min(w, h);
  if (avgW < minDim * 0.26 || avgH < minDim * 0.32) return false;
  if (Math.abs(topW - botW) / avgW > 0.35) return false;
  if (Math.abs(leftH - rightH) / avgH > 0.35) return false;

  // สัดส่วนกรอบ OMR จริงคือ 860 / 1274 ≈ 0.675 (ยอมรับมุมเอียงได้กว้างขึ้น 0.42 - 0.92)
  const aspect = avgW / avgH;
  if (aspect < 0.42 || aspect > 0.92) return false;
  return true;
}

function startOmrLiveDetectionLoop() {
  if (omrState.scanTimer) clearInterval(omrState.scanTimer);
  const video = document.getElementById('omrVideo');
  const overlay = document.getElementById('omrLiveOverlay');
  const statusPill = document.getElementById('omrLiveStatusPill');
  if (!omrState.liveWorkCanvas) omrState.liveWorkCanvas = document.createElement('canvas');

  omrState.scanTimer = setInterval(() => {
    if (!omrState.stream || !video || !video.videoWidth || !video.videoHeight) return;

    // ย่อภาพลงเหลือความกว้าง ~360px เพื่อตรวจจับ 4 มุมได้ไวบนมือถือ
    const targetW = 360;
    const scale = targetW / video.videoWidth;
    const targetH = Math.round(video.videoHeight * scale);
    const wc = omrState.liveWorkCanvas;
    if (wc.width !== targetW || wc.height !== targetH) {
      wc.width = targetW;
      wc.height = targetH;
    }
    const wctx = wc.getContext('2d', { willReadFrequently: true });
    wctx.drawImage(video, 0, 0, targetW, targetH);
    const imgData = wctx.getImageData(0, 0, targetW, targetH).data;
    const gray = new Uint8Array(targetW * targetH);
    for (let i = 0, p = 0; i < imgData.length; i += 4, p++) {
      gray[p] = (imgData[i] * 77 + imgData[i + 1] * 150 + imgData[i + 2] * 29) >> 8;
    }

    const corners = detectOmrFourCorners(gray, targetW, targetH);
    const valid = validateOmrQuadGeometry(corners, targetW, targetH);
    const foundCount = corners.filter(c => !c.fallback).length;

    // วาดกรอบสดลงบน overlay
    if (overlay) {
      if (overlay.width !== targetW || overlay.height !== targetH) {
        overlay.width = targetW;
        overlay.height = targetH;
      }
      const octx = overlay.getContext('2d');
      octx.clearRect(0, 0, targetW, targetH);

      if (valid) {
        octx.strokeStyle = omrState.stableFrames >= 2 ? '#10b981' : '#f59e0b';
        octx.lineWidth = 3;
        octx.beginPath();
        octx.moveTo(corners[0].x, corners[0].y);
        octx.lineTo(corners[1].x, corners[1].y);
        octx.lineTo(corners[3].x, corners[3].y);
        octx.lineTo(corners[2].x, corners[2].y);
        octx.closePath();
        octx.stroke();
      }
      corners.forEach(pt => {
        if (pt.fallback) return;
        octx.beginPath();
        octx.arc(pt.x, pt.y, 7, 0, Math.PI * 2);
        octx.fillStyle = valid ? 'rgba(16, 185, 129, 0.85)' : 'rgba(245, 158, 11, 0.85)';
        octx.fill();
        octx.strokeStyle = '#ffffff';
        octx.lineWidth = 2;
        octx.stroke();
      });
    }

    if (valid) {
      let isStill = false;
      if (omrState.lastLiveCorners) {
        const maxShift = Math.max(...corners.map((pt, idx) =>
          Math.hypot(pt.x - omrState.lastLiveCorners[idx].x, pt.y - omrState.lastLiveCorners[idx].y)
        ));
        isStill = maxShift < 12;
      }
      omrState.lastLiveCorners = corners;
      omrState.stableFrames = isStill ? omrState.stableFrames + 1 : 1;

      if (statusPill) {
        if (omrState.autoScan) {
          statusPill.textContent = `✅ พบครบ 4 มุม! ถือกล้องนิ่งไว้ (${Math.min(omrState.stableFrames, 4)}/4)`;
          statusPill.className = 'bg-emerald-600/90 text-white text-[11px] font-semibold px-3 py-1 rounded-full backdrop-blur-xs';
        } else {
          statusPill.textContent = '✅ พบครบ 4 มุมแล้ว กดปุ่มวงกลมด้านล่างเพื่อถ่าย';
          statusPill.className = 'bg-emerald-600/90 text-white text-[11px] font-semibold px-3 py-1 rounded-full backdrop-blur-xs';
        }
      }

      if (omrState.autoScan && omrState.stableFrames >= 4) {
        playOmrBeep();
        captureOmrFromCamera();
      }
    } else {
      omrState.stableFrames = 0;
      omrState.lastLiveCorners = null;
      if (statusPill) {
        statusPill.textContent = `🔍 พบ ${foundCount}/4 มุม • ขยับให้เห็นสี่เหลี่ยมดำครบ 4 มุม`;
        statusPill.className = 'bg-black/70 text-white text-[11px] font-semibold px-3 py-1 rounded-full backdrop-blur-xs';
      }
    }
  }, 180);
}

function captureOmrFromCamera() {
  const video = document.getElementById('omrVideo');
  if (!video || !video.videoWidth) {
    return showToast('กล้องยังไม่พร้อม กรุณารอสักครู่', true);
  }
  const maxDim = 1100;
  const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
  const w = Math.round(video.videoWidth * scale);
  const h = Math.round(video.videoHeight * scale);

  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d').drawImage(video, 0, 0, w, h);

  stopOmrCamera();
  processOmrCanvasImage(c);
}

function handleOmrPhotoUpload(event) {
  const file = event.target?.files?.[0];
  if (!file) return;
  const img = new Image();
  const url = URL.createObjectURL(file);
  img.onload = () => {
    URL.revokeObjectURL(url);
    const maxDim = 1100;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const w = Math.round(img.width * scale);
    const h = Math.round(img.height * scale);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    c.getContext('2d').drawImage(img, 0, 0, w, h);
    stopOmrCamera();
    processOmrCanvasImage(c);
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    showToast('ไม่สามารถอ่านไฟล์รูปภาพนี้ได้', true);
  };
  img.src = url;
  event.target.value = '';
}

// ==============================================================================
// PART 3: PURE-JS OMR ENGINE (4-Corner Detection + Homography + Bubble Reader)
// ==============================================================================
// สร้าง Integral Image สำหรับคำนวณค่าความสว่างเฉลี่ยเฉพาะจุด (สู้เงาและรอยยับได้ดี)
function buildIntegralImage(gray, w, h) {
  const stride = w + 1;
  const sat = new Int32Array(stride * (h + 1));
  for (let y = 1; y <= h; y++) {
    let rowSum = 0;
    const gOff = (y - 1) * w;
    const sOff = y * stride;
    const pOff = (y - 1) * stride;
    for (let x = 1; x <= w; x++) {
      rowSum += gray[gOff + x - 1];
      sat[sOff + x] = sat[pOff + x] + rowSum;
    }
  }
  return sat;
}

function getLocalMean(sat, w, h, x, y, halfWin) {
  const stride = w + 1;
  const x0 = Math.max(0, x - halfWin);
  const y0 = Math.max(0, y - halfWin);
  const x1 = Math.min(w, x + halfWin + 1);
  const y1 = Math.min(h, y + halfWin + 1);
  const area = (x1 - x0) * (y1 - y0);
  if (area <= 0) return 128;
  const sum = sat[y1 * stride + x1] - sat[y0 * stride + x1] - sat[y1 * stride + x0] + sat[y0 * stride + x0];
  return sum / area;
}

// ตรวจจับสี่เหลี่ยมมาร์กสีดำ 4 มุมจาก "ทั้งภาพ" รองรับทุกมุมเอียง ทุกองศา (0-360°)
function detectOmrFourCorners(gray, w, h) {
  const sat = buildIntegralImage(gray, w, h);
  const win = Math.max(12, Math.round(Math.min(w, h) * 0.045));
  const minArea = Math.max(20, Math.floor((w * h) * 0.0002));
  const maxArea = Math.floor((w * h) * 0.022);

  // สร้างแผนที่พิกเซลสีเข้มแบบ Adaptive Threshold
  const darkMask = new Uint8Array(w * h);
  for (let y = 2; y < h - 2; y++) {
    const off = y * w;
    for (let x = 2; x < w - 2; x++) {
      const localMean = getLocalMean(sat, w, h, x, y, win);
      const thresh = Math.max(38, Math.min(160, localMean * 0.68));
      if (gray[off + x] < thresh) darkMask[off + x] = 1;
    }
  }

  const visited = new Uint8Array(w * h);
  const stackX = new Int32Array(Math.min(w * h, 65536));
  const stackY = new Int32Array(Math.min(w * h, 65536));
  const candidates = [];

  for (let y = 3; y < h - 3; y += 2) {
    for (let x = 3; x < w - 3; x += 2) {
      const idx = y * w + x;
      if (!darkMask[idx] || visited[idx]) continue;

      let sp = 0;
      stackX[sp] = x;
      stackY[sp] = y;
      sp++;
      visited[idx] = 1;

      let area = 0, sumX = 0, sumY = 0;
      let minX = x, maxX = x, minY = y, maxY = y;
      let touchesBorder = false;

      while (sp > 0) {
        sp--;
        const cx = stackX[sp];
        const cy = stackY[sp];
        area++;
        sumX += cx;
        sumY += cy;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;
        if (cx <= 2 || cy <= 2 || cx >= w - 3 || cy >= h - 3) touchesBorder = true;
        if (area > maxArea * 1.4) break;

        if (cx > 0) {
          const nIdx = cy * w + (cx - 1);
          if (darkMask[nIdx] && !visited[nIdx] && sp < stackX.length - 1) {
            visited[nIdx] = 1; stackX[sp] = cx - 1; stackY[sp] = cy; sp++;
          }
        }
        if (cx < w - 1) {
          const nIdx = cy * w + (cx + 1);
          if (darkMask[nIdx] && !visited[nIdx] && sp < stackX.length - 1) {
            visited[nIdx] = 1; stackX[sp] = cx + 1; stackY[sp] = cy; sp++;
          }
        }
        if (cy > 0) {
          const nIdx = (cy - 1) * w + cx;
          if (darkMask[nIdx] && !visited[nIdx] && sp < stackX.length - 1) {
            visited[nIdx] = 1; stackX[sp] = cx; stackY[sp] = cy - 1; sp++;
          }
        }
        if (cy < h - 1) {
          const nIdx = (cy + 1) * w + cx;
          if (darkMask[nIdx] && !visited[nIdx] && sp < stackX.length - 1) {
            visited[nIdx] = 1; stackX[sp] = cx; stackY[sp] = cy + 1; sp++;
          }
        }
      }

      if (touchesBorder || area < minArea || area > maxArea) continue;
      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      const ratio = bw / bh;
      if (ratio < 0.48 || ratio > 2.1) continue;
      const fill = area / (bw * bh);
      if (fill < 0.50) continue;

      // เช็กขอบขาวรอบๆ กล่องดำ (Quiet zone)
      const pad = Math.max(4, Math.round(Math.max(bw, bh) * 0.4));
      let ringSum = 0, ringCnt = 0;
      const rx0 = Math.max(0, minX - pad);
      const rx1 = Math.min(w - 1, maxX + pad);
      const ry0 = Math.max(0, minY - pad);
      const ry1 = Math.min(h - 1, maxY + pad);
      for (let rx = rx0; rx <= rx1; rx += 3) {
        ringSum += gray[ry0 * w + rx] + gray[ry1 * w + rx];
        ringCnt += 2;
      }
      for (let ry = ry0; ry <= ry1; ry += 3) {
        ringSum += gray[ry * w + rx0] + gray[ry * w + rx1];
        ringCnt += 2;
      }
      const ringBright = ringCnt ? ringSum / ringCnt : 128;
      const gx = sumX / area;
      const gy = sumY / area;
      const centerDark = gray[Math.round(gy) * w + Math.round(gx)];
      const contrast = ringBright - centerDark;
      if (contrast < 32) continue;

      const squareness = 1 - Math.min(1, Math.abs(1 - ratio));
      const score = fill * 40 + squareness * 30 + (contrast / 255) * 45;
      candidates.push({ x: gx, y: gy, area, score });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const top = candidates.slice(0, 14);

  // ค้นหากลุ่ม 4 จุดที่ประกอบกันเป็นสี่เหลี่ยมใบ OMR ที่ดีที่สุด (รองรับทุกองศา)
  let bestQuad = null;
  let bestQuadScore = -1e9;
  const targetAspect = OMR_FRAME_W / OMR_FRAME_H; // ~0.675

  if (top.length >= 4) {
    const n = top.length;
    for (let i = 0; i < n - 3; i++) {
      for (let j = i + 1; j < n - 2; j++) {
        for (let k = j + 1; k < n - 1; k++) {
          for (let l = k + 1; l < n; l++) {
            const pts = [top[i], top[j], top[k], top[l]];
            // เรียง 4 จุดตามเข็มนาฬิการอบจุดศูนย์กลาง
            const mx = (pts[0].x + pts[1].x + pts[2].x + pts[3].x) / 4;
            const my = (pts[0].y + pts[1].y + pts[2].y + pts[3].y) / 4;
            pts.sort((a, b) => Math.atan2(a.y - my, a.x - mx) - Math.atan2(b.y - my, b.x - mx));

            // ตรวจความนูน (Convex) และความยาวด้านทั้ง 4
            const d01 = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
            const d12 = Math.hypot(pts[2].x - pts[1].x, pts[2].y - pts[1].y);
            const d23 = Math.hypot(pts[3].x - pts[2].x, pts[3].y - pts[2].y);
            const d30 = Math.hypot(pts[0].x - pts[3].x, pts[0].y - pts[3].y);

            const minSide = Math.min(d01, d12, d23, d30);
            if (minSide < Math.min(w, h) * 0.22) continue;

            // เช็กพื้นที่สี่เหลี่ยม (Shoelace)
            const quadArea = 0.5 * Math.abs(
              pts[0].x * pts[1].y - pts[1].x * pts[0].y +
              pts[1].x * pts[2].y - pts[2].x * pts[1].y +
              pts[2].x * pts[3].y - pts[3].x * pts[2].y +
              pts[3].x * pts[0].y - pts[0].x * pts[3].y
            );
            if (quadArea < w * h * 0.08) continue;

            const avgA = (d01 + d23) / 2;
            const avgB = (d12 + d30) / 2;
            const symA = Math.abs(d01 - d23) / Math.max(1, avgA);
            const symB = Math.abs(d12 - d30) / Math.max(1, avgB);
            if (symA > 0.35 || symB > 0.35) continue;

            // สัดส่วนด้านสั้น / ด้านยาว ต้องใกล้เคียง 0.675 (ยอมรับความเอียง Perspective 0.42 - 0.92)
            const shortSide = Math.min(avgA, avgB);
            const longSide = Math.max(avgA, avgB);
            const aspect = shortSide / Math.max(1, longSide);
            if (aspect < 0.42 || aspect > 0.92) continue;

            // ขนาดมาร์กทั้ง 4 ควรใกล้เคียงกัน (ไม่ควรต่างกันเกิน 4 เท่า)
            const areas = pts.map(p => p.area);
            if (Math.max(...areas) / Math.max(1, Math.min(...areas)) > 4.5) continue;

            const aspectErr = Math.abs(aspect - targetAspect);
            const markerSum = pts[0].score + pts[1].score + pts[2].score + pts[3].score;
            const qScore = markerSum + (quadArea / (w * h)) * 90 - aspectErr * 140 - (symA + symB) * 60;

            if (qScore > bestQuadScore) {
              bestQuadScore = qScore;
              bestQuad = pts;
            }
          }
        }
      }
    }
  }

  if (bestQuad) {
    // หาว่าคู่ด้านไหนเป็น "ด้านสั้น" (หัว-ท้าย) และคู่ไหนเป็น "ด้านยาว" (ซ้าย-ขวา)
    const d01 = Math.hypot(bestQuad[1].x - bestQuad[0].x, bestQuad[1].y - bestQuad[0].y);
    const d12 = Math.hypot(bestQuad[2].x - bestQuad[1].x, bestQuad[2].y - bestQuad[1].y);
    const d23 = Math.hypot(bestQuad[3].x - bestQuad[2].x, bestQuad[3].y - bestQuad[2].y);
    const d30 = Math.hypot(bestQuad[0].x - bestQuad[3].x, bestQuad[0].y - bestQuad[3].y);

    // 2 ทิศทางที่เป็นไปได้ (ตั้งตรง vs กลับหัว 180°) โดยให้ [TL, TR, BL, BR]
    let optA, optB;
    if ((d01 + d23) <= (d12 + d30)) {
      // p0-p1 และ p2-p3 เป็นด้านสั้น
      optA = [bestQuad[0], bestQuad[1], bestQuad[3], bestQuad[2]];
      optB = [bestQuad[2], bestQuad[3], bestQuad[1], bestQuad[0]];
    } else {
      // p1-p2 และ p3-p0 เป็นด้านสั้น
      optA = [bestQuad[1], bestQuad[2], bestQuad[0], bestQuad[3]];
      optB = [bestQuad[3], bestQuad[0], bestQuad[2], bestQuad[1]];
    }

    // ตรวจทิศทางหัวกระดาษอัตโนมัติ (หัวกระดาษจะมีข้อความ+กล่องเลขที่ผู้ตอบเข้มกว่าขอบล่างที่ว่างเปล่า)
    const scoreOrientation = (quad) => {
      const H = computeHomography(quad);
      let topInk = 0, botInk = 0;
      for (let ui = 0; ui < 10; ui++) {
        const u = 0.1 + ui * 0.085;
        for (let vi = 0; vi < 3; vi++) {
          const ptTop = projectPoint(H, u, 0.04 + vi * 0.032);
          const tx = Math.round(ptTop.x), ty = Math.round(ptTop.y);
          if (tx >= 0 && tx < w && ty >= 0 && ty < h) topInk += (255 - gray[ty * w + tx]);

          const ptBot = projectPoint(H, u, 0.945 + vi * 0.015);
          const bx = Math.round(ptBot.x), by = Math.round(ptBot.y);
          if (bx >= 0 && bx < w && by >= 0 && by < h) botInk += (255 - gray[by * w + bx]);
        }
      }
      return topInk - botInk;
    };

    const chosen = scoreOrientation(optA) >= scoreOrientation(optB) ? optA : optB;
    return chosen.map(p => ({ x: p.x, y: p.y }));
  }

  // Fallback กรณีเห็นไม่ครบ 4 มุม: คืนจุดมุมเริ่มต้นให้ลากปรับเองได้
  return [
    { x: w * 0.08, y: h * 0.06, fallback: true },
    { x: w * 0.92, y: h * 0.06, fallback: true },
    { x: w * 0.08, y: h * 0.94, fallback: true },
    { x: w * 0.92, y: h * 0.94, fallback: true }
  ];
}

// แก้สมการ Homography 3x3 จากจุด (u,v) -> (x,y)
function computeHomography(corners) {
  // corners = [TL(0,0), TR(1,0), BL(0,1), BR(1,1)]
  const src = [[0, 0], [1, 0], [0, 1], [1, 1]];
  const dst = corners.map(c => [c.x, c.y]);

  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const [u, v] = src[i];
    const [x, y] = dst[i];
    A.push([u, v, 1, 0, 0, 0, -x * u, -x * v]);
    b.push(x);
    A.push([0, 0, 0, u, v, 1, -y * u, -y * v]);
    b.push(y);
  }

  // Gaussian elimination with partial pivoting
  const n = 8;
  for (let i = 0; i < n; i++) {
    let maxRow = i;
    for (let r = i + 1; r < n; r++) {
      if (Math.abs(A[r][i]) > Math.abs(A[maxRow][i])) maxRow = r;
    }
    [A[i], A[maxRow]] = [A[maxRow], A[i]];
    [b[i], b[maxRow]] = [b[maxRow], b[i]];

    const pivot = A[i][i] || 1e-12;
    for (let c = i; c < n; c++) A[i][c] /= pivot;
    b[i] /= pivot;

    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const factor = A[r][i];
      for (let c = i; c < n; c++) A[r][c] -= factor * A[i][c];
      b[r] -= factor * b[i];
    }
  }
  return [b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], 1];
}

function projectPoint(H, u, v) {
  const denom = H[6] * u + H[7] * v + H[8];
  return {
    x: (H[0] * u + H[1] * v + H[2]) / denom,
    y: (H[3] * u + H[4] * v + H[5]) / denom
  };
}

function measureBubbleFillScore(gray, w, h, cx, cy, pxRadius) {
  const rInner = Math.max(2, pxRadius * 0.58);
  const rRingIn = Math.max(rInner + 2, pxRadius * 1.18);
  const rRingOut = Math.max(rRingIn + 2, pxRadius * 1.55);

  const ix = Math.round(cx);
  const iy = Math.round(cy);
  const bound = Math.ceil(rRingOut);

  let inSum = 0, inCnt = 0;
  let bgSum = 0, bgCnt = 0;

  for (let dy = -bound; dy <= bound; dy++) {
    const py = iy + dy;
    if (py < 0 || py >= h) continue;
    const rowOff = py * w;
    for (let dx = -bound; dx <= bound; dx++) {
      const px = ix + dx;
      if (px < 0 || px >= w) continue;
      const d = Math.hypot(dx, dy);
      if (d <= rInner) {
        inSum += gray[rowOff + px];
        inCnt++;
      } else if (d >= rRingIn && d <= rRingOut) {
        bgSum += gray[rowOff + px];
        bgCnt++;
      }
    }
  }

  if (!inCnt) return 0;
  const innerGray = inSum / inCnt;
  const bgGray = bgCnt ? (bgSum / bgCnt) : 230;
  // ยิ่งฝนเข้ม innerGray ยิ่งต่ำ -> (bgGray - innerGray) ยิ่งสูง
  return bgGray - innerGray;
}

function processOmrCanvasImage(srcCanvas) {
  omrState.imageCanvas = srcCanvas;
  omrState.hasImage = true;

  const ctx = srcCanvas.getContext('2d');
  const { width: w, height: h } = srcCanvas;
  const imgData = ctx.getImageData(0, 0, w, h).data;
  const gray = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < imgData.length; i += 4, p++) {
    gray[p] = (imgData[i] * 77 + imgData[i + 1] * 150 + imgData[i + 2] * 29) >> 8;
  }

  omrState.gray = gray;
  omrState.corners = detectOmrFourCorners(gray, w, h);

  document.getElementById('omrResultSection')?.classList.remove('hidden');
  evaluateOmrFromCurrentCorners();
}

// ปรับแก้พิกัดเฉพาะแถวสำหรับกระดาษที่โค้งหรืองอ/ยับ (Local Row-Snap)
function refineRowOffset(gray, w, h, H, samplePointsUV, pxR) {
  const maxShift = Math.max(2, Math.min(12, Math.round(pxR * 0.65)));
  const step = Math.max(1, Math.round(maxShift / 3));
  let bestDx = 0, bestDy = 0, bestScore = -1e9;

  // เลือกจุดตัวอย่างไม่เกิน 10 วงต่อแถวเพื่อให้คำนวณไว
  const stride = Math.max(1, Math.floor(samplePointsUV.length / 10));
  const basePts = [];
  for (let i = 0; i < samplePointsUV.length; i += stride) {
    basePts.push(projectPoint(H, samplePointsUV[i].u, samplePointsUV[i].v));
  }

  const rRing = Math.max(2, pxR * 0.98);
  const rOut = Math.max(rRing + 2, pxR * 1.45);
  const angles = [0, 0.785, 1.57, 2.356, 3.14, 3.927, 4.712, 5.498];

  for (let dy = -maxShift; dy <= maxShift; dy += step) {
    for (let dx = -maxShift; dx <= maxShift; dx += step) {
      let score = 0;
      for (let i = 0; i < basePts.length; i++) {
        const cx = basePts[i].x + dx;
        const cy = basePts[i].y + dy;
        let ringDark = 0, outBright = 0;
        for (let a = 0; a < angles.length; a++) {
          const cosA = Math.cos(angles[a]);
          const sinA = Math.sin(angles[a]);
          const rx = Math.round(cx + cosA * rRing);
          const ry = Math.round(cy + sinA * rRing);
          const ox = Math.round(cx + cosA * rOut);
          const oy = Math.round(cy + sinA * rOut);
          if (rx >= 0 && rx < w && ry >= 0 && ry < h) ringDark += gray[ry * w + rx];
          if (ox >= 0 && ox < w && oy >= 0 && oy < h) outBright += gray[oy * w + ox];
        }
        // ขอบวงกลมควรเข้มกว่าพื้นที่ขาวรอบนอก
        score += (outBright - ringDark);
      }
      // ให้น้ำหนักเล็กน้อยกับระยะใกล้พิกัดเดิมเพื่อไม่ให้กระโดดข้ามช่อง
      score -= (dx * dx + dy * dy) * 2.5;
      if (score > bestScore) {
        bestScore = score;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }
  return { dx: bestDx, dy: bestDy };
}

function flipOmrCorners180() {
  if (!omrState.corners || omrState.corners.length !== 4) return;
  const [tl, tr, bl, br] = omrState.corners;
  omrState.corners = [br, bl, tr, tl];
  evaluateOmrFromCurrentCorners();
  showToast('หมุนกรอบกระดาษ 180° และอ่านคำตอบใหม่แล้ว');
}

function evaluateOmrFromCurrentCorners() {
  if (!omrState.hasImage || !omrState.corners || !omrState.imageCanvas) return;

  const w = omrState.imageCanvas.width;
  const h = omrState.imageCanvas.height;
  const gray = omrState.gray;
  const H = computeHomography(omrState.corners);

  const topW = Math.hypot(omrState.corners[1].x - omrState.corners[0].x, omrState.corners[1].y - omrState.corners[0].y);
  const pxScale = topW / OMR_FRAME_W;
  const bubblePxR = Math.max(3, OMR_BUBBLE_R * pxScale);
  const idPxR = Math.max(3, OMR_ID_R * pxScale);
  const thresh = omrState.sensitivity;

  const overlay = [];

  // 1. อ่านเลขที่ผู้ตอบ (หลักสิบ 0..5, หลักหน่วย 0..9) พร้อมปรับพิกัดเฉพาะแถว
  const tensUV = [];
  for (let d = 0; d <= 5; d++) tensUV.push(omrNorm(OMR_ID_X0 + d * OMR_ID_DX, OMR_ID_TENS_Y));
  const tensOff = refineRowOffset(gray, w, h, H, tensUV, idPxR);

  let bestTens = -1, bestTensScore = thresh;
  for (let d = 0; d <= 5; d++) {
    const pt = projectPoint(H, tensUV[d].u, tensUV[d].v);
    const px = pt.x + tensOff.dx;
    const py = pt.y + tensOff.dy;
    const sc = measureBubbleFillScore(gray, w, h, px, py, idPxR);
    overlay.push({ x: px, y: py, r: idPxR, filled: false, isId: true, digit: d, row: 'tens', score: sc });
    if (sc > bestTensScore) {
      bestTensScore = sc;
      bestTens = d;
    }
  }

  const onesUV = [];
  for (let d = 0; d <= 9; d++) onesUV.push(omrNorm(OMR_ID_X0 + d * OMR_ID_DX, OMR_ID_ONES_Y));
  const onesOff = refineRowOffset(gray, w, h, H, onesUV, idPxR);

  let bestOnes = -1, bestOnesScore = thresh;
  for (let d = 0; d <= 9; d++) {
    const pt = projectPoint(H, onesUV[d].u, onesUV[d].v);
    const px = pt.x + onesOff.dx;
    const py = pt.y + onesOff.dy;
    const sc = measureBubbleFillScore(gray, w, h, px, py, idPxR);
    overlay.push({ x: px, y: py, r: idPxR, filled: false, isId: true, digit: d, row: 'ones', score: sc });
    if (sc > bestOnesScore) {
      bestOnesScore = sc;
      bestOnes = d;
    }
  }

  overlay.forEach(o => {
    if (o.isId && o.row === 'tens' && o.digit === bestTens) o.filled = true;
    if (o.isId && o.row === 'ones' && o.digit === bestOnes) o.filled = true;
  });

  if (bestTens >= 0 && bestOnes >= 0) {
    omrState.detectedRespondentNo = bestTens * 10 + bestOnes;
  } else if (bestOnes >= 0) {
    omrState.detectedRespondentNo = bestOnes;
  } else {
    omrState.detectedRespondentNo = null;
  }

  // 2. อ่านคำตอบแต่ละข้อตามประเภทของรอบ
  const sType = omrGetSessionType();
  const room = document.getElementById('omrScanRoomSelect')?.value || omrState.room || '';
  omrState.room = room;
  const roomStudents = omrGetRoomStudents(room);
  const maxNo = omrGetMaxNo(roomStudents);
  const activeQuestions = (dashboardCache?.activeQuestions || []).slice(0, OMR_MAX_QUESTIONS);

  if (sType === 'satisfaction') {
    omrState.detectedRespondentNo = null;
  }

  const detectedAnswers = activeQuestions.map((qObj, qIdx) => {
    const yBase = OMR_Q_Y0 + qIdx * OMR_Q_DY;

    if (sType === 'satisfaction') {
      if ((qObj.question_type || 'rating') === 'comment') return '';
      const satPxR = Math.max(3, OMR_SAT_R * pxScale);
      const rowUVs = OMR_SAT_LEVELS.map((_, i) => omrNorm(OMR_SAT_X0 + i * OMR_SAT_DX, yBase + 30));
      const rowOff = refineRowOffset(gray, w, h, H, rowUVs, satPxR);
      let bestVal = '', bestSc = thresh;
      const pts = [];
      for (let i = 0; i < rowUVs.length; i++) {
        const pt = projectPoint(H, rowUVs[i].u, rowUVs[i].v);
        const px = pt.x + rowOff.dx;
        const py = pt.y + rowOff.dy;
        const sc = measureBubbleFillScore(gray, w, h, px, py, satPxR);
        pts.push({ x: px, y: py, r: satPxR, val: OMR_SAT_LEVELS[i].val, sc });
        if (sc > bestSc) {
          bestSc = sc;
          bestVal = OMR_SAT_LEVELS[i].val;
        }
      }
      pts.forEach(p => overlay.push({ x: p.x, y: p.y, r: p.r, filled: p.val === bestVal && bestVal !== '' }));
      return bestVal;
    }

    if (sType === 'quiz') {
      const chPxR = Math.max(3, OMR_CHOICE_R * pxScale);
      const rowUVs = OMR_QUIZ_KEYS.map((_, i) => omrNorm(OMR_CHOICE_X0 + i * OMR_CHOICE_DX, yBase + 30));
      const rowOff = refineRowOffset(gray, w, h, H, rowUVs, chPxR);
      let bestKey = '', bestSc = thresh;
      const pts = [];
      for (let i = 0; i < rowUVs.length; i++) {
        const pt = projectPoint(H, rowUVs[i].u, rowUVs[i].v);
        const px = pt.x + rowOff.dx;
        const py = pt.y + rowOff.dy;
        const sc = measureBubbleFillScore(gray, w, h, px, py, chPxR);
        pts.push({ x: px, y: py, r: chPxR, key: OMR_QUIZ_KEYS[i], sc });
        if (sc > bestSc) {
          bestSc = sc;
          bestKey = OMR_QUIZ_KEYS[i];
        }
      }
      pts.forEach(p => overlay.push({ x: p.x, y: p.y, r: p.r, filled: p.key === bestKey && bestKey !== '' }));
      return bestKey;
    }

    const picks = [];
    const numSubRows = Math.ceil(maxNo / OMR_COLS);
    for (let sr = 0; sr < numSubRows; sr++) {
      const startNum = sr * OMR_COLS + 1;
      const endNum = Math.min(maxNo, (sr + 1) * OMR_COLS);
      const rowUVs = [];
      for (let num = startNum; num <= endNum; num++) {
        const col = (num - 1) % OMR_COLS;
        rowUVs.push(omrNorm(OMR_COL_X0 + col * OMR_COL_DX, yBase + 24 + sr * 32));
      }
      const rowOff = refineRowOffset(gray, w, h, H, rowUVs, bubblePxR);

      for (let i = 0; i < rowUVs.length; i++) {
        const num = startNum + i;
        const pt = projectPoint(H, rowUVs[i].u, rowUVs[i].v);
        const px = pt.x + rowOff.dx;
        const py = pt.y + rowOff.dy;
        const sc = measureBubbleFillScore(gray, w, h, px, py, bubblePxR);
        const isFilled = sc >= thresh;
        overlay.push({ x: px, y: py, r: bubblePxR, filled: isFilled });
        if (isFilled) picks.push({ num, score: sc });
      }
    }
    return picks.sort((a, b) => a.num - b.num).map(p => p.num);
  });

  omrState.detectedAnswers = detectedAnswers;
  omrState.overlayBubbles = overlay;

  drawOmrPreviewCanvas();
  populateOmrRespondentSelect(omrState.detectedRespondentNo);
  renderOmrReviewCards();
}

function drawOmrPreviewCanvas() {
  const canvas = document.getElementById('omrPreviewCanvas');
  if (!canvas || !omrState.imageCanvas) return;
  const src = omrState.imageCanvas;
  canvas.width = src.width;
  canvas.height = src.height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(src, 0, 0);

  // วาดกรอบ 4 มุม
  const c = omrState.corners;
  if (c && c.length === 4) {
    ctx.save();
    ctx.strokeStyle = '#06b6d4';
    ctx.lineWidth = Math.max(2, src.width * 0.003);
    ctx.beginPath();
    ctx.moveTo(c[0].x, c[0].y);
    ctx.lineTo(c[1].x, c[1].y);
    ctx.lineTo(c[3].x, c[3].y);
    ctx.lineTo(c[2].x, c[2].y);
    ctx.closePath();
    ctx.stroke();

    // วาดวงกลมที่ตรวจพบ
    omrState.overlayBubbles.forEach(b => {
      ctx.beginPath();
      ctx.arc(b.x, b.y, Math.max(3, b.r * 0.9), 0, Math.PI * 2);
      if (b.filled) {
        ctx.fillStyle = 'rgba(16, 185, 129, 0.45)';
        ctx.fill();
        ctx.strokeStyle = '#059669';
        ctx.lineWidth = Math.max(2, src.width * 0.0025);
        ctx.stroke();
      } else {
        ctx.strokeStyle = 'rgba(59, 130, 246, 0.35)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    });

    // วาดจุดจับลากปรับ 4 มุม
    const labels = ['TL', 'TR', 'BL', 'BR'];
    const handleR = Math.max(12, src.width * 0.018);
    c.forEach((pt, i) => {
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, handleR, 0, Math.PI * 2);
      ctx.fillStyle = omrState.draggingCornerIdx === i ? '#f59e0b' : 'rgba(239, 68, 68, 0.85)';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = `bold ${Math.round(handleR * 0.85)}px Prompt, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(labels[i], pt.x, pt.y);
    });
    ctx.restore();
  }
}

function initOmrCanvasDragEvents() {
  const canvas = document.getElementById('omrPreviewCanvas');
  if (!canvas || canvas.dataset.dragBound) return;
  canvas.dataset.dragBound = '1';

  const getPos = (e) => {
    const rect = canvas.getBoundingClientRect();
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;
    return {
      x: (clientX - rect.left) * (canvas.width / rect.width),
      y: (clientY - rect.top) * (canvas.height / rect.height)
    };
  };

  const onDown = (e) => {
    if (!omrState.corners) return;
    const pos = getPos(e);
    const hitR = Math.max(28, canvas.width * 0.045);
    let found = -1;
    let bestD = hitR;
    omrState.corners.forEach((pt, idx) => {
      const d = Math.hypot(pt.x - pos.x, pt.y - pos.y);
      if (d < bestD) { bestD = d; found = idx; }
    });
    if (found !== -1) {
      omrState.draggingCornerIdx = found;
      e.preventDefault();
      drawOmrPreviewCanvas();
    }
  };

  const onMove = (e) => {
    if (omrState.draggingCornerIdx === -1) return;
    e.preventDefault();
    const pos = getPos(e);
    omrState.corners[omrState.draggingCornerIdx] = {
      x: Math.max(0, Math.min(canvas.width, pos.x)),
      y: Math.max(0, Math.min(canvas.height, pos.y))
    };
    drawOmrPreviewCanvas();
  };

  const onUp = () => {
    if (omrState.draggingCornerIdx === -1) return;
    omrState.draggingCornerIdx = -1;
    evaluateOmrFromCurrentCorners();
  };

  canvas.addEventListener('mousedown', onDown);
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
  canvas.addEventListener('touchstart', onDown, { passive: false });
  window.addEventListener('touchmove', onMove, { passive: false });
  window.addEventListener('touchend', onUp);
}

function updateOmrSensitivity(val) {
  omrState.sensitivity = Number(val) || 36;
  const lbl = document.getElementById('omrSensLabel');
  if (lbl) lbl.textContent = String(omrState.sensitivity);
  if (omrState.hasImage) evaluateOmrFromCurrentCorners();
}

// ==============================================================================
// PART 4: REVIEW & SAVE TO SUPABASE
// ==============================================================================
function populateOmrRespondentSelect(detectedNo = null) {
  const sel = document.getElementById('omrRespondentSelect');
  const badge = document.getElementById('omrDetectedIdBadge');
  if (!sel) return;
  const room = document.getElementById('omrScanRoomSelect')?.value || omrState.room || '';
  const roomStudents = omrGetRoomStudents(room);

  sel.innerHTML = '<option value="">-- เลือกชื่อนักเรียนเจ้าของใบฝน --</option>' +
    roomStudents.map((s, idx) => {
      const no = parseInt(s.no, 10) || (idx + 1);
      return `<option value="${s.id}">เลขที่ ${no} • ${escapeHtml(formatFullName(s))}${s.nickname ? ` (${escapeHtml(s.nickname)})` : ''}</option>`;
    }).join('');

  if (detectedNo !== null && detectedNo > 0) {
    const match = roomStudents.find((s, idx) => (parseInt(s.no, 10) || (idx + 1)) === detectedNo);
    if (match) {
      sel.value = String(match.id);
      if (badge) badge.textContent = `ตรวจพบเลขที่ ${detectedNo} ✓`;
    } else if (badge) {
      badge.textContent = `อ่านได้เลขที่ ${detectedNo} (ไม่พบในห้องนี้ กรุณาเลือกเอง)`;
    }
  } else if (badge) {
    badge.textContent = omrState.hasImage ? 'ยังไม่พบช่องฝนเลขที่ผู้ตอบ (เลือกเองได้)' : '';
  }
}

function omrSetSingleAnswer(qIdx, val) {
  omrState.detectedAnswers[qIdx] = String(val);
  renderOmrReviewCards();
}

function renderOmrReviewCards() {
  const box = document.getElementById('omrReviewList');
  if (!box) return;
  const sType = omrGetSessionType();
  const room = document.getElementById('omrScanRoomSelect')?.value || omrState.room || '';
  const roomStudents = omrGetRoomStudents(room);
  const activeQuestions = (dashboardCache?.activeQuestions || []).slice(0, OMR_MAX_QUESTIONS);

  if (sType === 'satisfaction') {
    box.innerHTML = activeQuestions.map((qObj, qIdx) => {
      const val = typeof omrState.detectedAnswers[qIdx] === 'string' ? omrState.detectedAnswers[qIdx] : '';
      if ((qObj.question_type || 'rating') === 'comment') {
        return `
          <div class="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/40 space-y-1.5">
            <div class="text-xs font-bold text-slate-800 dark:text-slate-100">${escapeHtml(qObj.title)}</div>
            <input type="text" value="${escapeHtml(val)}" oninput="omrState.detectedAnswers[${qIdx}] = this.value"
              placeholder="พิมพ์ข้อเสนอแนะจากกระดาษ (ถ้ามี)..."
              class="w-full rounded-lg border border-slate-300 dark:border-slate-600 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-800" />
          </div>
        `;
      }
      const btns = OMR_SAT_LEVELS.map(lv => `
        <button type="button" onclick="omrSetSingleAnswer(${qIdx}, '${lv.val}')"
          class="px-2.5 py-1 rounded-lg text-xs font-bold border transition ${val === lv.val ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-600'}">
          ${lv.label} (${lv.desc})
        </button>
      `).join('');
      return `
        <div class="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/40 space-y-2">
          <div class="flex items-center justify-between gap-2">
            <div class="text-xs font-bold text-slate-800 dark:text-slate-100">${escapeHtml(qObj.title)}</div>
            <span class="text-[11px] font-bold text-indigo-600">${val ? `ให้ ${val} คะแนน` : 'ยังไม่ฝน'}</span>
          </div>
          <div class="flex flex-wrap gap-1.5">${btns}</div>
        </div>
      `;
    }).join('');
    return;
  }

  if (sType === 'quiz') {
    let totalScore = 0, maxScore = 0;
    const cardsHtml = activeQuestions.map((qObj, qIdx) => {
      const val = typeof omrState.detectedAnswers[qIdx] === 'string' ? omrState.detectedAnswers[qIdx] : '';
      const corr = String(qObj.correct_answer || '').trim();
      const pts = Number(qObj.points) || 1;
      maxScore += pts;
      const isRight = corr && val === corr;
      if (isRight) totalScore += pts;

      const btns = OMR_QUIZ_KEYS.map(k => `
        <button type="button" onclick="omrSetSingleAnswer(${qIdx}, '${k}')"
          class="w-9 h-8 rounded-lg text-xs font-bold border transition ${val === k ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-600'}">
          ${k}
        </button>
      `).join('');
      return `
        <div class="p-3 rounded-xl border ${isRight ? 'border-emerald-300 bg-emerald-50/40 dark:bg-emerald-900/15' : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/40'} space-y-2">
          <div class="flex items-center justify-between gap-2">
            <div class="text-xs font-bold text-slate-800 dark:text-slate-100">${escapeHtml(qObj.title)}</div>
            <span class="text-[11px] font-bold ${isRight ? 'text-emerald-600' : 'text-rose-600'}">
              ${val ? (isRight ? `✓ ถูก (+${pts})` : `✕ ตอบ ${val} (เฉลย ${corr || '-'})`) : 'ยังไม่ฝน'}
            </span>
          </div>
          <div class="flex items-center gap-1.5">${btns}</div>
        </div>
      `;
    }).join('');

    box.innerHTML = `
      <div class="p-3 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 flex items-center justify-between text-xs font-bold">
        <span>คะแนนตรวจอัตโนมัติ (OMR)</span>
        <span class="text-base text-indigo-700 dark:text-indigo-300">${totalScore} / ${maxScore} คะแนน</span>
      </div>
      ${cardsHtml}
    `;
    return;
  }

  const maxSelect = dashboardCache?.settings?.max_select || 3;
  const byNo = {};
  roomStudents.forEach((s, idx) => {
    byNo[parseInt(s.no, 10) || (idx + 1)] = s;
  });

  box.innerHTML = activeQuestions.map((qObj, qIdx) => {
    const nums = Array.isArray(omrState.detectedAnswers[qIdx]) ? omrState.detectedAnswers[qIdx] : [];
    const overLimit = nums.length > maxSelect;
    const chipsHtml = nums.length
      ? nums.map(n => {
          const st = byNo[n];
          const label = st ? `${n}. ${omrStudentDisplayKey(st)}` : `เลขที่ ${n}`;
          return `
            <span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-700">
              ${escapeHtml(label)}
              <button type="button" onclick="omrRemovePick(${qIdx}, ${n})" class="ml-0.5 text-emerald-700 hover:text-rose-600 font-bold">&times;</button>
            </span>
          `;
        }).join('')
      : '<span class="text-xs text-slate-400">ไม่มี (ไม่ได้ฝน)</span>';

    const addOpts = roomStudents.map((s, idx) => {
      const no = parseInt(s.no, 10) || (idx + 1);
      return `<option value="${no}">${no}. ${escapeHtml(omrStudentDisplayKey(s))} (${escapeHtml(formatFullName(s))})</option>`;
    }).join('');

    return `
      <div class="p-3 rounded-xl border ${overLimit ? 'border-amber-400 bg-amber-50/60 dark:bg-amber-900/20' : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/40'} space-y-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="text-xs font-bold text-slate-800 dark:text-slate-100">${escapeHtml(qObj.title)}</div>
          ${overLimit ? `<span class="text-[11px] font-semibold text-amber-700 dark:text-amber-300">⚠️ ฝนเกิน ${maxSelect} คน (แตะ × เพื่อลบออกได้)</span>` : ''}
        </div>
        <div class="flex flex-wrap items-center gap-1.5">${chipsHtml}</div>
        <div class="flex items-center gap-1.5 pt-1">
          <select id="omrAddSelect_${qIdx}" class="flex-1 rounded-lg border border-slate-300 dark:border-slate-600 px-2 py-1 text-[11px] bg-white dark:bg-slate-800">
            <option value="">+ เพิ่มชื่อเพื่อนด้วยตนเอง...</option>
            ${addOpts}
          </select>
          <button type="button" onclick="omrAddManualPick(${qIdx})" class="px-2.5 py-1 rounded-lg bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-[11px] font-semibold">เพิ่ม</button>
        </div>
      </div>
    `;
  }).join('');
}

function omrRemovePick(qIdx, num) {
  if (!Array.isArray(omrState.detectedAnswers[qIdx])) return;
  omrState.detectedAnswers[qIdx] = omrState.detectedAnswers[qIdx].filter(n => n !== num);
  renderOmrReviewCards();
}

function omrAddManualPick(qIdx) {
  const sel = document.getElementById(`omrAddSelect_${qIdx}`);
  const num = parseInt(sel?.value, 10);
  if (!num) return;
  if (!Array.isArray(omrState.detectedAnswers[qIdx])) omrState.detectedAnswers[qIdx] = [];
  if (!omrState.detectedAnswers[qIdx].includes(num)) {
    omrState.detectedAnswers[qIdx].push(num);
    omrState.detectedAnswers[qIdx].sort((a, b) => a - b);
  }
  renderOmrReviewCards();
}

async function saveOmrScannedResponse() {
  const sType = omrGetSessionType();
  const room = document.getElementById('omrScanRoomSelect')?.value || omrState.room || '';
  const allActiveQuestions = dashboardCache?.activeQuestions || [];
  const btn = document.getElementById('omrSaveBtn');

  if (sType === 'satisfaction') {
    const answersPayload = allActiveQuestions.map((_, qIdx) => String(omrState.detectedAnswers[qIdx] || '').trim());
    if (btn) { btn.disabled = true; btn.textContent = 'กำลังบันทึก...'; }
    try {
      const { error } = await db.from('responses').insert([{
        session_id: activeAdminSessionId,
        classroom: 'ไม่ระบุห้อง',
        no: '',
        prefix: '',
        full_name: 'ผู้ประเมิน (ไม่ระบุชื่อ)',
        nickname: '',
        answers: answersPayload
      }]);
      if (error) throw error;
      showToast('บันทึกผลแบบประเมิน OMR เข้าระบบสำเร็จ!');
      await loadDashboard(true);
    } catch (err) {
      showToast('บันทึกคำตอบไม่สำเร็จ: ' + (err.message || err), true);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '💾 บันทึกคำตอบนี้เข้าระบบทันที'; }
    }
    return;
  }

  const studentId = Number(document.getElementById('omrRespondentSelect')?.value || 0);
  const roomStudents = omrGetRoomStudents(room);
  const respondent = roomStudents.find(s => Number(s.id) === studentId);
  if (!respondent) {
    return showToast('กรุณาเลือกชื่อนักเรียนเจ้าของใบฝนก่อนบันทึก', true);
  }

  let answersPayload;
  let scoreVal = null;
  let maxScoreVal = null;

  if (sType === 'quiz') {
    scoreVal = 0;
    maxScoreVal = 0;
    answersPayload = allActiveQuestions.map((qObj, qIdx) => {
      const picked = String(omrState.detectedAnswers[qIdx] || '').trim();
      const corr = String(qObj.correct_answer || '').trim();
      const pts = Number(qObj.points) || 1;
      maxScoreVal += pts;
      if (corr && picked === corr) scoreVal += pts;
      return picked;
    });
  } else {
    const byNo = {};
    roomStudents.forEach((s, idx) => { byNo[parseInt(s.no, 10) || (idx + 1)] = s; });
    answersPayload = allActiveQuestions.map((_, qIdx) => {
      const nums = Array.isArray(omrState.detectedAnswers[qIdx]) ? omrState.detectedAnswers[qIdx] : [];
      const names = nums.map(n => byNo[n] ? omrStudentDisplayKey(byNo[n]) : null).filter(Boolean);
      return names.length > 0 ? names : ['ไม่มี'];
    });
  }

  if (btn) { btn.disabled = true; btn.textContent = 'กำลังบันทึก...'; }
  try {
    const { data: existing } = await db
      .from('responses')
      .select('id')
      .eq('session_id', activeAdminSessionId)
      .eq('classroom', respondent.classroom || room)
      .eq('full_name', respondent.full_name)
      .limit(1);

    const payload = {
      session_id: activeAdminSessionId,
      classroom: respondent.classroom || room,
      no: String(respondent.no || ''),
      prefix: respondent.prefix || '',
      full_name: respondent.full_name,
      nickname: respondent.nickname || '',
      answers: answersPayload
    };
    if (sType === 'quiz') {
      payload.score = scoreVal;
      payload.max_score = maxScoreVal;
    }

    if (existing && existing.length > 0) {
      if (!confirm(`${formatFullName(respondent)} มีคำตอบในระบบแล้ว ต้องการอัปเดตทับคำตอบเดิมหรือไม่?`)) return;
      const updateObj = sType === 'quiz' ? { answers: answersPayload, score: scoreVal, max_score: maxScoreVal } : { answers: answersPayload };
      const { error } = await db.from('responses').update(updateObj).eq('id', existing[0].id);
      if (error) throw error;
      showToast(`อัปเดตคำตอบ OMR ของ ${formatFullName(respondent)} เรียบร้อยแล้ว`);
    } else {
      const { error } = await db.from('responses').insert([payload]);
      if (error) throw error;
      showToast(`บันทึกคำตอบ OMR ของ ${formatFullName(respondent)} เข้าระบบสำเร็จ!`);
    }
    await loadDashboard(true);
  } catch (err) {
    showToast('บันทึกคำตอบไม่สำเร็จ: ' + (err.message || err), true);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '💾 บันทึกคำตอบนี้เข้าระบบทันที'; }
  }
}

document.addEventListener('DOMContentLoaded', () => {
  initOmrCanvasDragEvents();
});
