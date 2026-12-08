// เรียงลำดับห้องเรียนตามระดับชั้น: อ. -> ป. -> ม.1..ม.6 -> ปวช.1..ปวช.3 -> ปวส.1..ปวส.2 -> อื่นๆ
function parseClassroomSortKey(room) {
  const s = String(room || '').trim();
  const normalized = s.replace(/\s+/g, '');
  let group = 99;
  let rest = normalized;

  if (/^อ\.?/i.test(normalized)) {
    group = 1;
    rest = normalized.replace(/^อ\.?/i, '');
  } else if (/^ปวช\.?/i.test(normalized)) {
    group = 4;
    rest = normalized.replace(/^ปวช\.?/i, '');
  } else if (/^ปวส\.?/i.test(normalized)) {
    group = 5;
    rest = normalized.replace(/^ปวส\.?/i, '');
  } else if (/^ป\.?/i.test(normalized)) {
    group = 2;
    rest = normalized.replace(/^ป\.?/i, '');
  } else if (/^ม\.?/i.test(normalized)) {
    group = 3;
    rest = normalized.replace(/^ม\.?/i, '');
  }

  const m = rest.match(/^(\d+)(?:\s*\/\s*(\d+))?/);
  const grade = m ? parseInt(m[1], 10) : 999;
  const section = (m && m[2]) ? parseInt(m[2], 10) : 999;
  return { group, grade, section, raw: s };
}

function compareClassrooms(a, b) {
  const kA = parseClassroomSortKey(a);
  const kB = parseClassroomSortKey(b);
  if (kA.group !== kB.group) return kA.group - kB.group;
  if (kA.grade !== kB.grade) return kA.grade - kB.grade;
  if (kA.section !== kB.section) return kA.section - kB.section;
  return kA.raw.localeCompare(kB.raw, 'th', { numeric: true });
}

const db = window.supabaseClient;
let activeSessionId = 1;
function getDraftKey() { return `who_is_it_pro_draft_s${activeSessionId}`; }

let appData = {
  allStudents: [],
  filteredStudents: [],
  classrooms: [],
  questions: [],
  peerChoices: [],
  submittedNames: [],
  config: {}
};

let selectedClassroom = 'ALL';
let lockedRoomFromUrl = '';
let preselectedStudentIdFromUrl = null;
let selectedStudent = null;
let userNickname = '';
let searchKeyword = '';
let answers = [];
let myRadarInstance = null;
let siteRealtimeChannel = null;
let siteSyncTimer = null;
let autoCloseInterval = null;

// แยกคำนำหน้าและชื่อ-สกุลให้สวยงาม
function getFullDisplayName(student) {
  if (!student) return '';
  const p = (student.prefix || '').trim();
  const n = (student.fullName || '').trim();
  if (!p) return n;
  if (n.startsWith(p)) return n;
  return `${p}${n}`;
}

// ตัดคำนำหน้าและนามสกุลออก เอาแค่ชื่อจริงอย่างเดียว (ถ้ามีชื่อเล่นแล้วจะใช้ชื่อเล่นแทน)
function getShortRealName(fullName) {
  const withoutPrefix = (fullName || '')
    .replace(/^(นางสาว|นาย|น\.ส\.|ด\.ช\.|ด\.ญ\.|เด็กชาย|เด็กหญิง)\s*/g, '')
    .trim();
  return withoutPrefix.split(/\s+/)[0] || withoutPrefix;
}

function getStudentDisplayName(student) {
  if (!student) return '';
  if (appData.config && appData.config.useNickname === false) {
    return getShortRealName(student.fullName) || student.fullName;
  }
  const nick = (student.nickname || '').trim();
  if (nick) return nick;
  return getShortRealName(student.fullName) || student.fullName;
}

function applyNicknameModeUI() {
  const useNick = appData.config.useNickname !== false;
  const nickWrap = document.getElementById('nicknameInputWrap');
  if (nickWrap) nickWrap.classList.toggle('hidden', !useNick);

  const searchEl = document.getElementById('searchNickInput');
  if (searchEl) {
    searchEl.placeholder = useNick ? 'พิมพ์ค้นหาชื่อเล่นเพื่อน...' : 'พิมพ์ค้นหาชื่อเพื่อน...';
  }

  const hintEl = document.getElementById('step1Hint');
  if (hintEl) {
    if (useNick && appData.config.requireStudentPin) {
      hintEl.textContent = 'เลือกชื่อของคุณจากรายการ กรอกชื่อเล่น และรหัส PIN ประจำตัว';
    } else if (useNick) {
      hintEl.textContent = 'เลือกชื่อของคุณจากรายการ และกรอกชื่อเล่นของคุณ';
    } else if (appData.config.requireStudentPin) {
      hintEl.textContent = 'เลือกชื่อของคุณจากรายการ และกรอกรหัส PIN ประจำตัว';
    } else {
      hintEl.textContent = 'เลือกชื่อของคุณจากรายการ แล้วกดเริ่มตอบแบบสอบถาม';
    }
  }

  // 1. สวิตช์เปิด-ปิดปุ่ม "🏅 ผลของฉัน" แบบเรียลไทม์
  const allowStats = appData.config.allowMyStats !== false;
  document.querySelectorAll('.my-stats-trigger').forEach(el => {
    el.classList.toggle('hidden', !allowStats);
  });
  if (!allowStats) {
    closeMyStatsModal();
  }
}

// 3. ตั้งเวลาปิดรับคำตอบอัตโนมัติ (Auto-Close Timer)
function isSurveyOpenNow() {
  if (!appData.config.isOpen) return false;
  if (appData.config.closeAt) {
    const closeMs = new Date(appData.config.closeAt).getTime();
    if (!isNaN(closeMs) && Date.now() >= closeMs) return false;
  }
  return true;
}

function updateAutoCloseUI() {
  const banner = document.getElementById('autoCloseBanner');
  const cdEl = document.getElementById('autoCloseCountdown');
  if (!banner || !cdEl) return;

  if (!appData.config.isOpen || !appData.config.closeAt) {
    banner.classList.add('hidden');
    return;
  }

  const closeMs = new Date(appData.config.closeAt).getTime();
  if (isNaN(closeMs)) {
    banner.classList.add('hidden');
    return;
  }

  const diff = closeMs - Date.now();
  if (diff <= 0) {
    banner.classList.add('hidden');
    const onStep3 = !document.getElementById('step3').classList.contains('hidden');
    if (!onStep3) {
      document.getElementById('step1').classList.add('hidden');
      document.getElementById('step2').classList.add('hidden');
      document.getElementById('progressContainer').classList.add('hidden');
      document.getElementById('closedBox').classList.remove('hidden');
      const reasonEl = document.getElementById('closedReasonText');
      if (reasonEl) reasonEl.textContent = 'หมดเวลาการทำแบบสอบถามแล้ว (ระบบปิดรับคำตอบอัตโนมัติ)';
    }
    return;
  }

  const totalSec = Math.floor(diff / 1000);
  const d = Math.floor(totalSec / 86400);
  const h = Math.floor((totalSec % 86400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const parts = [];
  if (d > 0) parts.push(`${d} วัน`);
  if (h > 0 || d > 0) parts.push(`${String(h).padStart(2, '0')} ชม.`);
  parts.push(`${String(m).padStart(2, '0')} นาที ${String(s).padStart(2, '0')} วิ`);
  cdEl.textContent = parts.join(' ');
  banner.classList.remove('hidden');
}

function startAutoCloseTimer() {
  if (autoCloseInterval) clearInterval(autoCloseInterval);
  updateAutoCloseUI();
  autoCloseInterval = setInterval(updateAutoCloseUI, 1000);
}

function mapStudentRow(s) {
  return {
    id: s.id,
    classroom: (s.classroom || 'ทั่วไป').trim(),
    no: String(s.no || '').trim(),
    prefix: String(s.prefix || '').trim(),
    fullName: String(s.full_name || '').trim(),
    nickname: String(s.nickname || '').trim(),
    avatarUrl: String(s.avatar_url || '').trim()
  };
}

window.onload = async () => {
  const urlParams = new URLSearchParams(window.location.search);
  const rawSessParam = urlParams.get('session');
  const parsedSess = rawSessParam ? parseInt(rawSessParam, 10) : NaN;
  const savedAdminSess = parseInt(localStorage.getItem('who_is_it_admin_session_id') || '', 10);
  const savedSiteSess = parseInt(localStorage.getItem('who_is_it_last_session_id') || '', 10);

  if (Number.isFinite(parsedSess) && parsedSess > 0) {
    activeSessionId = parsedSess;
  } else if (Number.isFinite(savedAdminSess) && savedAdminSess > 0) {
    activeSessionId = savedAdminSess;
  } else if (Number.isFinite(savedSiteSess) && savedSiteSess > 0) {
    activeSessionId = savedSiteSess;
  } else {
    activeSessionId = 1;
  }
  localStorage.setItem('who_is_it_last_session_id', String(activeSessionId));
  lockedRoomFromUrl = (urlParams.get('room') || '').trim().slice(0, 60);
  const rawSt = parseInt(urlParams.get('st') || '', 10);
  preselectedStudentIdFromUrl = Number.isFinite(rawSt) && rawSt > 0 ? rawSt : null;

  try {
    await fetchAllSurveyData(true);
    initApp();
    subscribeSiteRealtime();
  } catch (err) {
    document.getElementById('loadingBox').innerHTML = `
      <p class="text-rose-600 text-sm font-medium">เชื่อมต่อฐานข้อมูลไม่สำเร็จ</p>
      <p class="text-xs text-slate-500 mt-1">${escapeHtml(err.message)}</p>
    `;
  }
};

async function fetchAllSurveyData(isInitial = false) {
  const [stRes, qRes, respRes, sessRes] = await Promise.all([
    db.from('students').select('id, session_id, classroom, no, prefix, full_name, nickname, avatar_url').eq('session_id', activeSessionId).order('id', { ascending: true }),
    db.from('questions').select('*').eq('session_id', activeSessionId).eq('is_active', true).order('sort_order', { ascending: true }),
    db.from('responses').select('full_name, classroom, used_token').eq('session_id', activeSessionId).then(r => r.error ? db.from('responses').select('full_name, classroom').eq('session_id', activeSessionId) : r),
    db.from('survey_sessions').select('*').eq('id', activeSessionId).maybeSingle()
  ]);

  if (stRes.error) throw stRes.error;
  if (qRes.error) throw qRes.error;

  let sessionRow = sessRes.data;
  if (!sessionRow && activeSessionId === 1) {
    const fallbackSet = await db.from('survey_settings').select('*').eq('id', 1).maybeSingle();
    if (fallbackSet.data) {
      sessionRow = { ...fallbackSet.data, title: fallbackSet.data.site_title, subtitle: fallbackSet.data.site_subtitle };
    }
  }
  if (!sessionRow) {
    throw new Error(`ไม่พบรอบแบบสอบถามหมายเลข #${activeSessionId} (ลิงก์อาจไม่ถูกต้องหรือถูกลบไปแล้ว)`);
  }

  const settings = {
    site_title: sessionRow.title || sessionRow.site_title || 'แบบสอบถาม "ใครเอ่ย"',
    site_subtitle: sessionRow.subtitle ?? sessionRow.site_subtitle ?? 'เลือกชื่อเพื่อนตามความรู้สึกจริง',
    is_open: sessionRow.is_open !== false,
    max_select: sessionRow.max_select || 3,
    allow_self_vote: Boolean(sessionRow.allow_self_vote),
    allow_duplicate_submit: Boolean(sessionRow.allow_duplicate_submit),
    require_student_pin: sessionRow.require_student_pin !== false,
    prevent_same_vote_all: sessionRow.prevent_same_vote_all !== false,
    use_nickname: sessionRow.use_nickname !== false,
    allow_my_stats: sessionRow.allow_my_stats !== false,
    close_at: sessionRow.close_at || null,
    allow_text_answer: Boolean(sessionRow.allow_text_answer),
    session_type: sessionRow.session_type || 'who_is_it',
    show_quiz_result: sessionRow.show_quiz_result !== false,
    quiz_shuffle_questions: Boolean(sessionRow.quiz_shuffle_questions),
    quiz_shuffle_choices: Boolean(sessionRow.quiz_shuffle_choices),
    quiz_time_limit_minutes: Number(sessionRow.quiz_time_limit_minutes) || 0,
    quiz_detect_tab_switch: Boolean(sessionRow.quiz_detect_tab_switch),
    quiz_max_tab_switches: Number(sessionRow.quiz_max_tab_switches) || 0,
    webhook_url: sessionRow.webhook_url || '',
    webhook_notify_on_submit: Boolean(sessionRow.webhook_notify_on_submit),
    sat_lock_device: sessionRow.sat_lock_device !== false,
    sat_lock_room: Boolean(sessionRow.sat_lock_room),
    sat_use_fingerprint: Boolean(sessionRow.sat_use_fingerprint),
    sat_require_pin: Boolean(sessionRow.sat_require_pin),
    sat_require_coupon: Boolean(sessionRow.sat_require_coupon),
    sat_min_seconds: Number(sessionRow.sat_min_seconds) || 0,
    sat_coupons_json: Array.isArray(sessionRow.sat_coupons_json)
      ? sessionRow.sat_coupons_json
      : (typeof sessionRow.sat_coupons_json === 'string'
        ? (() => { try { const p = JSON.parse(sessionRow.sat_coupons_json); return Array.isArray(p) ? p : []; } catch (_) { return []; } })()
        : [])
  };

  document.getElementById('siteTitle').textContent = settings.site_title;
  document.getElementById('siteSubtitle').textContent = settings.site_subtitle;
  const modeDocPrefix = settings.session_type === 'quiz'
    ? 'แบบทดสอบออนไลน์'
    : settings.session_type === 'satisfaction'
      ? 'แบบประเมินความพึงพอใจ'
      : 'แบบสอบถามใครเอ่ย';
  document.title = settings.site_title ? `${settings.site_title} - ${modeDocPrefix}` : modeDocPrefix;

  const prevStudentsById = new Map(appData.allStudents.map(s => [s.id, s]));

  const allStudents = (stRes.data || [])
    .map(mapStudentRow)
    .filter(s => s.fullName)
    .sort((a, b) => (parseInt(a.no) || 9999) - (parseInt(b.no) || 9999));

  // ถ้าเพื่อนคนไหนเพิ่งตั้งชื่อเล่นเข้ามาใหม่ขณะเรากำลังตอบคำถาม ให้แปลงคำตอบที่เคยเลือกชื่อจริงของเพื่อนคนนั้นเป็นชื่อเล่นทันที
  if (!isInitial && Array.isArray(answers) && answers.length > 0) {
    allStudents.forEach(newSt => {
      const oldSt = prevStudentsById.get(newSt.id);
      if (!oldSt) return;
      const oldLabel = getStudentDisplayName(oldSt);
      const newLabel = getStudentDisplayName(newSt);
      if (oldLabel && newLabel && oldLabel !== newLabel) {
        const shortReal = getShortRealName(newSt.fullName);
        const toReplace = new Set([oldLabel, shortReal, newSt.fullName].filter(Boolean));
        answers = answers.map(arr =>
          Array.from(new Set(arr.map(item => (toReplace.has(item) ? newLabel : item))))
        );
      }
    });
  }

  const classrooms = Array.from(new Set(allStudents.map(s => s.classroom))).sort(compareClassrooms);
  const questions = (qRes.data || []).map(q => ({
    id: q.id,
    title: q.title,
    badgeTitle: q.badge_title || 'ผู้ได้รับรางวัลดีเด่น',
    questionType: q.question_type || 'default',
    options: Array.isArray(q.options_json) ? q.options_json : [],
    correctAnswer: q.correct_answer || '',
    points: Number(q.points) || 1
  }));

  const submittedNames = (respRes.data || []).map(r => `${(r.classroom || 'ทั่วไป').trim()}::${(r.full_name || '').trim()}`);

  const roomStudentCounts = {};
  allStudents.forEach(s => {
    const r = (s.classroom || 'ทั่วไป').trim();
    roomStudentCounts[r] = (roomStudentCounts[r] || 0) + 1;
  });
  const roomResponseCounts = {};
  const usedCouponSet = new Set();
  (respRes.data || []).forEach(r => {
    const rm = (r.classroom || 'ทั่วไป').trim();
    roomResponseCounts[rm] = (roomResponseCounts[rm] || 0) + 1;
    const rawTok = String(r.used_token || '').trim();
    if (rawTok) {
      rawTok.split('|').forEach(part => {
        const seg = part.trim();
        if (seg.toLowerCase().startsWith('coupon:')) {
          const code = seg.slice(7).trim().toUpperCase();
          if (code) usedCouponSet.add(code);
        }
      });
    }
  });
  const totalResponseCount = (respRes.data || []).length;

  appData = {
    allStudents,
    filteredStudents: allStudents,
    classrooms,
    roomStudentCounts,
    roomResponseCounts,
    totalResponseCount,
    usedCouponList: Array.from(usedCouponSet),
    questions,
    peerChoices: appData.peerChoices || [],
    submittedNames,
    config: {
      isOpen: settings.is_open !== false,
      maxSelect: Number(settings.max_select) || 3,
      allowSelfVote: Boolean(settings.allow_self_vote),
      allowDuplicateSubmit: Boolean(settings.allow_duplicate_submit),
      requireStudentPin: Boolean(settings.require_student_pin),
      preventSameVoteAll: Boolean(settings.prevent_same_vote_all),
      useNickname: settings.use_nickname !== false,
      allowMyStats: settings.allow_my_stats !== false,
      closeAt: settings.close_at || null,
      allowTextAnswer: Boolean(settings.allow_text_answer),
      sessionType: settings.session_type || 'who_is_it',
      showQuizResult: settings.show_quiz_result !== false,
      quizShuffleQuestions: Boolean(settings.quiz_shuffle_questions),
      quizShuffleChoices: Boolean(settings.quiz_shuffle_choices),
      quizTimeLimitMinutes: Number(settings.quiz_time_limit_minutes) || 0,
      quizDetectTabSwitch: Boolean(settings.quiz_detect_tab_switch),
      quizMaxTabSwitches: Number(settings.quiz_max_tab_switches) || 0,
      webhookUrl: settings.webhook_url || '',
      webhookNotifyOnSubmit: Boolean(settings.webhook_notify_on_submit),
      satLockDevice: settings.sat_lock_device !== false,
      satLockRoom: Boolean(settings.sat_lock_room),
      satUseFingerprint: Boolean(settings.sat_use_fingerprint),
      satRequirePin: Boolean(settings.sat_require_pin),
      satRequireCoupon: Boolean(settings.sat_require_coupon),
      satMinSeconds: Number(settings.sat_min_seconds) || 0,
      satCoupons: Array.isArray(settings.sat_coupons_json) ? settings.sat_coupons_json : []
    }
  };

  const sType = appData.config.sessionType;
  const isTextMode = sType === 'who_is_it' && Boolean(settings.allow_text_answer);
  const isSingleChoiceMode = sType === 'satisfaction' || sType === 'quiz' || isTextMode;
  if (isInitial) {
    answers = questions.map(() => (isSingleChoiceMode ? '' : []));
  } else {
    answers = questions.map((_, idx) => {
      const cur = answers[idx];
      if (isSingleChoiceMode) {
        if (typeof cur === 'string') return cur;
        if (Array.isArray(cur)) return cur.join(', ');
        return '';
      } else {
        if (Array.isArray(cur)) return cur;
        if (typeof cur === 'string' && cur.trim()) return [cur.trim()];
        return [];
      }
    });
    // ซิงก์ selectedStudent ล่าสุด
    if (selectedStudent) {
      const updated = allStudents.find(s => s.id === selectedStudent.id);
      if (updated) {
        selectedStudent = updated;
        if (userNickname && !selectedStudent.nickname) {
          selectedStudent.nickname = userNickname;
        }
      }
    }
  }
}

function subscribeSiteRealtime() {
  if (siteRealtimeChannel) return;
  const triggerSync = (table) => {
    clearTimeout(siteSyncTimer);
    siteSyncTimer = setTimeout(() => handleRealtimeUpdate(table), 300);
  };

  siteRealtimeChannel = db
    .channel('site-full-realtime')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'students' }, () => triggerSync('students'))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'responses' }, () => triggerSync('responses'))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'questions' }, () => triggerSync('questions'))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'survey_sessions' }, () => triggerSync('survey_sessions'))
    .subscribe();
}

async function handleRealtimeUpdate(sourceTable) {
  try {
    const prevSelectedId = selectedStudent ? selectedStudent.id : null;
    const prevNickInput = document.getElementById('nicknameInput')?.value || '';
    const onStep1 = !document.getElementById('step1').classList.contains('hidden');
    const onStep2 = !document.getElementById('step2').classList.contains('hidden');
    const onStep3 = !document.getElementById('step3').classList.contains('hidden');
    const onClosed = !document.getElementById('closedBox').classList.contains('hidden');

    await fetchAllSurveyData(false);
    populateMyStatsStudents(true);

    // 1. ตรวจสอบการเปิด/ปิดระบบแบบเรียลไทม์
    const curStoredSess = parseInt(localStorage.getItem('who_is_it_last_session_id') || '', 10) || parseInt(localStorage.getItem('who_is_it_admin_session_id') || '', 10);
    if (curStoredSess && curStoredSess !== activeSessionId && !new URLSearchParams(window.location.search).get('session')) {
      activeSessionId = curStoredSess;
      await fetchAllSurveyData(false);
    }
    if (!isSurveyOpenNow() && !onStep3) {
      document.getElementById('step1').classList.add('hidden');
      document.getElementById('step2').classList.add('hidden');
      document.getElementById('progressContainer').classList.add('hidden');
      document.getElementById('closedBox').classList.remove('hidden');
      if (onStep1 || onStep2) showToast('ครูได้ปิดรับคำตอบแบบสอบถามแล้ว', true);
      return;
    } else if (isSurveyOpenNow() && onClosed) {
      document.getElementById('closedBox').classList.add('hidden');
      setupClassroomDropdown();
      renderStudentDropdown(prevSelectedId, prevNickInput);
      if ((appData.config.sessionType || 'who_is_it') === 'satisfaction') {
        startSatisfactionDirect();
      } else {
        applySatisfactionStep1UI();
        document.getElementById('step1').classList.remove('hidden');
      }
      showToast('ครูได้เปิดรับคำตอบแบบสอบถามแล้ว!');
      const nowMs = Date.now();
      if (nowMs - lastStudentOpenNotifAt > 3000) {
        lastStudentOpenNotifAt = nowMs;
        const surveyTitle = appData?.config?.siteTitle || 'แบบสอบถาม "ใครเอ่ย"';
        triggerLocalMobileNotification(
          `เปิดทำแบบสอบถามแล้ว • ${surveyTitle}`,
          'ระบบเปิดให้เข้าทำแบบสอบถามแล้ว แตะเพื่อเปิดหน้าตอบได้เลย',
          `who-is-it-open-${activeSessionId}`,
          window.location.href
        );
      }
      return;
    }

    document.getElementById('studentPinWrap').classList.toggle('hidden', !appData.config.requireStudentPin);
    applyNicknameModeUI();
    updateAutoCloseUI();

    // 2. อัปเดตหน้า Step 1 (Dropdown + ตัวเลขส่งแล้ว) โดยรักษาค่าที่กำลังเลือกอยู่
    if (onStep1) {
      setupClassroomDropdown();
      renderStudentDropdown(prevSelectedId, prevNickInput);
    }

    // 3. อัปเดตหน้า Step 2 (ปุ่มชื่อเล่นเพื่อน + คำถาม + กติกา) แบบสดๆ
    const rtType = appData.config.sessionType || 'who_is_it';
    if (onStep2 && (selectedStudent || rtType === 'satisfaction')) {
      if (selectedStudent) buildPeerChoices();
      if (rtType === 'satisfaction' && typeof setupSatisfactionRoomUI === 'function') setupSatisfactionRoomUI();
      document.getElementById('ruleHint').textContent = rtType === 'satisfaction'
        ? 'แบบประเมินความพึงพอใจ • เลือกระดับคะแนน 1–5 ในแต่ละหัวข้อและกรอกข้อเสนอแนะ'
        : rtType === 'quiz'
          ? 'แบบทดสอบออนไลน์ • เลือกคำตอบที่ถูกต้องที่สุดเพียงข้อเดียวในแต่ละข้อ'
          : appData.config.allowTextAnswer
            ? 'โหมดพิมพ์ข้อความ • กรอกคำตอบลงในแต่ละข้อให้ครบถ้วน'
            : (`เลือกได้สูงสุด ${appData.config.maxSelect} คนต่อข้อ` +
              (appData.config.allowSelfVote ? '' : ' • ไม่สามารถเลือกตัวเองได้'));
      renderQuestions();
      if (selectedStudent) saveDraft();
    }

    // 4. ถ้าเปิดหน้าต่าง "ผลของฉัน" ค้างไว้อยู่ ให้รีเฟรชกราฟสดๆ ด้วย
    const myStatsOpen = !document.getElementById('myStatsModal').classList.contains('hidden');
    const myStatsVisible = !document.getElementById('myStatsResultBox').classList.contains('hidden');
    if (myStatsOpen && myStatsVisible && sourceTable === 'responses') {
      loadMyStats(true);
    }
  } catch (e) {
    // เงียบไว้หากเน็ตหลุดชั่วคราว
  }
}

function setupClassroomDropdown() {
  if (appData.classrooms.length < 1) return;
  const cSelect = document.getElementById('classroomSelect');
  cSelect.innerHTML = appData.classrooms.length > 1
    ? '<option value="ALL">-- เลือกทุกชั้น/ทับ --</option>'
    : '';
  appData.classrooms.forEach(c => {
    const opt = document.createElement('option');
    opt.value = c;
    opt.textContent = c;
    cSelect.appendChild(opt);
  });

  if (lockedRoomFromUrl && appData.classrooms.includes(lockedRoomFromUrl)) {
    selectedClassroom = lockedRoomFromUrl;
    cSelect.value = lockedRoomFromUrl;
    cSelect.disabled = true;
  } else if (appData.classrooms.length === 1) {
    selectedClassroom = appData.classrooms[0];
    cSelect.value = selectedClassroom;
  } else if (selectedClassroom !== 'ALL' && appData.classrooms.includes(selectedClassroom)) {
    cSelect.value = selectedClassroom;
  } else {
    selectedClassroom = 'ALL';
    cSelect.value = 'ALL';
  }
  document.getElementById('classroomFilterWrap').classList.remove('hidden');
}

function initApp() {
  if ('Notification' in window && Notification.permission === 'default') {
    document.addEventListener('pointerdown', function onceNotifPerm() {
      document.removeEventListener('pointerdown', onceNotifPerm);
      requestStudentNotificationPermission();
    }, { passive: true });
  }
  document.getElementById('loadingBox').classList.add('hidden');
  populateMyStatsStudents();

  applyNicknameModeUI();
  startAutoCloseTimer();

  if (!isSurveyOpenNow()) {
    document.getElementById('closedBox').classList.remove('hidden');
    const reasonEl = document.getElementById('closedReasonText');
    if (reasonEl && appData.config.isOpen && appData.config.closeAt) {
      reasonEl.textContent = 'หมดเวลาการทำแบบสอบถามแล้ว (ระบบปิดรับคำตอบอัตโนมัติ)';
    }
    return;
  }

  document.getElementById('studentPinWrap').classList.toggle('hidden', !appData.config.requireStudentPin);
  setupClassroomDropdown();
  renderStudentDropdown();
  applyPreselectedStudentFromQr();
  restoreDraft();
  if ((appData.config.sessionType || 'who_is_it') === 'satisfaction') {
    startSatisfactionDirect();
  } else {
    applySatisfactionStep1UI();
    document.getElementById('step1').classList.remove('hidden');
  }
}

function applyPreselectedStudentFromQr() {
  if (!preselectedStudentIdFromUrl) return;
  const target = appData.allStudents.find(s => Number(s.id) === Number(preselectedStudentIdFromUrl));
  if (!target) return;

  const isDone = appData.submittedNames.includes(`${target.classroom}::${target.fullName}`);
  if (isDone && !appData.config.allowDuplicateSubmit) {
    showToast(`รายชื่อ ${getFullDisplayName(target)} ส่งแบบสอบถามไปแล้ว`, true);
    return;
  }

  const roomSel = document.getElementById('classroomSelect');
  if (roomSel && Array.from(roomSel.options).some(o => o.value === target.classroom)) {
    roomSel.value = target.classroom;
    selectedClassroom = target.classroom;
    renderStudentDropdown();
  }

  const stSel = document.getElementById('studentSelect');
  if (stSel) {
    const foundIdx = appData.filteredStudents.findIndex(s => Number(s.id) === Number(target.id));
    if (foundIdx !== -1) {
      stSel.value = String(foundIdx);
      if (typeof onSelectStudent === 'function') {
        onSelectStudent();
      } else {
        selectedStudent = appData.filteredStudents[foundIdx];
      }
      const nickInput = document.getElementById('nicknameInput');
      if (nickInput && target.nickname && !nickInput.value) {
        nickInput.value = target.nickname;
      }
      const pinInput = document.getElementById('studentPinInput');
      if (pinInput && appData.config.requireStudentPin) {
        setTimeout(() => pinInput.focus(), 150);
      }
      showToast(`เลือกชื่อ ${getFullDisplayName(target)} จาก QR Code แล้ว กรอก PIN เพื่อเริ่มทำได้เลย`);
    }
  }
}

function onSelectClassroom() {
  selectedClassroom = document.getElementById('classroomSelect').value;
  selectedStudent = null;
  document.getElementById('nicknameInput').value = '';
  renderStudentDropdown();
}

function renderStudentDropdown(preserveStudentId = null, preserveNick = null) {
  appData.filteredStudents = selectedClassroom === 'ALL'
    ? appData.allStudents
    : appData.allStudents.filter(s => s.classroom === selectedClassroom);

  const doneCount = appData.filteredStudents.filter(s =>
    appData.submittedNames.includes(`${s.classroom}::${s.fullName}`)
  ).length;
  document.getElementById('liveStatusBadge').textContent = `ส่งแล้ว ${doneCount}/${appData.filteredStudents.length} คน`;

  // เรียงตามชั้น/ทับ แล้วตามเลขที่ เพื่อให้เส้นแบ่งกลุ่มชัดเจน
  appData.filteredStudents = [...appData.filteredStudents].sort((a, b) => {
    if (a.classroom !== b.classroom) return compareClassrooms(a.classroom, b.classroom);
    return (parseInt(a.no) || 9999) - (parseInt(b.no) || 9999);
  });

  const select = document.getElementById('studentSelect');
  select.innerHTML = '<option value="">-- กรุณาเลือกชื่อจริงของคุณ --</option>';
  let restoredIdx = '';

  const useGroups = appData.classrooms.length > 1 && selectedClassroom === 'ALL';
  let currentGroupEl = select;
  let lastGroupRoom = null;

  appData.filteredStudents.forEach((s, idx) => {
    if (useGroups && s.classroom !== lastGroupRoom) {
      lastGroupRoom = s.classroom;
      const grp = document.createElement('optgroup');
      grp.label = `━━ 🏫 ชั้น/ทับ: ${s.classroom} ━━`;
      select.appendChild(grp);
      currentGroupEl = grp;
    }

    const isDone = appData.submittedNames.includes(`${s.classroom}::${s.fullName}`);
    const opt = document.createElement('option');
    opt.value = idx;
    const nickText = (appData.config.useNickname !== false && s.nickname) ? ` (${s.nickname})` : '';
    opt.textContent = `${s.no ? 'เลขที่ ' + s.no + ' - ' : ''}${getFullDisplayName(s)}${nickText}${isDone ? ' [ส่งแล้ว]' : ''}`;
    if (isDone && !appData.config.allowDuplicateSubmit) opt.disabled = true;
    currentGroupEl.appendChild(opt);

    if (preserveStudentId !== null && s.id === preserveStudentId && (!isDone || appData.config.allowDuplicateSubmit)) {
      restoredIdx = String(idx);
    }
  });

  if (restoredIdx !== '') {
    select.value = restoredIdx;
    selectedStudent = appData.filteredStudents[Number(restoredIdx)];
    if (preserveNick !== null) {
      document.getElementById('nicknameInput').value = preserveNick;
    }
  }
}

function saveDraft() {
  try {
    localStorage.setItem(getDraftKey(), JSON.stringify({
      fullName: selectedStudent ? selectedStudent.fullName : '',
      classroom: selectedStudent ? selectedStudent.classroom : '',
      nickname: userNickname,
      answers,
      savedAt: Date.now()
    }));
    const badge = document.getElementById('studentAutoSaveBadge');
    if (badge) {
      const nowStr = new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      badge.textContent = `💾 บันทึกอัตโนมัติ ${nowStr}`;
      badge.classList.remove('hidden');
    }
  } catch (e) {}
}

function safeJsonParse(rawText) {
  return JSON.parse(rawText, (key, val) => {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') return undefined;
    return val;
  });
}

function restoreDraft() {
  try {
    const raw = localStorage.getItem(getDraftKey());
    if (!raw || raw.length > 100000) return;
    const draft = safeJsonParse(raw);
    if (!draft || typeof draft !== 'object') return;
    const dName = typeof draft.fullName === 'string' ? draft.fullName : '';
    const dRoom = typeof draft.classroom === 'string' ? draft.classroom : '';
    const idx = appData.filteredStudents.findIndex(s => s.fullName === dName && s.classroom === dRoom);
    if (idx !== -1 && (!appData.submittedNames.includes(`${dRoom}::${dName}`) || appData.config.allowDuplicateSubmit)) {
      document.getElementById('studentSelect').value = idx;
      selectedStudent = appData.filteredStudents[idx];
      if (appData.config.useNickname !== false) {
        const dNick = typeof draft.nickname === 'string' ? draft.nickname.slice(0, 50) : '';
        document.getElementById('nicknameInput').value = dNick || selectedStudent.nickname || '';
      }
      if (Array.isArray(draft.answers) && draft.answers.length === appData.questions.length) {
        answers = draft.answers.map(item => {
          if (Array.isArray(item)) return item.filter(x => typeof x === 'string').slice(0, 20);
          if (typeof item === 'string') return item.slice(0, 2000);
          return [];
        });
      }
    }
  } catch (e) {}
}

function onSelectStudent() {
  const idx = document.getElementById('studentSelect').value;
  if (idx === '') {
    selectedStudent = null;
    document.getElementById('nicknameInput').value = '';
    updateStudentAvatarCardUI();
    return;
  }
  selectedStudent = appData.filteredStudents[Number(idx)];
  document.getElementById('nicknameInput').value = selectedStudent.nickname || '';
  updateStudentAvatarCardUI();
}

function buildPeerChoices() {
  const peers = appData.allStudents.filter(s => s.classroom === selectedStudent.classroom);
  const seenLabels = new Set();
  appData.peerChoices = [];

  peers.forEach(p => {
    const oldDisplay = getStudentDisplayName(p);
    const shortReal = getShortRealName(p.fullName);

    let newLabel = oldDisplay;
    if (appData.config.useNickname !== false && p.id === selectedStudent.id && userNickname) {
      newLabel = userNickname;
      p.nickname = userNickname;
      selectedStudent.nickname = userNickname;

      const candidatesToReplace = new Set([oldDisplay, shortReal, p.fullName].filter(Boolean));
      answers = answers.map(arr =>
        Array.from(new Set(arr.map(item => (candidatesToReplace.has(item) ? newLabel : item))))
      );
    }

    if (!newLabel || seenLabels.has(newLabel)) return;
    seenLabels.add(newLabel);

    appData.peerChoices.push({
      studentId: p.id,
      label: newLabel,
      avatarUrl: p.avatarUrl || '',
      searchKey: `${newLabel} ${p.prefix} ${p.fullName} ${p.no}`.toLowerCase()
    });
  });
}

async function startSurvey() {
  if (!selectedStudent) return showToast('กรุณาเลือกชื่อจริงของคุณก่อน', true);
  const useNick = appData.config.useNickname !== false;
  userNickname = useNick ? document.getElementById('nicknameInput').value.trim() : '';
  if (useNick && !userNickname) return showToast('กรุณากรอกชื่อเล่นของคุณ', true);

  if (appData.config.requireStudentPin) {
    const inputPin = document.getElementById('studentPinInput').value.trim();
    if (!inputPin) return showToast('กรุณากรอกรหัส PIN ยืนยันตัวตน', true);
    try {
      let isPinValid = false;
      let mustChangePin = false;
      const statusRes = await db.rpc('check_student_pin_status', {
        p_student_id: Number(selectedStudent.id),
        p_pin: inputPin
      });
      if (!statusRes.error && statusRes.data && typeof statusRes.data === 'object') {
        isPinValid = Boolean(statusRes.data.valid);
        mustChangePin = Boolean(statusRes.data.must_change_pin);
      } else {
        const { data: legacyValid, error: pinErr } = await db.rpc('check_student_pin', {
          p_student_id: Number(selectedStudent.id),
          p_pin: inputPin
        });
        isPinValid = !pinErr && Boolean(legacyValid);
        mustChangePin = isPinValid && !/^[0-9]{6}$/.test(inputPin);
      }
      if (!isPinValid) {
        return showToast('รหัส PIN ไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง', true);
      }
      if (mustChangePin) {
        openStudentForcePinModal(selectedStudent.id, inputPin);
        return;
      }
    } catch (_) {
      return showToast('ไม่สามารถตรวจสอบรหัส PIN ได้ในขณะนี้', true);
    }
  }

  buildPeerChoices();
  saveDraft();

  const roomTag = selectedStudent.classroom ? `[${selectedStudent.classroom}] ` : '';
  const nickSuffix = (useNick && userNickname) ? ` (${userNickname})` : '';
  document.getElementById('respondentLabel').textContent =
    `${roomTag}${selectedStudent.no ? 'เลขที่ ' + selectedStudent.no + ' ' : ''}${getFullDisplayName(selectedStudent)}${nickSuffix}`;
  const curSessionType = appData.config.sessionType || 'who_is_it';
  document.getElementById('ruleHint').textContent = curSessionType === 'satisfaction'
    ? 'แบบประเมินความพึงพอใจ • เลือกระดับคะแนน 1–5 ในแต่ละหัวข้อและกรอกข้อเสนอแนะ'
    : curSessionType === 'quiz'
      ? 'แบบทดสอบออนไลน์ • เลือกคำตอบที่ถูกต้องที่สุดเพียงข้อเดียวในแต่ละข้อ'
      : appData.config.allowTextAnswer
        ? 'โหมดพิมพ์ข้อความ • กรอกคำตอบลงในแต่ละข้อให้ครบถ้วน'
        : (`เลือกได้สูงสุด ${appData.config.maxSelect} คนต่อข้อ` +
          (appData.config.allowSelfVote ? '' : ' • ไม่สามารถเลือกตัวเองได้'));

  document.getElementById('satisfactionRoomCard')?.classList.add('hidden');
  document.getElementById('backToStep1Btn')?.classList.remove('hidden');
  const submitBtnEl = document.getElementById('submitBtn');
  if (submitBtnEl) {
    submitBtnEl.textContent = curSessionType === 'quiz' ? 'ส่งคำตอบแบบทดสอบ ✓' : 'ส่งแบบสอบถาม ✓';
  }
  if (curSessionType === 'quiz' && typeof initQuizProctoringAndShuffle === 'function') {
    initQuizProctoringAndShuffle();
  }
  renderQuestions();
  if (typeof syncSatAntiSpamUI === 'function') syncSatAntiSpamUI();
  document.getElementById('step1').classList.add('hidden');
  document.getElementById('step2').classList.remove('hidden');
  document.getElementById('progressContainer').classList.remove('hidden');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function backToStep1() {
  if (typeof stopQuizExamMonitor === 'function') stopQuizExamMonitor();
  document.getElementById('step2').classList.add('hidden');
  document.getElementById('progressContainer').classList.add('hidden');
  document.getElementById('step1').classList.remove('hidden');
}

function filterNicknames() {
  searchKeyword = document.getElementById('searchNickInput').value.trim().toLowerCase();
  document.getElementById('clearSearchBtn').classList.toggle('hidden', !searchKeyword);
  renderQuestions();
}

function clearSearchNick() {
  document.getElementById('searchNickInput').value = '';
  searchKeyword = '';
  document.getElementById('clearSearchBtn').classList.add('hidden');
  renderQuestions();
}

function isAnswerFilled(val) {
  if (Array.isArray(val)) return val.length > 0;
  if (typeof val === 'string') return val.trim().length > 0;
  return false;
}

function selectSingleChoiceAnswer(qIdx, value) {
  answers[qIdx] = String(value);
  if (typeof saveDraftToLocal === 'function') saveDraftToLocal();
  renderQuestions();
  updateProgress();
}

function renderQuestions() {
  const container = document.getElementById('questionsList');
  container.innerHTML = '';
  const sType = appData.config.sessionType || 'who_is_it';
  if (sType === 'satisfaction' && typeof syncSatAntiSpamUI === 'function') {
    setTimeout(syncSatAntiSpamUI, 0);
  }
  const isTextMode = sType === 'who_is_it' && Boolean(appData.config.allowTextAnswer);
  const hidePeerSearch = sType !== 'who_is_it' || isTextMode;

  // ซ่อนแถบค้นหาชื่อเพื่อนเมื่อไม่ใช่โหมดเลือกเพื่อน
  const searchInputEl = document.getElementById('searchNickInput');
  const searchWrap = searchInputEl?.closest('.mb-4, .card-surface') || searchInputEl?.parentElement;
  if (searchWrap && searchWrap.id !== 'questionsList') {
    searchWrap.classList.toggle('hidden', hidePeerSearch);
  }

  // ซ่อนปุ่มดูผลโหวตของฉันเมื่อไม่ใช่โหมดใครเอ่ย
  document.querySelectorAll('.my-stats-trigger').forEach(el => {
    el.classList.toggle('hidden', sType !== 'who_is_it' || !appData.config.allowMyStats);
  });

  const filteredPeers = searchKeyword
    ? appData.peerChoices.filter(p => p.searchKey.includes(searchKeyword))
    : appData.peerChoices;

  const RATING_LEVELS = [
    { val: '5', label: '5', desc: 'มากที่สุด' },
    { val: '4', label: '4', desc: 'มาก' },
    { val: '3', label: '3', desc: 'ปานกลาง' },
    { val: '2', label: '2', desc: 'น้อย' },
    { val: '1', label: '1', desc: 'น้อยที่สุด' }
  ];

  const displayIndices = (sType === 'quiz' && Array.isArray(quizDisplayOrder) && quizDisplayOrder.length === appData.questions.length)
    ? quizDisplayOrder
    : appData.questions.map((_, i) => i);

  displayIndices.forEach((qIdx, visualPos) => {
    const qObj = appData.questions[qIdx];
    const card = document.createElement('div');
    card.id = `qCard_${qIdx}`;
    card.className = 'card-surface rounded-2xl shadow-sm p-4 border transition';

    // โหมด 1: แบบประเมินความพึงพอใจ (ระดับ 1-5 หรือ ข้อเสนอแนะพิมพ์ข้อความ)
    if (sType === 'satisfaction') {
      const val = typeof answers[qIdx] === 'string' ? answers[qIdx] : '';
      if (qObj.questionType === 'comment') {
        const filled = val.trim().length > 0;
        card.innerHTML = `
          <div class="flex items-start justify-between gap-2 mb-2.5">
            <h3 class="text-sm font-semibold">${escapeHtml(qObj.title)}</h3>
            <span class="shrink-0 text-[11px] px-2 py-0.5 rounded-full ${filled ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'}">
              ${filled ? 'กรอกแล้ว' : 'ข้อเสนอแนะ'}
            </span>
          </div>
          <textarea rows="3" oninput="onTextAnswerChange(${qIdx}, this.value)"
            placeholder="พิมพ์ข้อเสนอแนะเพิ่มเติม (หากไม่มีให้พิมพ์ - )..."
            class="w-full rounded-xl border border-slate-300 dark:border-slate-600 px-3.5 py-2 text-sm focus:ring-2 focus:ring-indigo-500 outline-none bg-white dark:bg-slate-800">${escapeHtmlAttr(val)}</textarea>
        `;
        container.appendChild(card);
        return;
      }

      const filled = ['1', '2', '3', '4', '5'].includes(val);
      const btnsHtml = RATING_LEVELS.map(r => {
        const active = val === r.val;
        return `
          <button type="button" onclick="selectSingleChoiceAnswer(${qIdx}, '${r.val}')"
            class="flex flex-col items-center justify-center py-2.5 px-1 rounded-xl border text-center transition ${
              active
                ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm scale-[1.02]'
                : 'bg-slate-50 dark:bg-slate-800/80 hover:bg-indigo-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
            }">
            <span class="text-base font-bold leading-none">${r.label}</span>
            <span class="text-[10px] mt-1 ${active ? 'text-indigo-100' : 'text-slate-500 dark:text-slate-400'}">${r.desc}</span>
          </button>
        `;
      }).join('');

      card.innerHTML = `
        <div class="flex items-start justify-between gap-2 mb-3">
          <h3 class="text-sm font-semibold">${escapeHtml(qObj.title)}</h3>
          <span class="shrink-0 text-[11px] px-2 py-0.5 rounded-full ${filled ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'}">
            ${filled ? `ให้ ${val} คะแนน` : 'ยังไม่ประเมิน'}
          </span>
        </div>
        <div class="grid grid-cols-5 gap-1.5 sm:gap-2">${btnsHtml}</div>
      `;
      container.appendChild(card);
      return;
    }

    // โหมด 2: แบบทดสอบออนไลน์ (ปรนัย ก ข ค ง)
    if (sType === 'quiz') {
      const val = typeof answers[qIdx] === 'string' ? answers[qIdx] : '';
      const filled = val.trim().length > 0;
      const choiceKeys = ['ก', 'ข', 'ค', 'ง'];
      const opts = Array.isArray(qObj.options) ? qObj.options : [];
      const validChoiceIndices = choiceKeys.map((_, idx) => idx).filter(idx => Boolean((opts[idx] || '').trim()) || idx < 2);
      const shuffledIdxList = (quizChoiceOrderMap[qIdx] && quizChoiceOrderMap[qIdx].length === validChoiceIndices.length)
        ? quizChoiceOrderMap[qIdx]
        : validChoiceIndices;

      const choicesHtml = shuffledIdxList.map((origIdx, dispIdx) => {
        const origKey = choiceKeys[origIdx];
        const dispKey = choiceKeys[dispIdx];
        const optText = (opts[origIdx] || '').trim();
        const active = val === origKey;
        return `
          <button type="button" onclick="selectSingleChoiceAnswer(${qIdx}, '${origKey}')"
            class="w-full text-left px-3.5 py-2.5 rounded-xl border flex items-center gap-3 transition ${
              active
                ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                : 'bg-slate-50 dark:bg-slate-800/80 hover:bg-indigo-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700'
            }">
            <span class="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
              active ? 'bg-white text-indigo-700' : 'bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300'
            }">${dispKey}</span>
            <span class="text-xs sm:text-sm font-medium">${escapeHtml(optText || `ตัวเลือก ${dispKey}`)}</span>
          </button>
        `;
      }).join('');

      card.innerHTML = `
        <div class="flex items-start justify-between gap-2 mb-3">
          <div>
            <h3 class="text-sm font-semibold">${escapeHtml(qObj.title)}</h3>
            <span class="text-[11px] text-slate-400">(${qObj.points || 1} คะแนน)</span>
          </div>
          <span class="shrink-0 text-[11px] px-2 py-0.5 rounded-full ${filled ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'}">
            ${filled ? `ตอบ ${val}` : 'ยังไม่ตอบ'}
          </span>
        </div>
        <div class="space-y-2">${choicesHtml}</div>
      `;
      container.appendChild(card);
      return;
    }

    if (isTextMode) {
      const val = typeof answers[qIdx] === 'string' ? answers[qIdx] : (Array.isArray(answers[qIdx]) ? answers[qIdx].join(', ') : '');
      const filled = val.trim().length > 0;
      card.innerHTML = `
        <div class="flex items-start justify-between gap-2 mb-2.5">
          <h3 class="text-sm font-semibold">${escapeHtml(qObj.title)}</h3>
          <span class="shrink-0 text-[11px] px-2 py-0.5 rounded-full ${filled ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'}">
            ${filled ? 'กรอกแล้ว' : 'ยังไม่กรอก'}
          </span>
        </div>
        <textarea rows="2" oninput="onTextAnswerChange(${qIdx}, this.value)"
          placeholder="พิมพ์คำตอบของข้อนี้..."
          class="w-full rounded-xl border border-slate-300 dark:border-slate-600 px-3.5 py-2 text-sm focus:ring-2 focus:ring-indigo-500 outline-none bg-white dark:bg-slate-800">${escapeHtmlAttr(val)}</textarea>
      `;
      container.appendChild(card);
      return;
    }

    const ansArr = Array.isArray(answers[qIdx]) ? answers[qIdx] : [];
    let chipsHtml = '';
    filteredPeers.forEach(peer => {
      const isSelf = !appData.config.allowSelfVote && (peer.studentId === selectedStudent.id || (userNickname && peer.label === userNickname));
      const isSelected = ansArr.includes(peer.label);
      const cls = isSelf ? 'chip-disabled bg-slate-100 dark:bg-slate-800 text-slate-400 border-slate-200 dark:border-slate-700'
        : isSelected ? 'chip-active' : 'bg-slate-50 dark:bg-slate-800 hover:bg-indigo-50 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700';
      const avatarHtml = peer.avatarUrl
        ? `<img src="${escapeHtml(peer.avatarUrl)}" alt="" class="w-5 h-5 rounded-full object-cover shrink-0 border border-white/60" />`
        : '';
      chipsHtml += `<button type="button" ${isSelf ? 'disabled' : `onclick="togglePick(${qIdx}, '${escapeJs(peer.label)}')"`}
        class="chip inline-flex items-center gap-1.5 text-xs font-medium ${peer.avatarUrl ? 'pl-1.5 pr-3 py-1' : 'px-3 py-1.5'} rounded-full border ${cls}">${avatarHtml}<span>${escapeHtml(peer.label)}</span></button>`;
    });

    const noneActive = ansArr.includes('ไม่มี');
    chipsHtml += `<button type="button" onclick="toggleNone(${qIdx})"
      class="chip text-xs font-medium px-3 py-1.5 rounded-full border ${noneActive ? 'chip-none-active' : 'bg-white dark:bg-slate-900 hover:bg-slate-100 text-slate-500 border-slate-300 dark:border-slate-700'}">ไม่มี</button>`;

    const selectedSummary = ansArr.length > 0 && !noneActive
      ? `<div class="mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px] text-indigo-600 dark:text-indigo-400">เลือกแล้ว: <b>${escapeHtml(ansArr.join(', '))}</b></div>`
      : '';

    card.innerHTML = `
      <div class="flex items-start justify-between gap-2 mb-3">
        <h3 class="text-sm font-semibold">${escapeHtml(qObj.title)}</h3>
        <span class="shrink-0 text-[11px] px-2 py-0.5 rounded-full ${ansArr.length ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'}">
          ${ansArr.length ? (noneActive ? 'ไม่มี' : ansArr.length + '/' + appData.config.maxSelect) : 'ยังไม่เลือก'}
        </span>
      </div>
      <div class="flex flex-wrap gap-2">${chipsHtml}</div>
      ${selectedSummary}
    `;
    container.appendChild(card);
  });
  updateProgress();
}

function onTextAnswerChange(qIdx, textVal) {
  answers[qIdx] = textVal;
  saveDraft();
  updateProgress();
  const card = document.getElementById(`qCard_${qIdx}`);
  if (card) {
    card.classList.remove('ring-2', 'ring-rose-500');
    const badge = card.querySelector('span');
    if (badge) {
      const filled = textVal.trim().length > 0;
      badge.textContent = filled ? 'กรอกแล้ว' : 'ยังไม่กรอก';
      badge.className = `shrink-0 text-[11px] px-2 py-0.5 rounded-full ${filled ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'}`;
    }
  }
}

function escapeHtmlAttr(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function togglePick(qIdx, label) {
  let arr = (Array.isArray(answers[qIdx]) ? answers[qIdx] : []).filter(x => x !== 'ไม่มี');
  if (arr.includes(label)) {
    arr = arr.filter(x => x !== label);
  } else {
    if (arr.length >= appData.config.maxSelect) {
      showToast(`ข้อนี้เลือกได้สูงสุด ${appData.config.maxSelect} คน`, true);
      return;
    }
    arr.push(label);
  }
  answers[qIdx] = arr;
  saveDraft();
  renderQuestions();
}

function toggleNone(qIdx) {
  const cur = Array.isArray(answers[qIdx]) ? answers[qIdx] : [];
  answers[qIdx] = cur.includes('ไม่มี') ? [] : ['ไม่มี'];
  saveDraft();
  renderQuestions();
}

function updateProgress() {
  const done = answers.filter(isAnswerFilled).length;
  document.getElementById('answeredCount').textContent = `${done} / ${appData.questions.length}`;
  document.getElementById('progressBar').style.width = `${(done / appData.questions.length) * 100}%`;
}

async function submitForm(forceAutoSubmit = false) {
  if (!isSurveyOpenNow()) {
    updateAutoCloseUI();
    return showToast('หมดเวลาการทำแบบสอบถามแล้ว ไม่สามารถส่งคำตอบได้', true);
  }
  const sType = appData.config.sessionType || 'who_is_it';
  const isTextMode = sType === 'who_is_it' && Boolean(appData.config.allowTextAnswer);
  const isSingleChoiceMode = sType === 'satisfaction' || sType === 'quiz' || isTextMode;

  let satChosenRoom = '';
  if (sType === 'satisfaction') {
    satChosenRoom = getSatisfactionSelectedRoom();
    if (!satChosenRoom) {
      const card = document.getElementById('satisfactionRoomCard');
      if (card) {
        card.classList.add('ring-2', 'ring-rose-500');
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return showToast('กรุณาเลือกชั้นเรียน / ห้องของคุณก่อนส่งแบบประเมิน', true);
    }
  }

  const missingIdx = answers.findIndex((a, idx) => {
    if (sType === 'satisfaction' && appData.questions[idx]?.questionType === 'comment') return false;
    return !isAnswerFilled(a);
  });
  if (!forceAutoSubmit && missingIdx !== -1) {
    const el = document.getElementById(`qCard_${missingIdx}`);
    el.classList.add('ring-2', 'ring-rose-500');
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    showToast(isTextMode ? `กรุณาพิมพ์คำตอบข้อที่ ${missingIdx + 1} ให้ครบก่อนส่ง` : `กรุณาตอบข้อที่ ${missingIdx + 1} ให้ครบก่อนส่ง`, true);
    return;
  }

  if (sType === 'who_is_it' && !isTextMode && appData.config.preventSameVoteAll && answers.length >= 5) {
    const signatures = answers.map(a => Array.isArray(a) ? [...a].sort().join(',') : String(a));
    const allIdentical = signatures.every(sig => sig === signatures[0] && sig !== 'ไม่มี');
    if (allIdentical) {
      showToast('กรุณาเลือกเพื่อนให้ตรงกับคำถามแต่ละข้อ (ห้ามเลือกชื่อชุดเดิมเหมือนกันทุกข้อ)', true);
      return;
    }
  }

  const normalizedAnswers = isSingleChoiceMode
    ? answers.map(a => (typeof a === 'string' ? a.trim() : (Array.isArray(a) ? a.join(', ') : '')))
    : answers;

  let computedScore = null;
  let computedMaxScore = null;
  const quizReviewItems = [];
  if (sType === 'quiz') {
    computedScore = 0;
    computedMaxScore = 0;
    appData.questions.forEach((qObj, idx) => {
      const pts = Number(qObj.points) || 1;
      const ans = normalizedAnswers[idx] || '';
      const corr = (qObj.correctAnswer || '').trim();
      const isCorrect = corr && ans === corr;
      computedMaxScore += pts;
      if (isCorrect) computedScore += pts;
      quizReviewItems.push({ title: qObj.title, ans, corr, isCorrect, pts });
    });
  }

  const btn = document.getElementById('submitBtn');
  btn.disabled = true;
  btn.textContent = 'กำลังบันทึกข้อมูล...';

  try {
    let satDeviceFp = '';
    let satUsedToken = '';

    const defaultBtnLabel = sType === 'quiz' ? 'ส่งคำตอบแบบทดสอบ ✓' : 'ส่งแบบประเมินความพึงพอใจ ✓';

    if (sType === 'satisfaction') {
      // 1. ล็อกเครื่อง (localStorage + Cookie)
      if (appData.config.satLockDevice && hasSatLocalDeviceLock()) {
        showToast('อุปกรณ์นี้ได้ส่งแบบประเมินรอบนี้ไปแล้ว ไม่สามารถส่งซ้ำได้', true);
        btn.disabled = false;
        btn.textContent = defaultBtnLabel;
        return;
      }

      // 2. ตั้งเวลาขั้นต่ำก่อนส่ง (Anti-Spam Timer)
      const minSec = Number(appData.config.satMinSeconds) || 0;
      if (minSec > 0) {
        const elapsedSec = Math.floor((Date.now() - satFormOpenedAtMs) / 1000);
        if (elapsedSec < minSec) {
          showToast(`กรุณาอ่านและประเมินอย่างน้อย ${minSec} วินาที (เหลืออีก ${minSec - elapsedSec} วินาที)`, true);
          btn.disabled = false;
          btn.textContent = defaultBtnLabel;
          return;
        }
      }

      // 3. ลายนิ้วมืออุปกรณ์ (Device Fingerprint)
      if (appData.config.satUseFingerprint) {
        satDeviceFp = computeSimpleDeviceFingerprint();
        if (satDeviceFp) {
          const { data: fpExist } = await db
            .from('responses')
            .select('id')
            .eq('session_id', activeSessionId)
            .eq('device_fingerprint', satDeviceFp)
            .limit(1);
          if (fpExist && fpExist.length > 0) {
            setSatLocalDeviceLock();
            syncSatAntiSpamUI();
            showToast('ตรวจพบว่าอุปกรณ์นี้ส่งแบบประเมินรอบนี้ไปแล้ว', true);
            return;
          }
        }
      }
    }

    if (sType === 'satisfaction' || sType === 'quiz') {
      // 4. ยืนยันสิทธิ์ด้วยรหัส PIN (ใช้ได้ทั้งโหมดแบบประเมินและแบบทดสอบ)
      if (appData.config.satRequirePin) {
        const pinVal = getSatPinInputValue();
        if (!pinVal) {
          btn.disabled = false;
          btn.textContent = defaultBtnLabel;
          openSatVerifyPopup();
          return;
        }
        const { data: pinOk, error: pinRpcErr } = await db.rpc('verify_satisfaction_pin', {
          p_session_id: Number(activeSessionId),
          p_pin: pinVal
        });
        if (pinRpcErr || !pinOk) {
          showToast('รหัส PIN ไม่ถูกต้องหรือไม่พบในรายชื่อรอบนี้', true);
          btn.disabled = false;
          btn.textContent = defaultBtnLabel;
          return;
        }
        satUsedToken = `pin:${pinVal}`;
        const { data: pinUsed } = await db
          .from('responses')
          .select('id')
          .eq('session_id', activeSessionId)
          .eq('used_token', satUsedToken)
          .limit(1);
        if (pinUsed && pinUsed.length > 0) {
          showToast('รหัส PIN นี้ถูกใช้งานไปแล้ว', true);
          btn.disabled = false;
          btn.textContent = defaultBtnLabel;
          return;
        }
      }

      // 5. รหัสสุ่มใช้ครั้งเดียว (One-Time Coupon Code — ใช้ได้ทั้งโหมดแบบประเมินและแบบทดสอบ)
      if (appData.config.satRequireCoupon) {
        const codeVal = getSatCouponInputValue();
        if (!codeVal) {
          btn.disabled = false;
          btn.textContent = defaultBtnLabel;
          openSatVerifyPopup();
          return;
        }
        const validCoupons = Array.isArray(appData.config.satCoupons) ? appData.config.satCoupons.map(c => String(c).toUpperCase()) : [];
        if (!validCoupons.includes(codeVal)) {
          showToast('รหัสสุ่มไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง', true);
          btn.disabled = false;
          btn.textContent = defaultBtnLabel;
          return;
        }
        const coupToken = `coupon:${codeVal}`;
        const { data: coupUsed } = await db
          .from('responses')
          .select('id')
          .eq('session_id', activeSessionId)
          .eq('used_token', coupToken)
          .limit(1);
        if (coupUsed && coupUsed.length > 0) {
          showToast('รหัสสุ่มนี้ถูกใช้งานไปแล้ว ไม่สามารถใช้ซ้ำได้', true);
          btn.disabled = false;
          btn.textContent = defaultBtnLabel;
          return;
        }
        satUsedToken = satUsedToken ? `${satUsedToken}|${coupToken}` : coupToken;
      }
    }

    if (sType === 'satisfaction' && satChosenRoom) {
      const { limit } = getSatisfactionRoomQuota(satChosenRoom);
      if (limit > 0) {
        const { count: liveCount, error: cntErr } = await db
          .from('responses')
          .select('id', { count: 'exact', head: true })
          .eq('session_id', activeSessionId)
          .eq('classroom', satChosenRoom);
        if (!cntErr && typeof liveCount === 'number' && liveCount >= limit) {
          if (appData.roomResponseCounts) appData.roomResponseCounts[satChosenRoom] = liveCount;
          satFormOpenedAtMs = Date.now();
  setupSatisfactionRoomUI();
  syncSatAntiSpamUI();
          showToast(`ห้อง ${satChosenRoom} ส่งแบบประเมินครบจำนวน ${limit} คนแล้ว ไม่สามารถส่งเพิ่มได้`, true);
          return;
        }
      }
    }

    if (sType !== 'satisfaction' && !appData.config.allowDuplicateSubmit && selectedStudent) {
      const { data: exist } = await db
        .from('responses')
        .select('id')
        .eq('session_id', activeSessionId)
        .eq('classroom', selectedStudent.classroom)
        .eq('full_name', selectedStudent.fullName)
        .limit(1);
      if (exist && exist.length > 0) {
        showToast('รายชื่อนี้ได้ส่งแบบสอบถามไปแล้ว', true);
        btn.disabled = false;
        btn.textContent = 'ส่งแบบสอบถาม ✓';
        return;
      }
    }

    if (sType !== 'satisfaction' && selectedStudent && appData.config.useNickname !== false && userNickname) {
      await db.from('students').update({ nickname: userNickname }).eq('id', selectedStudent.id);
      selectedStudent.nickname = userNickname;
    }

    const insertPayload = {
      session_id: activeSessionId,
      classroom: sType === 'satisfaction' ? (satChosenRoom || 'ไม่ระบุห้อง') : (selectedStudent?.classroom || ''),
      no: sType === 'satisfaction' ? '' : (selectedStudent?.no || ''),
      prefix: '',
      full_name: sType === 'satisfaction' ? 'ผู้ประเมิน (ไม่ระบุชื่อ)' : (selectedStudent?.fullName || ''),
      nickname: sType === 'satisfaction' ? '' : (userNickname || ''),
      answers: normalizedAnswers
    };
    if (sType === 'quiz') {
      insertPayload.score = computedScore;
      insertPayload.max_score = computedMaxScore;
      insertPayload.tab_switch_count = Number(quizTabSwitchCount) || 0;
      insertPayload.time_spent_seconds = quizStartedAtMs ? Math.max(1, Math.floor((Date.now() - quizStartedAtMs) / 1000)) : 0;
    }
    if (satDeviceFp) insertPayload.device_fingerprint = satDeviceFp;
    if (satUsedToken) insertPayload.used_token = satUsedToken;

    let { error } = await db.from('responses').insert([insertPayload]);
    if (error && /column|schema cache/i.test(error.message || '')) {
      const safePayload = { ...insertPayload };
      delete safePayload.tab_switch_count;
      delete safePayload.time_spent_seconds;
      const retryIns = await db.from('responses').insert([safePayload]);
      error = retryIns.error;
    }

    if (error) throw error;
    if (typeof stopQuizExamMonitor === 'function') stopQuizExamMonitor();

    if (appData.config.webhookUrl && appData.config.webhookNotifyOnSubmit && typeof triggerSubmitWebhook === 'function') {
      triggerSubmitWebhook(sType, insertPayload, computedScore, computedMaxScore);
    }

    if (sType === 'satisfaction') {
      if (appData.config.satLockDevice) setSatLocalDeviceLock();
      if (appData.config.satLockRoom && satChosenRoom) {
        try { localStorage.setItem(getSatDeviceRoomLockKey(), satChosenRoom); } catch (_) {}
      }
    }
    localStorage.removeItem(getDraftKey());
    document.getElementById('step2').classList.add('hidden');
    document.getElementById('progressContainer').classList.add('hidden');

    const s3Title = document.getElementById('step3Title');
    const s3Sub = document.getElementById('step3Subtitle');
    const quizBox = document.getElementById('quizResultSummaryBox');
    if (sType === 'quiz') {
      if (s3Title) s3Title.textContent = 'ส่งคำตอบแบบทดสอบเรียบร้อย!';
      if (s3Sub) s3Sub.textContent = 'ระบบตรวจคำตอบและบันทึกคะแนนเรียบร้อยแล้ว';
      if (quizBox) {
        if (appData.config.showQuizResult !== false) {
          const pct = computedMaxScore > 0 ? Math.round((computedScore / computedMaxScore) * 100) : 0;
          const itemsHtml = quizReviewItems.map((it, i) => `
            <div class="flex items-start justify-between gap-2 text-xs py-1.5 border-b border-indigo-100 dark:border-indigo-900/60 last:border-0">
              <span class="text-slate-700 dark:text-slate-200">${i + 1}. ${escapeHtml(it.title)}</span>
              <span class="shrink-0 font-bold ${it.isCorrect ? 'text-emerald-600' : 'text-rose-600'}">
                ${it.isCorrect ? `✓ ตอบ ${escapeHtml(it.ans)}` : `✕ ตอบ ${escapeHtml(it.ans || '-')} (เฉลย ${escapeHtml(it.corr || '-')})`}
              </span>
            </div>
          `).join('');
          quizBox.innerHTML = `
            <div class="text-center pb-2 border-b border-indigo-200 dark:border-indigo-800">
              <div class="text-xs font-semibold text-indigo-600 dark:text-indigo-300">คะแนนสอบของคุณ</div>
              <div class="text-3xl font-extrabold text-indigo-700 dark:text-indigo-200 mt-0.5">${computedScore} <span class="text-base font-normal text-slate-500">/ ${computedMaxScore} คะแนน (${pct}%)</span></div>
            </div>
            <div class="max-h-56 overflow-y-auto pr-1">${itemsHtml}</div>
          `;
          quizBox.classList.remove('hidden');
        } else {
          quizBox.innerHTML = '<div class="text-center text-xs text-slate-600 dark:text-slate-300">ครูผู้สอนปิดการแสดงคะแนนทันทีหลังสอบ ระบบบันทึกคำตอบของคุณเรียบร้อยแล้ว</div>';
          quizBox.classList.remove('hidden');
        }
      }
    } else if (sType === 'satisfaction') {
      if (s3Title) s3Title.textContent = 'ส่งแบบประเมินความพึงพอใจเรียบร้อย!';
      if (s3Sub) s3Sub.textContent = 'ขอบคุณสำหรับความคิดเห็นและผลการประเมินของคุณ';
      quizBox?.classList.add('hidden');
    } else {
      if (s3Title) s3Title.textContent = 'ส่งแบบสอบถามเรียบร้อย!';
      if (s3Sub) s3Sub.textContent = 'ข้อมูลของคุณถูกบันทึกลงฐานข้อมูลเรียบร้อยแล้ว';
      quizBox?.classList.add('hidden');
    }

    document.getElementById('step3').classList.remove('hidden');
    window.scrollTo({ top: 0, behavior: 'smooth' });

    if (typeof confetti === 'function') {
      confetti({ particleCount: 90, spread: 70, origin: { y: 0.6 } });
    }
  } catch (err) {
    showToast('ส่งไม่สำเร็จ: ' + err.message, true);
    btn.disabled = false;
    btn.textContent = 'ส่งแบบสอบถาม ✓';
  }
}

// ================= Student Result Portal (Radar Chart) =================
function populateMyStatsStudents(preserveSelection = false) {
  const sel = document.getElementById('myStatsStudentSelect');
  const prevVal = preserveSelection ? sel.value : '';
  sel.innerHTML = '<option value="">-- เลือกชื่อของคุณ --</option>';
  appData.allStudents.forEach((s, idx) => {
    const opt = document.createElement('option');
    opt.value = idx;
    opt.textContent = `${appData.classrooms.length > 1 ? '[' + String(s.classroom || '') + '] ' : ''}${getFullDisplayName(s)}${(appData.config.useNickname !== false && s.nickname) ? ' (' + String(s.nickname) + ')' : ''}`;
    sel.appendChild(opt);
  });
  if (preserveSelection && prevVal !== '' && sel.querySelector(`option[value="${prevVal}"]`)) {
    sel.value = prevVal;
  }
}

function openMyStatsModal() {
  const sType = appData.config.sessionType || 'who_is_it';
  if (sType !== 'who_is_it' && appData.config.showQuizResult === false && sType === 'quiz') {
    return showToast('ครูยังไม่เปิดให้ดูผลคะแนนในขณะนี้', true);
  }
  if (sType === 'who_is_it' && appData.config.allowMyStats === false) {
    return showToast('ครูยังไม่เปิดให้ดูผลคะแนนในขณะนี้', true);
  }

  const titleEl = document.getElementById('myStatsModalTitle');
  const btnEl = document.getElementById('myStatsSubmitBtn');
  if (sType === 'quiz') {
    if (titleEl) titleEl.textContent = '📝 ตรวจสอบคะแนนแบบทดสอบของฉัน';
    if (btnEl) btnEl.textContent = 'ดูคะแนนสอบของฉัน';
  } else if (sType === 'satisfaction') {
    if (titleEl) titleEl.textContent = '⭐ ตรวจสอบคำตอบแบบประเมินของฉัน';
    if (btnEl) btnEl.textContent = 'ดูคำตอบประเมินของฉัน';
  } else {
    if (titleEl) titleEl.textContent = '🏅 ตรวจสอบจุดเด่นของฉัน (ผลโหวตจากเพื่อน)';
    if (btnEl) btnEl.textContent = 'ดูผลคะแนนของฉัน';
  }

  document.getElementById('myStatsPinInput').classList.toggle('hidden', !appData.config.requireStudentPin);
  document.getElementById('myStatsModal').classList.remove('hidden');
}

function closeMyStatsModal() {
  document.getElementById('myStatsModal').classList.add('hidden');
}

async function loadMyStats(silent = false) {
  const idx = document.getElementById('myStatsStudentSelect').value;
  if (idx === '') {
    if (!silent) showToast('กรุณาเลือกชื่อของคุณก่อน', true);
    return;
  }
  const st = appData.allStudents[Number(idx)];
  if (!st) return;

  if (appData.config.requireStudentPin) {
    const pin = document.getElementById('myStatsPinInput').value.trim();
    if (!pin) {
      if (!silent) showToast('กรุณากรอกรหัส PIN', true);
      return;
    }
    try {
      const { data: isPinValid, error: pinErr } = await db.rpc('check_student_pin', {
        p_student_id: Number(st.id),
        p_pin: pin
      });
      if (pinErr || !isPinValid) {
        if (!silent) showToast('รหัส PIN ไม่ถูกต้อง', true);
        return;
      }
    } catch (_) {
      if (!silent) showToast('ไม่สามารถตรวจสอบรหัส PIN ได้ในขณะนี้', true);
      return;
    }
  }

  const targetLabel = getStudentDisplayName(st);
  const shortReal = getShortRealName(st.fullName);
  const matchNames = new Set([targetLabel, shortReal, st.nickname].filter(Boolean));

  const sType = appData.config.sessionType || 'who_is_it';
  const chartWrap = document.getElementById('myRadarChart')?.closest('.h-64, .relative, div') || null;

  if (sType === 'quiz' || sType === 'satisfaction') {
    const { data: myRespData, error } = await db
      .from('responses')
      .select('answers, created_at')
      .eq('session_id', activeSessionId)
      .eq('full_name', st.fullName)
      .order('id', { ascending: false })
      .limit(1);

    if (error) {
      if (!silent) showToast('โหลดข้อมูลไม่สำเร็จ: ' + error.message, true);
      return;
    }

    const latestResp = (myRespData && myRespData[0]) || null;
    const ansArr = Array.isArray(latestResp?.answers) ? latestResp.answers : [];
    document.getElementById('myStatsResultBox').classList.remove('hidden');
    if (chartWrap) chartWrap.classList.add('hidden');

    if (sType === 'quiz') {
      let gotScore = 0;
      let fullScore = 0;
      const rowsHtml = appData.questions.map((q, i) => {
        const pts = Number(q.points) || 1;
        fullScore += pts;
        const picked = String(ansArr[i] || '').trim();
        const corr = String(q.correctAnswer || '').trim();
        const ok = corr && picked === corr;
        if (ok) gotScore += pts;
        return `
          <div class="flex justify-between items-center bg-slate-50 dark:bg-slate-800 px-3 py-2 rounded-lg gap-2">
            <span class="text-xs">${escapeHtml(q.title)}</span>
            <span class="font-bold shrink-0 text-xs ${ok ? 'text-emerald-600' : 'text-rose-600'}">
              ${latestResp ? (ok ? `✓ ตอบ ${escapeHtml(picked)} (+${pts})` : `✕ ตอบ ${escapeHtml(picked || '-')} (เฉลย ${escapeHtml(corr || '-')})`) : 'ยังไม่ส่ง'}
            </span>
          </div>
        `;
      }).join('');
      const pct = fullScore > 0 ? Math.round((gotScore / fullScore) * 100) : 0;
      document.getElementById('myTotalVotes').textContent = latestResp ? `${gotScore} / ${fullScore} คะแนน` : 'ยังไม่ส่งข้อสอบ';
      document.getElementById('myTopTrait').textContent = latestResp ? `คิดเป็น ${pct}% (${pct >= 50 ? 'ผ่านเกณฑ์' : 'ไม่ผ่านเกณฑ์'})` : 'กรุณาทำแบบทดสอบและกดส่งก่อน';
      document.getElementById('myBreakdownList').innerHTML = rowsHtml;
    } else {
      const ratingVals = [];
      const rowsHtml = appData.questions.map((q, i) => {
        const picked = String(ansArr[i] || '').trim();
        const isComment = (q.questionType || 'rating') === 'comment';
        const num = Number(picked);
        if (!isComment && num >= 1 && num <= 5) ratingVals.push(num);
        return `
          <div class="flex justify-between items-center bg-slate-50 dark:bg-slate-800 px-3 py-2 rounded-lg gap-2">
            <span class="text-xs">${escapeHtml(q.title)}</span>
            <span class="font-bold text-indigo-600 dark:text-indigo-400 shrink-0 text-xs">
              ${latestResp ? (isComment ? (picked || '-') : (picked ? `${picked} / 5 คะแนน` : '-')) : 'ยังไม่ประเมิน'}
            </span>
          </div>
        `;
      }).join('');
      const avgVal = ratingVals.length > 0 ? (ratingVals.reduce((a, b) => a + b, 0) / ratingVals.length).toFixed(2) : '0.00';
      document.getElementById('myTotalVotes').textContent = latestResp ? `เฉลี่ย ${avgVal} / 5.00` : 'ยังไม่ส่งประเมิน';
      document.getElementById('myTopTrait').textContent = latestResp ? `ประเมินครบ ${ratingVals.length} ด้าน` : 'กรุณาส่งแบบประเมินก่อน';
      document.getElementById('myBreakdownList').innerHTML = rowsHtml;
    }
    return;
  }

  if (chartWrap) chartWrap.classList.remove('hidden');

  const { data: respData, error } = await db
    .from('responses')
    .select('answers')
    .eq('session_id', activeSessionId)
    .eq('classroom', st.classroom);

  if (error) {
    if (!silent) showToast('โหลดข้อมูลไม่สำเร็จ: ' + error.message, true);
    return;
  }

  const scores = new Array(appData.questions.length).fill(0);
  (respData || []).forEach(r => {
    const arr = Array.isArray(r.answers) ? r.answers : [];
    arr.forEach((picks, qIdx) => {
      if (Array.isArray(picks) && picks.some(p => matchNames.has(p)) && qIdx < scores.length) {
        scores[qIdx] += 1;
      }
    });
  });

  const total = scores.reduce((a, b) => a + b, 0);
  document.getElementById('myTotalVotes').textContent = `${total} คะแนน`;

  let maxVal = 0;
  let bestTrait = 'ยังไม่มีคะแนนโหวต';
  scores.forEach((sc, i) => {
    if (sc > maxVal) {
      maxVal = sc;
      bestTrait = `เด่นที่สุด: ${appData.questions[i].title} (${sc} โหวต)`;
    }
  });
  document.getElementById('myTopTrait').textContent = bestTrait;
  document.getElementById('myStatsResultBox').classList.remove('hidden');

  const ctx = document.getElementById('myRadarChart').getContext('2d');
  if (myRadarInstance) myRadarInstance.destroy();
  myRadarInstance = new Chart(ctx, {
    type: 'radar',
    data: {
      labels: appData.questions.map((_, i) => `ข้อ ${i + 1}`),
      datasets: [{
        label: `คะแนนโหวตของ ${targetLabel}`,
        data: scores,
        backgroundColor: 'rgba(79, 70, 229, 0.22)',
        borderColor: '#4F46E5',
        pointBackgroundColor: '#4F46E5',
        borderWidth: 2
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: { r: { beginAtZero: true, ticks: { precision: 0 } } }
    }
  });

  document.getElementById('myBreakdownList').innerHTML = appData.questions.map((q, i) => `
    <div class="flex justify-between items-center bg-slate-50 dark:bg-slate-800 px-3 py-1.5 rounded-lg">
      <span>${escapeHtml(q.title)}</span>
      <span class="font-bold text-indigo-600 dark:text-indigo-400 shrink-0 ml-2">${Number(scores[i] || 0)} คะแนน</span>
    </div>
  `).join('');
}

// ================= QR Code Share =================
function getSurveyUrl() {
  const base = window.location.href.split('?')[0].split('#')[0];
  if (selectedClassroom && selectedClassroom !== 'ALL') {
    return `${base}?room=${encodeURIComponent(selectedClassroom)}`;
  }
  return base;
}

function openPublicQrModal() {
  const url = getSurveyUrl();
  document.getElementById('publicQrUrlText').textContent = url;
  document.getElementById('publicQrImg').src =
    `https://api.qrserver.com/v1/create-qr-code/?size=300x300&margin=10&data=${encodeURIComponent(url)}`;
  document.getElementById('publicQrModal').classList.remove('hidden');
}

function closePublicQrModal() {
  document.getElementById('publicQrModal').classList.add('hidden');
}

function copySurveyLink() {
  navigator.clipboard.writeText(getSurveyUrl()).then(() => {
    showToast('คัดลอกลิงก์เรียบร้อยแล้ว');
  });
}

function escapeHtml(str) {
  return String(str ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeJs(str) {
  return String(str).replace(/'/g, "\\'");
}


let qrScannerStream = null;
let qrScannerRafId = null;
let qrCameraFacingMode = 'environment';
let qrScanHandled = false;

async function openQrScannerModal() {
  const modal = document.getElementById('qrScannerModal');
  const statusEl = document.getElementById('qrScannerStatus');
  if (!modal) return;
  qrScanHandled = false;
  modal.classList.remove('hidden');
  if (statusEl) statusEl.textContent = 'กำลังขอสิทธิ์เปิดกล้อง...';
  await startQrCameraStream();
}

async function pickMainRearCameraDeviceId() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return null;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const backCams = devices.filter(d => d.kind === 'videoinput' && /back|rear|environment|กล้องหลัง/i.test(d.label || ''));
    if (!backCams.length) return null;
    const nonUltraWide = backCams.filter(d => !/ultra|wide\s*angle|0\.5|0\.6|macro|tele/i.test(d.label || ''));
    const pool = nonUltraWide.length ? nonUltraWide : backCams;
    const exactMain = pool.find(d => /main|primary|wide|กล้องหลัก|1x/i.test(d.label || ''));
    return (exactMain || pool[0]).deviceId || null;
  } catch (_) {
    return null;
  }
}

async function startQrCameraStream() {
  stopQrCameraStream(false);
  const video = document.getElementById('qrCameraVideo');
  const statusEl = document.getElementById('qrScannerStatus');
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !video) {
    if (statusEl) statusEl.textContent = 'อุปกรณ์นี้ไม่รองรับการเปิดกล้องผ่านเบราว์เซอร์';
    return;
  }
  try {
    let videoConstraint = { facingMode: { ideal: qrCameraFacingMode } };
    if (qrCameraFacingMode === 'environment') {
      const mainCamId = await pickMainRearCameraDeviceId();
      if (mainCamId) {
        videoConstraint = { deviceId: { exact: mainCamId } };
      }
    }
    qrScannerStream = await navigator.mediaDevices.getUserMedia({
      video: videoConstraint,
      audio: false
    });
    const track = qrScannerStream.getVideoTracks()[0];
    if (track && typeof track.getCapabilities === 'function') {
      const caps = track.getCapabilities();
      if (caps.zoom && typeof track.applyConstraints === 'function') {
        const targetZoom = Math.min(caps.zoom.max || 1, Math.max(caps.zoom.min || 1, 1));
        await track.applyConstraints({ advanced: [{ zoom: targetZoom }] }).catch(() => {});
      }
    }
    video.srcObject = qrScannerStream;
    await video.play();
    if (statusEl) statusEl.textContent = 'นำ QR Code ให้อยู่ในกรอบกล้อง';
    qrScannerRafId = requestAnimationFrame(scanQrFrameLoop);
  } catch (err) {
    if (qrCameraFacingMode === 'environment') {
      try {
        qrScannerStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false
        });
        video.srcObject = qrScannerStream;
        await video.play();
        if (statusEl) statusEl.textContent = 'นำ QR Code ให้อยู่ในกรอบกล้อง';
        qrScannerRafId = requestAnimationFrame(scanQrFrameLoop);
        return;
      } catch (_) {}
    }
    if (statusEl) statusEl.textContent = 'ไม่สามารถเปิดกล้องได้: ' + (err.message || 'กรุณาอนุญาตสิทธิ์กล้อง');
  }
}

function stopQrCameraStream(hideModal = true) {
  if (qrScannerRafId) {
    cancelAnimationFrame(qrScannerRafId);
    qrScannerRafId = null;
  }
  if (qrScannerStream) {
    qrScannerStream.getTracks().forEach(t => t.stop());
    qrScannerStream = null;
  }
  const video = document.getElementById('qrCameraVideo');
  if (video) {
    video.pause();
    video.srcObject = null;
  }
  if (hideModal) {
    document.getElementById('qrScannerModal')?.classList.add('hidden');
  }
}

function closeQrScannerModal() {
  stopQrCameraStream(true);
}

async function switchQrCameraFacing() {
  qrCameraFacingMode = (qrCameraFacingMode === 'environment') ? 'user' : 'environment';
  const statusEl = document.getElementById('qrScannerStatus');
  if (statusEl) statusEl.textContent = 'กำลังสลับกล้อง...';
  await startQrCameraStream();
}

function scanQrFrameLoop() {
  if (qrScanHandled) return;
  const video = document.getElementById('qrCameraVideo');
  const canvas = document.getElementById('qrCameraCanvas');
  if (!video || !canvas || video.readyState < 2 || typeof window.jsQR !== 'function') {
    qrScannerRafId = requestAnimationFrame(scanQrFrameLoop);
    return;
  }
  const w = video.videoWidth || 640;
  const h = video.videoHeight || 480;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(video, 0, 0, w, h);
  const imgData = ctx.getImageData(0, 0, w, h);
  const code = window.jsQR(imgData.data, w, h, { inversionAttempts: 'dontInvert' });
  if (code && code.data && String(code.data).trim()) {
    qrScanHandled = true;
    handleScannedQrPayload(String(code.data).trim());
    return;
  }
  qrScannerRafId = requestAnimationFrame(scanQrFrameLoop);
}

async function handleScannedQrPayload(rawValue) {
  stopQrCameraStream(true);
  try {
    let parsedUrl = null;
    try {
      parsedUrl = new URL(rawValue, window.location.origin);
    } catch (_) {
      parsedUrl = null;
    }

    if (parsedUrl && parsedUrl.searchParams) {
      const sessParam = parseInt(parsedUrl.searchParams.get('session') || '', 10);
      const roomParam = (parsedUrl.searchParams.get('room') || '').trim().slice(0, 60);
      const stParam = parseInt(parsedUrl.searchParams.get('st') || '', 10);

      if (Number.isFinite(sessParam) && sessParam > 0 && sessParam !== Number(activeSessionId)) {
        const nextUrl = new URL(window.location.href);
        nextUrl.searchParams.set('session', String(sessParam));
        if (roomParam) nextUrl.searchParams.set('room', roomParam);
        else nextUrl.searchParams.delete('room');
        if (Number.isFinite(stParam) && stParam > 0) nextUrl.searchParams.set('st', String(stParam));
        else nextUrl.searchParams.delete('st');
        window.location.href = nextUrl.toString();
        return;
      }

      if (roomParam) {
        lockedRoomFromUrl = roomParam;
        setupClassroomDropdown();
      }
      if (Number.isFinite(stParam) && stParam > 0) {
        preselectedStudentIdFromUrl = stParam;
        applyPreselectedStudentFromQr();
        return;
      }
      if (roomParam) {
        showToast(`สแกน QR เข้าห้อง ${roomParam} เรียบร้อยแล้ว`);
        return;
      }
    }

    // กรณี QR เป็นรหัสห้องหรือชื่อนักเรียนโดยตรง
    const matchedStudent = appData.allStudents.find(s =>
      String(s.id) === rawValue ||
      String(s.fullName || '').trim() === rawValue ||
      getFullDisplayName(s) === rawValue
    );
    if (matchedStudent) {
      preselectedStudentIdFromUrl = matchedStudent.id;
      applyPreselectedStudentFromQr();
      return;
    }

    const matchedRoom = appData.allStudents.find(s => String(s.classroom || '').trim() === rawValue);
    if (matchedRoom) {
      lockedRoomFromUrl = matchedRoom.classroom;
      setupClassroomDropdown();
      showToast(`สแกน QR เข้าห้อง ${matchedRoom.classroom} เรียบร้อยแล้ว`);
      return;
    }

    showToast('สแกน QR สำเร็จ: ' + rawValue);
  } catch (err) {
    showToast('อ่านข้อมูล QR ไม่สำเร็จ: ' + err.message, true);
  }
}


let lastStudentOpenNotifAt = 0;

async function requestStudentNotificationPermission() {
  if (!('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  if (Notification.permission === 'denied') return 'denied';
  try {
    return await Notification.requestPermission();
  } catch (_) {
    return 'default';
  }
}

async function triggerLocalMobileNotification(title, body, tag = 'who-is-it', targetUrl = './index.html') {
  try {
    if (navigator.vibrate) {
      navigator.vibrate([120, 60, 120]);
    }
  } catch (_) {}

  if (!('Notification' in window)) return;
  if (Notification.permission === 'default') {
    await requestStudentNotificationPermission();
  }
  if (Notification.permission !== 'granted') return;

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, {
          body,
          tag,
          renotify: true,
          icon: 'https://cdn-icons-png.flaticon.com/512/3407/3407022.png',
          badge: 'https://cdn-icons-png.flaticon.com/512/3407/3407022.png',
          data: { url: targetUrl }
        });
        return;
      }
    }
    const n = new Notification(title, {
      body,
      tag,
      icon: 'https://cdn-icons-png.flaticon.com/512/3407/3407022.png'
    });
    n.onclick = () => {
      window.focus();
      n.close();
    };
  } catch (_) {}
}


// ================= รูปโปรไฟล์นักเรียน (Student Side) =================
function updateStudentAvatarCardUI() {
  const card = document.getElementById('studentAvatarCard');
  if (!card) return;
  if (!selectedStudent) {
    card.classList.add('hidden');
    return;
  }
  card.classList.remove('hidden');
  const imgEl = document.getElementById('studentAvatarImg');
  const fbEl = document.getElementById('studentAvatarFallback');
  const nameEl = document.getElementById('studentAvatarName');
  const rmBtn = document.getElementById('studentAvatarRemoveBtn');

  if (nameEl) nameEl.textContent = getFullDisplayName(selectedStudent);
  if (selectedStudent.avatarUrl) {
    if (imgEl) { imgEl.src = selectedStudent.avatarUrl; imgEl.classList.remove('hidden'); }
    if (fbEl) fbEl.classList.add('hidden');
    if (rmBtn) rmBtn.classList.remove('hidden');
  } else {
    if (imgEl) { imgEl.src = ''; imgEl.classList.add('hidden'); }
    if (fbEl) {
      fbEl.textContent = (selectedStudent.nickname || selectedStudent.fullName || '👤').trim().charAt(0);
      fbEl.classList.remove('hidden');
    }
    if (rmBtn) rmBtn.classList.add('hidden');
  }
}

function compressStudentSelfAvatar(file, size = 180, quality = 0.8) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) return reject(new Error('กรุณาเลือกไฟล์รูปภาพ'));
    const reader = new FileReader();
    reader.onload = (evt) => {
      const img = new Image();
      img.onload = () => {
        try {
          const sw = img.naturalWidth || img.width;
          const sh = img.naturalHeight || img.height;
          const side = Math.min(sw, sh);
          const sx = Math.max(0, (sw - side) / 2);
          const sy = Math.max(0, (sh - side) / 2);
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, size, size);
          ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
          resolve(canvas.toDataURL('image/jpeg', quality));
        } catch (err) {
          reject(err);
        }
      };
      img.onerror = () => reject(new Error('ไม่สามารถอ่านไฟล์รูปภาพนี้ได้'));
      img.src = String(evt.target.result || '');
    };
    reader.onerror = () => reject(new Error('อ่านไฟล์ไม่สำเร็จ'));
    reader.readAsDataURL(file);
  });
}

async function handleStudentSelfAvatarUpload(event) {
  const file = event?.target?.files?.[0];
  if (!file || !selectedStudent) return;
  try {
    const dataUrl = await compressStudentSelfAvatar(file, 180, 0.8);
    const { error } = await db.from('students').update({ avatar_url: dataUrl }).eq('id', selectedStudent.id);
    if (error) throw error;
    selectedStudent.avatarUrl = dataUrl;
    const foundAll = appData.allStudents.find(s => s.id === selectedStudent.id);
    if (foundAll) foundAll.avatarUrl = dataUrl;
    updateStudentAvatarCardUI();
    showToast('บันทึกรูปโปรไฟล์เรียบร้อยแล้ว');
  } catch (err) {
    showToast('อัปโหลดรูปโปรไฟล์ไม่สำเร็จ: ' + err.message, true);
  } finally {
    if (event?.target) event.target.value = '';
  }
}

async function removeStudentSelfAvatar() {
  if (!selectedStudent) return;
  try {
    const { error } = await db.from('students').update({ avatar_url: '' }).eq('id', selectedStudent.id);
    if (error) throw error;
    selectedStudent.avatarUrl = '';
    const foundAll = appData.allStudents.find(s => s.id === selectedStudent.id);
    if (foundAll) foundAll.avatarUrl = '';
    updateStudentAvatarCardUI();
    showToast('ลบรูปโปรไฟล์เรียบร้อยแล้ว');
  } catch (err) {
    showToast('ลบรูปโปรไฟล์ไม่สำเร็จ: ' + err.message, true);
  }
}


// ================= ติดต่อผู้พัฒนา (v61) =================
function openContactDevModal() {
  const nameEl = document.getElementById('devMsgName');
  const roomEl = document.getElementById('devMsgRoom');
  if (typeof selectedStudent !== 'undefined' && selectedStudent) {
    if (nameEl && !nameEl.value) nameEl.value = selectedStudent.fullName || '';
    if (roomEl && !roomEl.value) roomEl.value = selectedStudent.classroom || '';
  }
  document.getElementById('contactDevModal')?.classList.remove('hidden');
}

function closeContactDevModal() {
  document.getElementById('contactDevModal')?.classList.add('hidden');
}

async function submitContactDevMessage(pageSource = 'index') {
  const role = document.getElementById('devMsgRole')?.value || 'นักเรียน';
  const topic = document.getElementById('devMsgTopic')?.value || 'แจ้งปัญหาการใช้งาน';
  const sender_name = (document.getElementById('devMsgName')?.value || '').trim();
  const classroom = (document.getElementById('devMsgRoom')?.value || '').trim();
  const contact_info = (document.getElementById('devMsgContact')?.value || '').trim();
  const message = (document.getElementById('devMsgText')?.value || '').trim();
  const btn = document.getElementById('devMsgSubmitBtn');

  if (!sender_name) return showToast('กรุณากรอกชื่อผู้ติดต่อ', true);
  if (!message) return showToast('กรุณากรอกรายละเอียดข้อความ', true);

  if (btn) { btn.disabled = true; btn.textContent = 'กำลังส่ง...'; }
  try {
    const { error } = await db.from('developer_messages').insert([{
      sender_role: role,
      sender_name,
      classroom,
      contact_info,
      topic,
      message,
      page_source: pageSource,
      status: 'unread'
    }]);
    if (error) throw error;
    document.getElementById('devMsgText').value = '';
    closeContactDevModal();
    showToast('ส่งข้อความถึงผู้พัฒนาเรียบร้อยแล้ว ขอบคุณครับ!');
  } catch (err) {
    showToast('ส่งข้อความไม่สำเร็จ: ' + (err.message || err), true);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'ส่งข้อความถึงผู้พัฒนา'; }
  }
}

function applySatisfactionStep1UI() {
  const isSat = (appData.config.sessionType || 'who_is_it') === 'satisfaction';
  const directBox = document.getElementById('satisfactionDirectBox');
  const idFields = document.getElementById('respondentIdentityFields');
  const hintEl = document.getElementById('step1Hint');
  if (!directBox || !idFields) return;

  directBox.classList.toggle('hidden', !isSat);
  idFields.classList.toggle('hidden', isSat);
  if (isSat && hintEl) {
    hintEl.textContent = 'ประเมินแบบไม่ระบุชื่อ • กดปุ่มด้านล่างเพื่อเข้าทำแบบประเมินความพึงพอใจได้ทันที';
  }
}

function onSatGradeChange() {
  const grade = document.getElementById('satGradeSelect')?.value || '';
  const secSel = document.getElementById('satSectionSelect');
  if (secSel) {
    const noSection = grade === 'ครู/บุคลากร' || grade === 'บุคคลทั่วไป';
    secSel.classList.toggle('hidden', noSection);
    if (noSection) secSel.value = '';
  }
  onSatClassroomChange();
}

function getSatisfactionSelectedRoom() {
  const sel = document.getElementById('satClassroomSelect');
  const picker = document.getElementById('satRoomPickerWrap');
  if (sel && !sel.classList.contains('hidden')) {
    return (sel.value || '').trim();
  }
  if (picker && !picker.classList.contains('hidden')) {
    const g = (document.getElementById('satGradeSelect')?.value || '').trim();
    const s = (document.getElementById('satSectionSelect')?.value || '').trim();
    if (!g) return '';
    if (g === 'ครู/บุคลากร' || g === 'บุคคลทั่วไป') return g;
    return s ? `${g}/${s}` : g;
  }
  return (lockedRoomFromUrl || '').trim();
}

function getSatisfactionRoomQuota(room) {
  const rm = (room || '').trim();
  const limit = Number(appData.roomStudentCounts?.[rm] || 0);
  const used = Number(appData.roomResponseCounts?.[rm] || 0);
  const isFull = limit > 0 && used >= limit;
  return { limit, used, isFull };
}

function getSatCouponQuotaInfo() {
  const needCoup = Boolean(appData.config.satRequireCoupon);
  const validCoupons = Array.isArray(appData.config.satCoupons)
    ? Array.from(new Set(appData.config.satCoupons.map(c => String(c).trim().toUpperCase()).filter(Boolean)))
    : [];
  if (!needCoup || validCoupons.length === 0) {
    return { active: false, total: 0, used: 0, remaining: 0 };
  }
  const usedSet = new Set(Array.isArray(appData.usedCouponList) ? appData.usedCouponList : []);
  const used = validCoupons.filter(c => usedSet.has(c)).length;
  const remaining = Math.max(0, validCoupons.length - used);
  return { active: true, total: validCoupons.length, used, remaining };
}

function onSatClassroomChange() {
  const rm = getSatisfactionSelectedRoom();
  const labelEl = document.getElementById('respondentLabel');
  if (labelEl) {
    labelEl.textContent = rm
      ? `⭐ แบบประเมินความพึงพอใจ • ห้อง ${rm} (ไม่ระบุชื่อ)`
      : '⭐ แบบประเมินความพึงพอใจ (ไม่ระบุชื่อ)';
  }
  const card = document.getElementById('satisfactionRoomCard');
  if (card && rm) card.classList.remove('ring-2', 'ring-rose-500');

  const statusEl = document.getElementById('satRoomQuotaStatus');
  const submitBtn = document.getElementById('submitBtn');
  const isSat = (appData.config.sessionType || 'who_is_it') === 'satisfaction';
  if (!isSat || !statusEl) return;

  const isDeviceLocked = Boolean(appData.config.satLockDevice) && hasSatLocalDeviceLock();
  const deviceLine = appData.config.satLockDevice
    ? (isDeviceLocked
      ? '📱 สิทธิ์ของอุปกรณ์นี้: เหลือ 0 / 1 สิทธิ์ (ใช้สิทธิ์ไปแล้ว)'
      : '📱 สิทธิ์ของอุปกรณ์นี้: เหลือ 1 / 1 สิทธิ์')
    : '📱 สิทธิ์ของอุปกรณ์นี้: ไม่จำกัดครั้ง';

  const coupInfo = getSatCouponQuotaInfo();
  const couponLine = coupInfo.active
    ? `🎟️ สิทธิ์รหัสคูปองรอบนี้: เหลือ ${coupInfo.remaining} / ${coupInfo.total} สิทธิ์ (ใช้แล้ว ${coupInfo.used})`
    : '';

  let roomLine = '';
  let isRoomFull = false;
  let limit = 0;
  let used = 0;

  if (rm) {
    const q = getSatisfactionRoomQuota(rm);
    limit = q.limit;
    used = q.used;
    isRoomFull = q.isFull;
    if (limit > 0) {
      const rem = Math.max(0, limit - used);
      roomLine = isRoomFull
        ? `🚫 ห้อง ${rm} ส่งครบแล้ว (${used}/${limit} คน • เหลือ 0 สิทธิ์)`
        : `📊 ห้อง ${rm} ส่งแล้ว ${used}/${limit} คน (เหลืออีก ${rem} สิทธิ์)`;
    } else {
      roomLine = `📊 ห้อง ${rm} ส่งแล้ว ${used} คน (ไม่จำกัดจำนวนคนในห้อง)`;
    }
  } else {
    const totalAllStudents = Object.values(appData.roomStudentCounts || {}).reduce((a, b) => a + Number(b || 0), 0);
    const totalAllResp = Number(appData.totalResponseCount || 0);
    if (totalAllStudents > 0) {
      const remAll = Math.max(0, totalAllStudents - totalAllResp);
      roomLine = `📊 ภาพรวมรอบนี้ส่งแล้ว ${totalAllResp}/${totalAllStudents} คน (เหลืออีก ${remAll} สิทธิ์)`;
    }
  }

  const lines = [roomLine, couponLine, deviceLine].filter(Boolean);
  const isBlockedByCoupon = coupInfo.active && coupInfo.remaining <= 0;
  const isAnyBlocked = isDeviceLocked || isRoomFull || isBlockedByCoupon;

  statusEl.classList.remove('hidden');
  if (isAnyBlocked) {
    statusEl.className = 'text-xs px-3 py-2.5 rounded-xl border font-semibold bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 space-y-1';
  } else {
    statusEl.className = 'text-xs px-3 py-2.5 rounded-xl border font-medium bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 space-y-1';
  }
  statusEl.innerHTML = lines.map(l => `<div>${escapeHtml(l)}</div>`).join('');

  if (submitBtn) {
    if (isDeviceLocked) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'อุปกรณ์นี้ใช้สิทธิ์ไปแล้ว (เหลือ 0 สิทธิ์)';
      submitBtn.classList.add('opacity-50', 'cursor-not-allowed');
    } else if (isRoomFull) {
      submitBtn.disabled = true;
      submitBtn.textContent = `ห้อง ${rm} ส่งครบจำนวนแล้ว (${used}/${limit} คน)`;
      submitBtn.classList.add('opacity-50', 'cursor-not-allowed');
    } else if (isBlockedByCoupon) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'สิทธิ์รหัสคูปองรอบนี้ถูกใช้ครบแล้ว (เหลือ 0 สิทธิ์)';
      submitBtn.classList.add('opacity-50', 'cursor-not-allowed');
    } else {
      submitBtn.disabled = false;
      submitBtn.textContent = 'ส่งแบบประเมินความพึงพอใจ ✓';
      submitBtn.classList.remove('opacity-50', 'cursor-not-allowed');
    }
  }
}

function getSatDeviceRoomLockKey() {
  return `who_is_it_sat_room_s${activeSessionId}`;
}

function setupSatisfactionRoomUI() {
  const card = document.getElementById('satisfactionRoomCard');
  const sel = document.getElementById('satClassroomSelect');
  const picker = document.getElementById('satRoomPickerWrap');
  const lockNote = document.getElementById('satRoomLockNote');
  if (!card || !sel || !picker) return;

  card.classList.remove('hidden');
  const rooms = Array.isArray(appData.classrooms) ? appData.classrooms : [];
  const lockRoomEnabled = Boolean(appData.config.satLockRoom);
  let savedDeviceRoom = '';
  if (lockRoomEnabled) {
    try { savedDeviceRoom = (localStorage.getItem(getSatDeviceRoomLockKey()) || '').trim(); } catch (_) {}
  }
  const effectiveLockedRoom = (lockedRoomFromUrl || savedDeviceRoom || '').trim();

  if (rooms.length > 0) {
    const prevVal = sel.value;
    sel.classList.remove('hidden');
    picker.classList.add('hidden');
    sel.innerHTML = '<option value="">-- กรุณาเลือกชั้นเรียน / ห้อง --</option>' +
      rooms.map(r => {
        const { limit, used, isFull } = getSatisfactionRoomQuota(r);
        const tag = limit > 0
          ? (isFull ? ` (ครบแล้ว ${used}/${limit} คน)` : ` (ส่งแล้ว ${used}/${limit} คน)`)
          : '';
        return `<option value="${escapeHtmlAttr(r)}">${escapeHtml(r)}${tag}</option>`;
      }).join('');

    if (effectiveLockedRoom && rooms.includes(effectiveLockedRoom)) {
      sel.value = effectiveLockedRoom;
      sel.disabled = true;
      if (lockNote) {
        lockNote.textContent = lockedRoomFromUrl
          ? `🔒 ล็อกห้อง ${effectiveLockedRoom} อัตโนมัติจาก QR Code`
          : `🔒 ล็อกห้อง ${effectiveLockedRoom} ในเครื่องนี้แล้ว (ไม่สามารถเปลี่ยนเป็นห้องอื่นได้)`;
        lockNote.classList.remove('hidden');
      }
    } else if (rooms.length === 1) {
      sel.value = rooms[0];
      sel.disabled = false;
      lockNote?.classList.add('hidden');
    } else {
      sel.disabled = false;
      if (prevVal && rooms.includes(prevVal)) sel.value = prevVal;
      lockNote?.classList.add('hidden');
    }
  } else if (effectiveLockedRoom) {
    sel.classList.remove('hidden');
    picker.classList.add('hidden');
    sel.innerHTML = `<option value="${escapeHtmlAttr(effectiveLockedRoom)}">${escapeHtml(effectiveLockedRoom)}</option>`;
    sel.value = effectiveLockedRoom;
    sel.disabled = true;
    if (lockNote) {
      lockNote.textContent = lockedRoomFromUrl
        ? `🔒 ล็อกห้อง ${effectiveLockedRoom} อัตโนมัติจาก QR Code`
        : `🔒 ล็อกห้อง ${effectiveLockedRoom} ในเครื่องนี้แล้ว`;
      lockNote.classList.remove('hidden');
    }
  } else {
    const prevVal = sel.value;
    sel.classList.remove('hidden');
    picker.classList.add('hidden');
    sel.disabled = false;
    const defaultGrades = ['ม.1', 'ม.2', 'ม.3', 'ม.4', 'ม.5', 'ม.6'];
    const optGroupsHtml = defaultGrades.map(g => {
      const opts = Array.from({ length: 6 }, (_, i) => {
        const val = `${g}/${i + 1}`;
        return `<option value="${val}">${val}</option>`;
      }).join('');
      return `<optgroup label="${g}">${opts}</optgroup>`;
    }).join('');
    const vocHtml = `<optgroup label="ปวช. / อื่นๆ">
      <option value="ปวช.1">ปวช.1</option>
      <option value="ปวช.2">ปวช.2</option>
      <option value="ปวช.3">ปวช.3</option>
      <option value="ครู/บุคลากร">ครู/บุคลากร</option>
      <option value="บุคคลทั่วไป">บุคคลทั่วไป</option>
    </optgroup>`;
    sel.innerHTML = '<option value="">-- กรุณาเลือกชั้นเรียน / ห้อง --</option>' + optGroupsHtml + vocHtml;
    if (prevVal) sel.value = prevVal;
    lockNote?.classList.add('hidden');
  }
  onSatClassroomChange();
}

function startSatisfactionDirect() {
  selectedStudent = null;
  userNickname = '';
  document.getElementById('ruleHint').textContent = 'เลือกระดับคะแนน 1–5 ในแต่ละหัวข้อและกรอกข้อเสนอแนะ';
  document.getElementById('backToStep1Btn')?.classList.add('hidden');
  const submitBtnEl = document.getElementById('submitBtn');
  if (submitBtnEl) submitBtnEl.textContent = 'ส่งแบบประเมินความพึงพอใจ ✓';
  setupSatisfactionRoomUI();
  renderQuestions();
  syncSatAntiSpamUI();
  updateProgress();
  document.getElementById('step1').classList.add('hidden');
  document.getElementById('step2').classList.remove('hidden');
  document.getElementById('progressContainer').classList.remove('hidden');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

let satFormOpenedAtMs = Date.now();

function getSatLocalLockKey() {
  return `who_is_it_sat_done_s${activeSessionId}`;
}

function hasSatLocalDeviceLock() {
  const key = getSatLocalLockKey();
  if (localStorage.getItem(key) === '1') return true;
  return document.cookie.split(';').some(c => c.trim().startsWith(`${key}=1`));
}

function setSatLocalDeviceLock() {
  const key = getSatLocalLockKey();
  try { localStorage.setItem(key, '1'); } catch (_) {}
  try { document.cookie = `${key}=1; max-age=31536000; path=/; SameSite=Lax`; } catch (_) {}
}

function computeSimpleDeviceFingerprint() {
  try {
    const parts = [
      navigator.userAgent || '',
      navigator.language || '',
      String(screen.width || 0) + 'x' + String(screen.height || 0),
      String(screen.colorDepth || 0),
      String(new Date().getTimezoneOffset()),
      String(navigator.hardwareConcurrency || 0),
      String(navigator.platform || '')
    ];
    try {
      const c = document.createElement('canvas');
      c.width = 160; c.height = 32;
      const ctx = c.getContext('2d');
      ctx.textBaseline = 'top';
      ctx.font = '14px Arial';
      ctx.fillStyle = '#4f46e5';
      ctx.fillText('sat-fp-v81', 4, 4);
      parts.push(c.toDataURL().slice(-64));
    } catch (_) {}
    const str = parts.join('|');
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return 'fp_' + (h >>> 0).toString(16).padStart(8, '0');
  } catch (_) {
    return '';
  }
}

let satPopupAutoSubmitPending = false;

function syncSatVerifyInputs(source, kind) {
  if (kind === 'pin') {
    const topEl = document.getElementById('satVerifyPinInput');
    const popEl = document.getElementById('satPopupPinInput');
    if (source === 'top' && topEl && popEl) popEl.value = topEl.value;
    if (source === 'popup' && topEl && popEl) topEl.value = popEl.value;
  } else if (kind === 'coupon') {
    const topEl = document.getElementById('satVerifyCouponInput');
    const popEl = document.getElementById('satPopupCouponInput');
    if (source === 'top' && topEl && popEl) popEl.value = topEl.value;
    if (source === 'popup' && topEl && popEl) topEl.value = popEl.value;
  }
}

function getSatPinInputValue() {
  const vTop = (document.getElementById('satVerifyPinInput')?.value || '').trim();
  const vPop = (document.getElementById('satPopupPinInput')?.value || '').trim();
  return vPop || vTop;
}

function getSatCouponInputValue() {
  const vTop = (document.getElementById('satVerifyCouponInput')?.value || '').trim().toUpperCase();
  const vPop = (document.getElementById('satPopupCouponInput')?.value || '').trim().toUpperCase();
  return vPop || vTop;
}

function openSatVerifyPopup(autoSubmitAfter = true) {
  const modal = document.getElementById('satVerifyPopupModal');
  if (!modal) return;
  const needPin = Boolean(appData.config.satRequirePin);
  const needCoup = Boolean(appData.config.satRequireCoupon);
  if (!needPin && !needCoup) {
    return showToast('รอบนี้ไม่ได้เปิดใช้งานรหัสคูปองหรือ PIN', true);
  }
  const sBadge = document.getElementById('satPopupSessionBadge');
  if (sBadge) {
    const titleStr = (appData.config.siteTitle || '').trim();
    sBadge.textContent = titleStr ? `คุมเฉพาะรอบนี้: ${titleStr}` : `คุมเฉพาะรอบที่ #${activeSessionId}`;
  }
  document.getElementById('satPopupPinWrap')?.classList.toggle('hidden', !needPin);
  document.getElementById('satPopupCouponWrap')?.classList.toggle('hidden', !needCoup);
  satPopupAutoSubmitPending = Boolean(autoSubmitAfter);
  modal.classList.remove('hidden');
  setTimeout(() => {
    if (needCoup) {
      document.getElementById('satPopupCouponInput')?.focus();
    } else if (needPin) {
      document.getElementById('satPopupPinInput')?.focus();
    }
  }, 50);
}

function closeSatVerifyModal() {
  satPopupAutoSubmitPending = false;
  document.getElementById('satVerifyPopupModal')?.classList.add('hidden');
}

function confirmSatVerifyPopup() {
  const needPin = Boolean(appData.config.satRequirePin);
  const needCoup = Boolean(appData.config.satRequireCoupon);
  const pinVal = getSatPinInputValue();
  const codeVal = getSatCouponInputValue();

  if (needPin && !pinVal) {
    return showToast('กรุณากรอกรหัส PIN ยืนยันสิทธิ์ก่อน', true);
  }
  if (needCoup && !codeVal) {
    return showToast('กรุณากรอกรหัสสุ่มใช้ครั้งเดียว (Coupon Code) ก่อน', true);
  }

  document.getElementById('satVerifyPopupModal')?.classList.add('hidden');
  if (satPopupAutoSubmitPending) {
    satPopupAutoSubmitPending = false;
    submitForm();
  }
}

function isTokenVerifyEnabledForMode() {
  const sType = appData.config.sessionType || 'who_is_it';
  return sType === 'satisfaction' || sType === 'quiz';
}

function syncSatAntiSpamUI() {
  const sType = appData.config.sessionType || 'who_is_it';
  const verifyBox = document.getElementById('satAntiSpamVerifyBox');
  const pinWrap = document.getElementById('satVerifyPinWrap');
  const coupWrap = document.getElementById('satVerifyCouponWrap');
  const lockAlert = document.getElementById('satDeviceLockedAlert');
  const submitBtn = document.getElementById('submitBtn');

  const tokenModeActive = isTokenVerifyEnabledForMode();
  const needPin = tokenModeActive && Boolean(appData.config.satRequirePin);
  const needCoup = tokenModeActive && Boolean(appData.config.satRequireCoupon);
  const hasVerify = needPin || needCoup;
  if (verifyBox) verifyBox.classList.toggle('hidden', !hasVerify);
  if (pinWrap) pinWrap.classList.toggle('hidden', !needPin);
  if (coupWrap) coupWrap.classList.toggle('hidden', !needCoup);
  const triggerWrap = document.getElementById('satOpenPopupTriggerWrap');
  if (triggerWrap) triggerWrap.classList.toggle('hidden', !hasVerify);

  const isLocked = sType === 'satisfaction' && Boolean(appData.config.satLockDevice) && hasSatLocalDeviceLock();
  if (lockAlert) {
    lockAlert.classList.toggle('hidden', !isLocked);
    if (isLocked) {
      lockAlert.textContent = '🔒 อุปกรณ์นี้ใช้สิทธิ์ส่งแบบประเมินรอบนี้ไปแล้ว (เหลือ 0 / 1 สิทธิ์ • ระบบเปิดการล็อกเครื่องเพื่อป้องกันการส่งซ้ำ)';
    }
  }
  if (isLocked && submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = 'อุปกรณ์นี้ส่งแบบประเมินไปแล้ว';
    submitBtn.classList.add('opacity-50', 'cursor-not-allowed');
  }
}


// ==============================================================================
// ระบบสุ่มข้อสอบ สลับช้อยส์ จับเวลาสอบ ตรวจจับสลับหน้าจอ & Webhook (v102)
// ==============================================================================
let quizDisplayOrder = [];
let quizChoiceOrderMap = {};
let quizTimerInterval = null;
let quizStartedAtMs = 0;
let quizTabSwitchCount = 0;
let quizLastSwitchAtMs = 0;
let quizAutoSubmitted = false;

function shuffleArrayInPlace(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function initQuizProctoringAndShuffle() {
  stopQuizExamMonitor();
  quizStartedAtMs = Date.now();
  quizTabSwitchCount = 0;
  quizLastSwitchAtMs = 0;
  quizAutoSubmitted = false;

  const baseOrder = appData.questions.map((_, i) => i);
  quizDisplayOrder = appData.config.quizShuffleQuestions ? shuffleArrayInPlace([...baseOrder]) : baseOrder;

  quizChoiceOrderMap = {};
  const choiceKeys = ['ก', 'ข', 'ค', 'ง'];
  appData.questions.forEach((qObj, qIdx) => {
    const opts = Array.isArray(qObj.options) ? qObj.options : [];
    const validIdx = choiceKeys.map((_, idx) => idx).filter(idx => Boolean((opts[idx] || '').trim()) || idx < 2);
    quizChoiceOrderMap[qIdx] = appData.config.quizShuffleChoices ? shuffleArrayInPlace([...validIdx]) : validIdx;
  });

  const limitMin = Number(appData.config.quizTimeLimitMinutes) || 0;
  const detectTab = Boolean(appData.config.quizDetectTabSwitch);
  const bar = document.getElementById('quizExamMonitorBar');
  const timerWrap = document.getElementById('quizTimerWrap');
  const tabWrap = document.getElementById('quizTabSwitchWrap');
  const tabBadge = document.getElementById('quizTabSwitchBadge');
  const timerDisp = document.getElementById('quizTimerDisplay');

  if (bar) bar.classList.toggle('hidden', !(limitMin > 0 || detectTab));
  if (timerWrap) timerWrap.classList.toggle('hidden', !(limitMin > 0));
  if (tabWrap) tabWrap.classList.toggle('hidden', !detectTab);
  if (tabBadge) tabBadge.textContent = '0 ครั้ง';

  if (limitMin > 0) {
    const examTimerKey = `who_is_it_quiz_end_${activeSessionId}_${selectedStudent?.id || 'anon'}`;
    const nowServerMs = getServerSyncedNowMs();
    let endAtMs = Number(localStorage.getItem(examTimerKey) || 0);
    if (!endAtMs || endAtMs < nowServerMs - 60000 || endAtMs > nowServerMs + (limitMin * 60 * 1000) + 60000) {
      endAtMs = nowServerMs + (limitMin * 60 * 1000);
      try { localStorage.setItem(examTimerKey, String(endAtMs)); } catch (_) {}
    }
    const updateClock = () => {
      const remainSec = Math.max(0, Math.ceil((endAtMs - getServerSyncedNowMs()) / 1000));
      const mm = String(Math.floor(remainSec / 60)).padStart(2, '0');
      const ss = String(remainSec % 60).padStart(2, '0');
      if (timerDisp) {
        timerDisp.textContent = `${mm}:${ss}`;
        timerDisp.classList.toggle('text-rose-600', remainSec <= 60);
      }
      if (remainSec <= 0 && !quizAutoSubmitted) {
        quizAutoSubmitted = true;
        stopQuizExamMonitor();
        showToast('หมดเวลาทำข้อสอบแล้ว! ระบบกำลังส่งคำตอบอัตโนมัติ', true);
        submitForm(true);
      }
    };
    updateClock();
    quizTimerInterval = setInterval(updateClock, 1000);
  }
}

function stopQuizExamMonitor() {
  if (quizTimerInterval) {
    clearInterval(quizTimerInterval);
    quizTimerInterval = null;
  }
  const bar = document.getElementById('quizExamMonitorBar');
  if (bar) bar.classList.add('hidden');
}

function handleQuizTabSwitchEvent() {
  const sType = appData?.config?.sessionType || 'who_is_it';
  if (sType !== 'quiz' || !appData?.config?.quizDetectTabSwitch) return;
  const step2 = document.getElementById('step2');
  if (!step2 || step2.classList.contains('hidden')) return;
  if (quizAutoSubmitted) return;

  const now = Date.now();
  if (now - quizLastSwitchAtMs < 1500) return;
  quizLastSwitchAtMs = now;
  quizTabSwitchCount += 1;

  const tabBadge = document.getElementById('quizTabSwitchBadge');
  if (tabBadge) tabBadge.textContent = `${quizTabSwitchCount} ครั้ง`;

  const maxAllowed = Number(appData.config.quizMaxTabSwitches) || 0;
  if (maxAllowed > 0 && quizTabSwitchCount >= maxAllowed) {
    quizAutoSubmitted = true;
    stopQuizExamMonitor();
    showToast(`สลับหน้าจอครบ ${maxAllowed} ครั้ง ระบบส่งข้อสอบอัตโนมัติทันที`, true);
    submitForm(true);
  } else {
    showToast(`⚠️ ตรวจพบการสลับหน้าจอ (${quizTabSwitchCount} ครั้ง${maxAllowed > 0 ? ` / สูงสุด ${maxAllowed}` : ''})`, true);
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) handleQuizTabSwitchEvent();
});
window.addEventListener('blur', () => {
  handleQuizTabSwitchEvent();
});

function triggerSubmitWebhook(sType, payload, score, maxScore) {
  try {
    const url = String(appData.config.webhookUrl || '').trim();
    if (!url) return;
    const title = appData.config.siteTitle || `รอบที่ #${activeSessionId}`;
    const sender = payload.full_name || 'ผู้ตอบแบบสอบถาม';
    const room = payload.classroom ? ` (${payload.classroom})` : '';
    let scoreLine = '';
    if (sType === 'quiz' && score !== null && maxScore !== null) {
      scoreLine = `
🎯 คะแนน: ${score} / ${maxScore}`;
      if (payload.tab_switch_count > 0) {
        scoreLine += ` • ⚠️ สลับหน้าจอ ${payload.tab_switch_count} ครั้ง`;
      }
    }
    const textMsg = `📩 มีคำตอบใหม่เข้าสู่ระบบ
📌 รอบ: ${title}
👤 ผู้ส่ง: ${sender}${room}${scoreLine}`;
    let bodyPayload = { content: textMsg, text: textMsg, message: textMsg };
    if (url.includes('discord.com/api/webhooks') || url.includes('discordapp.com/api/webhooks')) {
      bodyPayload = { content: textMsg };
    } else if (url.includes('api.telegram.org/bot')) {
      bodyPayload = { text: textMsg };
    }
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bodyPayload)
    }).catch(() => {});
  } catch (_) {}
}


// ==============================================================================
// ระบบจับเวลาอ้างอิงเซิร์ฟเวอร์ & บังคับเปลี่ยนรหัส PIN 6 หลักครั้งแรกฝั่งนักเรียน (v113)
// ==============================================================================
let serverClockOffsetMs = 0;
let pendingStudentForcePin = { studentId: null, oldPin: '' };

async function syncServerClockOffset() {
  try {
    const t0 = Date.now();
    const { data, error } = await db.rpc('get_server_time');
    if (!error && data) {
      const serverMs = new Date(data).getTime();
      const t1 = Date.now();
      if (!Number.isNaN(serverMs)) {
        serverClockOffsetMs = serverMs - Math.round((t0 + t1) / 2);
      }
    }
  } catch (_) {}
}

function getServerSyncedNowMs() {
  return Date.now() + serverClockOffsetMs;
}

window.addEventListener('load', () => {
  syncServerClockOffset();
});

function openStudentForcePinModal(studentId, oldPin) {
  pendingStudentForcePin = { studentId, oldPin };
  const p1 = document.getElementById('studentNewPin1');
  const p2 = document.getElementById('studentNewPin2');
  const errEl = document.getElementById('studentForcePinError');
  if (p1) p1.value = '';
  if (p2) p2.value = '';
  if (errEl) {
    errEl.textContent = '';
    errEl.classList.add('hidden');
  }
  document.getElementById('studentForcePinModal')?.classList.remove('hidden');
  setTimeout(() => p1?.focus(), 100);
}

function cancelStudentForcePinChange() {
  pendingStudentForcePin = { studentId: null, oldPin: '' };
  document.getElementById('studentForcePinModal')?.classList.add('hidden');
}

async function submitStudentForcePinChange() {
  const p1 = String(document.getElementById('studentNewPin1')?.value || '').trim();
  const p2 = String(document.getElementById('studentNewPin2')?.value || '').trim();
  const errEl = document.getElementById('studentForcePinError');
  const btn = document.getElementById('studentForcePinSubmitBtn');

  const showErr = (msg) => {
    if (errEl) {
      errEl.textContent = msg;
      errEl.classList.remove('hidden');
    } else {
      showToast(msg, true);
    }
  };

  if (!/^[0-9]{6}$/.test(p1)) {
    return showErr('กรุณากรอกรหัส PIN ใหม่เป็นตัวเลข 6 หลักเท่านั้น');
  }
  if (p1 !== p2) {
    return showErr('รหัส PIN 6 หลักทั้งสองช่องไม่ตรงกัน');
  }
  if (p1 === String(pendingStudentForcePin.oldPin || '').trim()) {
    return showErr('รหัส PIN ใหม่ต้องไม่ซ้ำกับรหัสแรกที่ได้รับจากครู');
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = 'กำลังบันทึก...';
  }
  try {
    const { data, error } = await db.rpc('change_student_pin_first_login', {
      p_student_id: Number(pendingStudentForcePin.studentId),
      p_old_pin: pendingStudentForcePin.oldPin,
      p_new_pin: p1
    });
    if (error) throw error;
    if (data && data.ok === false) {
      return showErr(data.message || 'เปลี่ยนรหัส PIN ไม่สำเร็จ');
    }
    const pinInput = document.getElementById('studentPinInput');
    if (pinInput) pinInput.value = p1;
    document.getElementById('studentForcePinModal')?.classList.add('hidden');
    pendingStudentForcePin = { studentId: null, oldPin: '' };
    showToast('ตั้งรหัส PIN 6 หลักใหม่เรียบร้อยแล้ว! กำลังเข้าสู่ระบบ...');
    await startSurvey();
  } catch (err) {
    showErr('บันทึกไม่สำเร็จ: ' + (err.message || 'กรุณารัน SQL อัปเดต v113 ก่อนใช้งาน'));
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'บันทึกรหัส 6 หลัก & เข้าสู่ระบบ';
    }
  }
}
