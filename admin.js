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

function splitPrefixFromName(rawName) {
  const s = String(rawName || '').trim();
  const m = s.match(/^(นางสาว|นาย|น\.ส\.|ด\.ช\.|ด\.ญ\.|เด็กชาย|เด็กหญิง)\s*(.*)$/);
  if (m) return { prefix: m[1].trim(), full_name: m[2].trim() };
  return { prefix: '', full_name: s };
}

function formatFullName(s) {
  if (!s) return '';
  const p = (s.prefix || '').trim();
  const n = (s.full_name || '').trim();
  if (!p) return n;
  return n.startsWith(p) ? n : `${p}${n}`;
}


let dashboardCache = null;
let votesChartInstance = null;
let adminRadarInstance = null;
let parsedImportStudents = [];
let realtimeChannel = null;
let currentAdminUser = null;
let teacherSessions = [];
let activeAdminSessionId = Number(localStorage.getItem('who_is_it_admin_session_id')) || 1;

const DEFAULT_STARTER_QUESTIONS = [
  { sort_order: 1, title: '1. ใครเอ่ยชอบช่วยเหลือเพื่อน', badge_title: 'ผู้มีจิตอาสาและชอบช่วยเหลือเพื่อนดีเด่น', is_active: true },
  { sort_order: 2, title: '2. ใครเอ่ยชอบทำงานกับเพื่อน', badge_title: 'ผู้มีทักษะการทำงานร่วมกับผู้อื่นดีเด่น', is_active: true },
  { sort_order: 3, title: '3. ใครเอ่ยชอบช่วยเหลือครู', badge_title: 'ผู้มีจิตสาธารณะและช่วยเหลือครูดีเด่น', is_active: true },
  { sort_order: 4, title: '4. ใครเอ่ยตรงต่อเวลา', badge_title: 'ผู้มีความตรงต่อเวลาดีเด่น', is_active: true },
  { sort_order: 5, title: '5. ใครเอ่ยแต่งกายเรียบร้อย', badge_title: 'ผู้แต่งกายสุภาพเรียบร้อยดีเด่น', is_active: true },
  { sort_order: 6, title: '6. ใครเอ่ยมีความรับผิดชอบ', badge_title: 'ผู้มีความรับผิดชอบสูงดีเด่น', is_active: true },
  { sort_order: 7, title: '7. ใครเอ่ยมีความกล้าหาญ', badge_title: 'ผู้มีความกล้าหาญทางจริยธรรมดีเด่น', is_active: true },
  { sort_order: 8, title: '8. ใครเอ่ยพูดจาสุภาพ', badge_title: 'ผู้มีวาจาสุภาพอ่อนหวานดีเด่น', is_active: true },
  { sort_order: 9, title: '9. ใครเอ่ยพูดจามีเหตุผล', badge_title: 'ผู้มีเหตุผลและรับฟังผู้อื่นดีเด่น', is_active: true },
  { sort_order: 10, title: '10. ใครเอ่ยกล้าแสดงออก', badge_title: 'ผู้มีความกล้าแสดงออกอย่างสร้างสรรค์ดีเด่น', is_active: true },
  { sort_order: 11, title: '11. ใครเอ่ยชอบแสดงความคิดเห็น', badge_title: 'นักคิดและผู้ร่วมแสดงความคิดเห็นดีเด่น', is_active: true },
  { sort_order: 12, title: '12. ใครเอ่ยเป็นคนอารมณ์เย็น', badge_title: 'ผู้มีวุฒิภาวะทางอารมณ์ดีเด่น', is_active: true },
  { sort_order: 13, title: '13. ใครเอ่ยไม่ล้อเลียนเพื่อน', badge_title: 'ผู้ให้เกียรติและไม่ล้อเลียนเพื่อนดีเด่น', is_active: true },
  { sort_order: 14, title: '14. ใครเอ่ยมีอารมณ์ขัน', badge_title: 'ผู้สร้างรอยยิ้มและอารมณ์ขันประจำห้อง', is_active: true },
  { sort_order: 15, title: '15. ใครเอ่ยชอบแบ่งปันของให้เพื่อน', badge_title: 'ผู้มีน้ำใจเอื้อเฟื้อเผื่อแผ่ดีเด่น', is_active: true }
];

let currentAdminRole = 'teacher'; // 'super_admin' | 'teacher'
let allTeachersCache = [];

const ROLE_META = {
  super_admin: {
    label: '👑 ผู้ดูแลระบบสูงสุด',
    badgeText: '👑 ผู้ดูแลระบบสูงสุด (ทำได้ทุกอย่าง)',
    badgeCls: 'text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-400/40 shrink-0',
    pillCls: 'inline-flex items-center whitespace-nowrap px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-300'
  },
  staff_admin: {
    label: '🛠️ ผู้ดูแลระบบประจำ',
    badgeText: '🛠️ ผู้ดูแลระบบประจำ (จัดการรอบ & คลังรายชื่อ)',
    badgeCls: 'text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-purple-500/20 text-purple-200 border border-purple-400/40 shrink-0',
    pillCls: 'inline-flex items-center whitespace-nowrap px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-purple-100 text-purple-800 border border-purple-300'
  },
  teacher: {
    label: '👩‍🏫 ครู',
    badgeText: '👩‍🏫 ครู (จัดการคำถาม & นักเรียน)',
    badgeCls: 'text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-sky-500/20 text-sky-300 border border-sky-400/40 shrink-0',
    pillCls: 'inline-flex items-center whitespace-nowrap px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-sky-100 text-sky-800 border border-sky-300'
  },
  viewer: {
    label: '👀 ผู้ช่วยดูผล',
    badgeText: '👀 ผู้ช่วยดูผล (ดูผล & ส่งออกรายงาน)',
    badgeCls: 'text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-slate-500/20 text-slate-200 border border-slate-400/40 shrink-0',
    pillCls: 'inline-flex items-center whitespace-nowrap px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-700 border border-slate-300'
  }
};

function getRoleMeta(role) {
  return ROLE_META[role] || ROLE_META.teacher;
}

function canManageAccounts() {
  return currentAdminRole === 'super_admin';
}

function canManageTeamHierarchy() {
  return currentAdminRole === 'super_admin' || currentAdminRole === 'staff_admin';
}

function canManageMasterRoster() {
  return currentAdminRole === 'super_admin' || currentAdminRole === 'staff_admin';
}

function canPullAllMasterRooms() {
  return currentAdminRole === 'super_admin' || currentAdminRole === 'staff_admin';
}

function canEditContent() {
  return currentAdminRole === 'super_admin' || currentAdminRole === 'staff_admin' || currentAdminRole === 'teacher';
}

function applyRolePermissionsToUI() {
  const badgeEl = document.getElementById('adminRoleBadge');
  const teacherTabBtn = document.getElementById('tabBtn_teachers');
  const devMsgsTabBtn = document.getElementById('tabBtn_devmsgs');
  const masterTabBtn = document.getElementById('tabBtn_master');
  const auditTabBtn = document.getElementById('tabBtn_auditlog');
  const omrTabBtn = document.getElementById('tabBtn_omr');
  const studentsTabBtn = document.getElementById('tabBtn_students');
  const questionsTabBtn = document.getElementById('tabBtn_questions');
  const settingsTabBtn = document.getElementById('tabBtn_settings');

  const openMasterBtn = document.getElementById('openMasterTabShortcutBtn');
  const directUploadWrap = document.getElementById('studentDirectFileUploadWrap');
  const downloadTplInline = document.getElementById('downloadTemplateBtnInline');
  const toolsTitle = document.getElementById('studentToolsCardTitle');
  const teacherHint = document.getElementById('teacherRosterRoleHint');

  const meta = getRoleMeta(currentAdminRole);
  if (badgeEl) {
    badgeEl.textContent = meta.badgeText;
    badgeEl.className = meta.badgeCls;
    badgeEl.classList.remove('hidden');
  }

  const showAccounts = canManageAccounts();       // ระดับ 4: super_admin เท่านั้น
  const showTeam = canManageTeamHierarchy();      // ระดับ 3-4: staff_admin, super_admin (กำหนดสิทธิ์/จับคู่ผู้ช่วยดูแล-ครู)
  const showMaster = canManageMasterRoster();     // ระดับ 3-4: staff_admin, super_admin
  const canEdit = canEditContent();               // ระดับ 2-4: teacher, staff_admin, super_admin
  const isViewer = currentAdminRole === 'viewer'; // ระดับ 1: viewer

  // 1. แสดง/ซ่อนแท็บเมนูด้านบนตามสิทธิ์จริง (อันไหนไม่มีสิทธิ์ไม่ขึ้นให้กด)
  teacherTabBtn?.classList.toggle('hidden', !showTeam);
  if (teacherTabBtn) {
    teacherTabBtn.innerHTML = showAccounts
      ? '👑 จัดการครู &amp; สิทธิ์'
      : '👥 จับคู่ผู้ช่วย &amp; ทีมครู';
  }
  devMsgsTabBtn?.classList.toggle('hidden', !showAccounts);
  masterTabBtn?.classList.toggle('hidden', !showMaster);
  auditTabBtn?.classList.toggle('hidden', !showMaster);
  document.getElementById('tabBtn_overview')?.classList.toggle('hidden', !showMaster);

  // ปรับตัวเลือกในฟอร์มเพิ่มบัญชีตามระดับสิทธิ์ของผู้สร้าง (staff_admin เพิ่มได้เฉพาะผู้ช่วยดูแล/ครูใต้สังกัด)
  const newRoleSel = document.getElementById('newTeacherRole');
  if (newRoleSel) {
    Array.from(newRoleSel.options).forEach(opt => {
      if (opt.value === 'super_admin' || opt.value === 'staff_admin') {
        opt.hidden = !showAccounts;
        opt.disabled = !showAccounts;
      }
    });
    if (!showAccounts && (newRoleSel.value === 'super_admin' || newRoleSel.value === 'staff_admin')) {
      newRoleSel.value = 'viewer';
    }
  }

  omrTabBtn?.classList.toggle('hidden', !canEdit);
  studentsTabBtn?.classList.toggle('hidden', !canEdit);
  questionsTabBtn?.classList.toggle('hidden', !canEdit);
  settingsTabBtn?.classList.toggle('hidden', !canEdit);

  // 2. แสดง/ซ่อนปุ่มสร้างรอบและลบรอบ
  document.getElementById('createSessionBtn')?.classList.toggle('hidden', !canEdit);
  if (!canEdit) {
    const delSBtn = document.getElementById('deleteSessionBtn');
    if (delSBtn) {
      delSBtn.classList.add('hidden');
      delSBtn.style.display = 'none';
    }
  } else {
    const delSBtn = document.getElementById('deleteSessionBtn');
    if (delSBtn) delSBtn.style.display = '';
  }

  // 3. การ์ดและเครื่องมือภายในแท็บจัดการนักเรียน
  document.getElementById('studentPullMasterCard')?.classList.toggle('hidden', !canEdit);
  document.getElementById('studentAddSingleCard')?.classList.toggle('hidden', !canEdit);
  document.getElementById('studentBulkActionsBar')?.classList.toggle('hidden', !canEdit);
  openMasterBtn?.classList.toggle('hidden', !showMaster);
  directUploadWrap?.classList.toggle('hidden', !showMaster);
  downloadTplInline?.classList.toggle('hidden', !showMaster);
  teacherHint?.classList.toggle('hidden', showMaster || !canEdit);

  if (toolsTitle) {
    toolsTitle.textContent = showMaster
      ? '📥 นำเข้ารายชื่อจากไฟล์ (.xlsx, .xls, .csv)'
      : isViewer
        ? '📄 รายงาน & ส่งออกรายชื่อ (โหมดดูผล)'
        : '🪪 เครื่องมือจัดการ PIN & ส่งออกรายชื่อ';
  }

  // 4. ซ่อนปุ่มแก้ไข/ลบทั้งหมดเมื่อไม่มีสิทธิ์แก้ไข (viewer)
  const writeSelectorIds = [
    'saveSettingsBtn', 'deleteAllResponsesBtn', 'deleteSelectedResponsesBtn',
    'createTeacherBtn', 'pullMasterRosterBtn'
  ];
  writeSelectorIds.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle('hidden', !canEdit);
  });

  // หากกำลังเปิดแท็บที่ไม่มีสิทธิ์อยู่ ให้เด้งกลับไปหน้าสรุปผลอัตโนมัติ
  const activeTabBtn = document.querySelector('[id^="tabBtn_"].tab-active');
  if (activeTabBtn && activeTabBtn.classList.contains('hidden')) {
    switchTab('summary');
  }
}

async function resolveUserRoleAndUI(user) {
  if (!user?.id) return 'teacher';
  try {
    let { data: roleRow, error } = await db
      .from('user_roles')
      .select('*')
      .eq('user_id', user.id)
      .maybeSingle();

    // หากยังไม่มีแถวสิทธิ์ของผู้ใช้นี้ใน user_roles ให้พยายามสร้างให้อัตโนมัติ
    if (!roleRow) {
      const { data: inserted } = await db
        .from('user_roles')
        .upsert([{
          user_id: user.id,
          email: (user.email || '').trim().toLowerCase(),
          full_name: (user.email || '').split('@')[0],
          role: 'super_admin',
          is_active: true
        }], { onConflict: 'user_id' })
        .select()
        .maybeSingle();
      if (inserted) roleRow = inserted;
    }

    if (roleRow && roleRow.is_active === false) {
      await db.auth.signOut();
      alert('บัญชีนี้ถูกระงับการใช้งานชั่วคราว กรุณาติดต่อผู้ดูแลระบบ');
      location.reload();
      return null;
    }

    window.currentAdminRoleRow = roleRow || null;
    currentAdminRole = roleRow?.role || 'teacher';
    if (typeof updateAdminHeaderNameDisplay === 'function') {
      updateAdminHeaderNameDisplay(user, roleRow);
    }
    if (roleRow && roleRow.must_change_password === true && currentAdminRole !== 'super_admin') {
      if (typeof openForceAdminPasswordModal === 'function') {
        openForceAdminPasswordModal(roleRow);
      }
    }
  } catch (e) {
    currentAdminRole = 'teacher';
  }

  applyRolePermissionsToUI();
  if (canManageTeamHierarchy()) {
    await loadTeachersList();
  }
  if (canManageAccounts()) {
    await loadDevMessages();
  }
  return currentAdminRole;
}

async function loadTeachersList() {
  if (!canManageTeamHierarchy()) return;
  try {
    const { data, error } = await db
      .from('user_roles')
      .select('*')
      .order('created_at', { ascending: true });
    if (error) throw error;
    let rows = data || [];
    if (rows.length === 0 && currentAdminUser?.id) {
      rows = [{
        user_id: currentAdminUser.id,
        email: currentAdminUser.email || '',
        full_name: (currentAdminUser.email || '').split('@')[0],
        role: currentAdminRole || 'super_admin',
        is_active: true
      }];
    }
    allTeachersCache = rows;
    renderTeachersTable();
    renderSessionDropdown();
    syncSupervisorPickerOptions();
  } catch (err) {
    console.warn('loadTeachersList:', err.message);
    showToast('โหลดรายชื่อครูไม่สำเร็จ: ' + err.message, true);
  }
}

function renderTeachersTable() {
  const tbody = document.getElementById('teachersTableBody');
  const countEl = document.getElementById('teachersTotalCount');
  if (!tbody) return;
  if (countEl) countEl.textContent = allTeachersCache.length;

  if (allTeachersCache.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="px-3 py-6 text-center text-slate-400">ยังไม่มีข้อมูลบัญชีครู</td></tr>';
    return;
  }

  tbody.innerHTML = allTeachersCache.map(t => {
    const isMe = currentAdminUser && t.user_id === currentAdminUser.id;
    const rKey = t.role || 'teacher';
    const rMeta = getRoleMeta(rKey);
    const roleBadge = `<span class="${rMeta.pillCls}">${rMeta.label}</span>`;
        const supCandidates = allTeachersCache.filter(x => {
      if (x.user_id === t.user_id) return false;
      if (rKey === 'viewer') return ['teacher', 'staff_admin', 'super_admin'].includes(x.role);
      if (rKey === 'teacher') return ['staff_admin', 'super_admin'].includes(x.role);
      if (rKey === 'staff_admin') return x.role === 'super_admin';
      return false;
    });
    const currentSupId = t.supervised_by_user_id ||
      (allTeachersCache.find(x => t.supervised_by_email && String(x.email || '').toLowerCase() === String(t.supervised_by_email).toLowerCase())?.user_id || '');
    const canEditThisRow = currentAdminRole === 'super_admin' || (currentAdminRole === 'staff_admin' && (rKey === 'viewer' || rKey === 'teacher'));

    const supLabel = rKey === 'super_admin'
      ? '<span class="text-[11px] text-slate-400">สูงสุดในระบบ</span>'
      : canEditThisRow
        ? `<select onchange="changeTeacherSupervisor('${escapeJs(t.user_id)}', this.value)" title="กำหนดครูหรือผู้ดูแลที่รับผิดชอบ"
            class="rounded-lg border border-slate-300 dark:border-slate-600 px-2 py-1 text-[11px] bg-white dark:bg-slate-800 max-w-[195px]">
            <option value="">-- ยังไม่ระบุผู้ดูแล --</option>
            ${supCandidates.map(c => `<option value="${escapeJs(c.user_id)}" ${c.user_id === currentSupId ? 'selected' : ''}>${escapeHtml(c.full_name || c.email)} (${escapeHtml(getRoleMeta(c.role).label)})</option>`).join('')}
          </select>`
        : `<span class="text-[11px] font-medium text-slate-700 dark:text-slate-200">${escapeHtml(allTeachersCache.find(x => x.user_id === currentSupId)?.full_name || t.supervised_by_email || '-')}</span>`;
const statusBadge = t.is_active !== false
      ? '<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-700">เปิดใช้งาน</span>'
      : '<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-100 text-rose-700">ระงับสิทธิ์</span>';

    const roleSelectHtml = `
      <select onchange="toggleTeacherRole('${escapeJs(t.user_id)}', this.value)" class="rounded-lg border border-slate-300 dark:border-slate-600 px-2 py-1 text-[11px] bg-white dark:bg-slate-800 mr-2">
        <option value="viewer" ${rKey === 'viewer' ? 'selected' : ''}>👀 ผู้ช่วยดูผล</option>
        <option value="teacher" ${rKey === 'teacher' ? 'selected' : ''}>👩‍🏫 ครู</option>
        <option value="staff_admin" ${rKey === 'staff_admin' ? 'selected' : ''}>🛠️ ผู้ดูแลระบบประจำ</option>
        <option value="super_admin" ${rKey === 'super_admin' ? 'selected' : ''}>👑 ผู้ดูแลระบบสูงสุด</option>
      </select>
    `;

    const actionsHtml = isMe
      ? '<span class="text-[11px] text-slate-400 italic">บัญชีของคุณปัจจุบัน</span>'
      : `
        ${roleSelectHtml}
        <button type="button" onclick="toggleTeacherActive('${escapeJs(t.user_id)}', ${t.is_active === false ? 'true' : 'false'})" class="${t.is_active === false ? 'text-emerald-600' : 'text-amber-600'} hover:underline mr-2 font-medium">
          ${t.is_active === false ? 'เปิดสิทธิ์' : 'ระงับสิทธิ์'}
        </button>
        <button type="button" onclick="deleteTeacherAccount('${escapeJs(t.user_id)}', '${escapeJs(t.email || '')}', '${escapeJs(t.full_name || '')}')" class="text-rose-600 hover:underline font-semibold">
          🗑️ ลบ
        </button>
      `;

    return `
      <tr>
        <td class="px-3 py-2.5 font-semibold">${escapeHtml(t.full_name || '-')}</td>
        <td class="px-3 py-2.5 text-slate-600 dark:text-slate-300">${escapeHtml(t.email || '-')}</td>
        <td class="px-3 py-2.5">${roleBadge}</td>
      <td class="px-3 py-2.5 whitespace-nowrap">${supLabel}</td>
        <td class="px-3 py-2.5">${statusBadge}</td>
        <td class="px-3 py-2.5 text-right">${actionsHtml}</td>
      </tr>
    `;
  }).join('');
}

function generateAutoTeacherPassword() {
  const usedPasswords = new Set(
    Array.from(document.querySelectorAll('[data-generated-pw]')).map(el => el.dataset.generatedPw)
  );
  let candidate = String(Math.floor(100000 + Math.random() * 900000));
  let guard = 0;
  while (usedPasswords.has(candidate) && guard < 100) {
    candidate = String(Math.floor(100000 + Math.random() * 900000));
    guard++;
  }
  return candidate;
}

let lastCreatedTeacherShareText = '';

function copyCreatedTeacherCred() {
  if (!lastCreatedTeacherShareText) return;
  navigator.clipboard.writeText(lastCreatedTeacherShareText).then(() => {
    showToast('คัดลอกอีเมลและรหัสผ่านเรียบร้อยแล้ว');
  });
}

async function createTeacherAccount() {
  if (!canManageTeamHierarchy()) {
    return showToast('เฉพาะผู้ดูแลระบบประจำหรือผู้ดูแลระบบสูงสุดเท่านั้นที่เพิ่มบัญชีและจับคู่ผู้ช่วยได้', true);
  }
  const fullName = (document.getElementById('newTeacherName')?.value || '').trim();
  const email = (document.getElementById('newTeacherEmail')?.value || '').trim().toLowerCase();
  let password = (document.getElementById('newTeacherPassword')?.value || '').trim();
  let role = document.getElementById('newTeacherRole')?.value || 'viewer';
  if (currentAdminRole === 'staff_admin' && (role === 'super_admin' || role === 'staff_admin')) {
    role = 'viewer';
  }

  if (!fullName || !email) {
    return showToast('กรุณากรอกชื่อครูและอีเมลให้ครบ', true);
  }
  let isAutoPass = false;
  if (!password) {
    password = generateAutoTeacherPassword();
    isAutoPass = true;
  } else if (password.length < 6) {
    return showToast('รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร (หรือเว้นว่างเพื่อให้ระบบตั้งอัตโนมัติ)', true);
  }

  const btn = document.getElementById('createTeacherBtn');
  btn.disabled = true;
  btn.textContent = 'กำลังสร้างบัญชี...';

  try {
    // ใช้ Supabase client แยกชั่วคราวแบบไม่บันทึก session เพื่อให้ผู้ดูแลระบบไม่หลุดจากระบบของตัวเอง
    const isolatedClient = window.supabase.createClient(
      window.APP_CONFIG.SUPABASE_URL,
      window.APP_CONFIG.SUPABASE_KEY,
      { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }
    );

    const { data: signUpData, error: signUpErr } = await isolatedClient.auth.signUp({
      email,
      password,
      options: { data: { full_name: fullName, role } }
    });

    let newUserId = signUpData?.user?.id || null;
    if (signUpErr) {
      const msgLower = String(signUpErr.message || '').toLowerCase();
      if (msgLower.includes('already registered') || msgLower.includes('already exists')) {
        // อีเมลนี้เคยสมัครใน Auth ไว้แล้ว (เช่น ตอนกดเพิ่มรอบก่อนแล้วติด constraint) ให้ดึง user_id เดิมมาผูกสิทธิ์ต่อทันที
        const { data: existingUid, error: lookupErr } = await db.rpc('get_auth_user_id_by_email', { p_email: email });
        if (lookupErr || !existingUid) {
          throw new Error('อีเมลนี้มีในระบบ Auth แล้ว กรุณารัน SQL อัปเดต v99 ก่อนแล้วกดเพิ่มบัญชีอีกครั้ง');
        }
        newUserId = existingUid;
      } else {
        throw signUpErr;
      }
    }
    if (!newUserId) {
      throw new Error('ไม่สามารถสร้างบัญชีผู้ใช้ได้ (อาจมีอีเมลนี้ในระบบแล้ว)');
    }

    const supSel = document.getElementById('newTeacherSupervisor');
    const supUserId = (supSel?.value || '').trim() || (currentAdminUser?.id || null);
    const supMember = allTeachersCache.find(t => t.user_id === supUserId);
    const supEmail = (supMember?.email || currentAdminUser?.email || '').trim().toLowerCase();

    // บันทึกระดับสิทธิ์และสายการดูแลลงตาราง user_roles
    const rolePayload = {
      user_id: newUserId,
      email,
      full_name: fullName,
      role,
      is_active: true,
      must_change_password: role !== 'super_admin',
      supervised_by_user_id: role === 'super_admin' ? null : supUserId,
      supervised_by_email: role === 'super_admin' ? '' : supEmail
    };
    let { error: roleErr } = await db.from('user_roles').upsert(rolePayload, { onConflict: 'user_id' });
    if (roleErr && /column|schema cache/i.test(roleErr.message || '')) {
      const fallbackRolePayload = {
        user_id: newUserId,
        email,
        full_name: fullName,
        role,
        is_active: true
      };
      const retryRole = await db.from('user_roles').upsert(fallbackRolePayload, { onConflict: 'user_id' });
      roleErr = retryRole.error;
    }
    if (roleErr) throw roleErr;

    // สร้างรอบแบบสอบถามเริ่มต้นพร้อมคำถาม 15 ข้อให้ครูใหม่ทันที
    const { data: newSess, error: sessErr } = await db
      .from('survey_sessions')
      .insert([{
        owner_id: newUserId,
        owner_email: email,
        title: `แบบสอบถาม "ใครเอ่ย" (${fullName})`,
        subtitle: 'เลือกชื่อเพื่อนตามความรู้สึกจริง'
      }])
      .select()
      .single();

    if (!sessErr && newSess) {
      const starterQ = DEFAULT_STARTER_QUESTIONS.map(q => ({ ...q, session_id: newSess.id }));
      await db.from('questions').insert(starterQ);
    }

    document.getElementById('newTeacherName').value = '';
    document.getElementById('newTeacherEmail').value = '';
    document.getElementById('newTeacherPassword').value = '';

    const adminUrl = window.location.href.split('?')[0].split('#')[0];
    lastCreatedTeacherShareText = `บัญชีเข้าใช้งานระบบแบบสอบถาม "ใครเอ่ย" (${fullName})\n🔗 ลิงก์: ${adminUrl}\n📧 อีเมล: ${email}\n🔑 รหัสผ่าน: ${password}`;
    const credBox = document.getElementById('createdTeacherCredBox');
    const credText = document.getElementById('createdTeacherCredText');
    if (credBox && credText) {
      credBox.dataset.generatedPw = password;
      credText.textContent = `ชื่อ: ${fullName} | อีเมล: ${email} | รหัสผ่าน${isAutoPass ? ' (สุ่มอัตโนมัติ)' : ''}: ${password}`;
      credBox.classList.remove('hidden');
    }

    await loadTeachersList();
    const { data: { user } } = await db.auth.getUser();
    await initTeacherSessions(user || currentAdminUser);
    logAdminAudit('create_user', `เพิ่มบัญชี ${email} (${fullName}) สิทธิ์ ${role}`, null);
    showToast(`เพิ่มบัญชี "${fullName}" เรียบร้อย (รหัสผ่าน: ${password})`);
  } catch (err) {
    showToast('เพิ่มบัญชีไม่สำเร็จ: ' + err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = '+ เพิ่มบัญชีครูทันที';
  }
}

async function toggleTeacherRole(userId, nextRole) {
  if (!canManageTeamHierarchy()) return;
  if (currentAdminRole === 'staff_admin' && (nextRole === 'super_admin' || nextRole === 'staff_admin')) {
    renderTeachersTable();
    return showToast('ผู้ดูแลระบบประจำกำหนดสิทธิ์ได้เฉพาะผู้ช่วยดูแลและครู', true);
  }
  const label = getRoleMeta(nextRole).label;
  if (!confirm(`ยืนยันเปลี่ยนระดับสิทธิ์บัญชีนี้เป็น "${label}" ใช่หรือไม่?`)) {
    renderTeachersTable();
    return;
  }
  try {
    const { error } = await db.from('user_roles').update({ role: nextRole }).eq('user_id', userId);
    if (error) throw error;
    await loadTeachersList();
    showToast(`ปรับระดับสิทธิ์เป็น "${label}" เรียบร้อยแล้ว`);
  } catch (err) {
    showToast('ผิดพลาด: ' + err.message, true);
  }
}


async function deleteTeacherAccount(userId, email, fullName) {
  if (currentAdminRole !== 'super_admin') {
    return showToast('เฉพาะผู้ดูแลระบบสูงสุดเท่านั้นที่ลบบัญชีผู้ใช้ได้', true);
  }
  if (currentAdminUser && userId === currentAdminUser.id) {
    return showToast('ไม่สามารถลบบัญชีของตัวเองได้', true);
  }
  const label = fullName ? `${fullName} (${email})` : email;
  if (!confirm(`ยืนยันลบบัญชี "${label}" ออกจากระบบถาวรใช่หรือไม่?\n(ข้อมูลรอบแบบสอบถามและคำถามของบัญชีนี้จะถูกลบออกด้วย)`)) {
    return;
  }

  try {
    const { error: rpcErr } = await db.rpc('delete_staff_user', {
      p_target_user_id: userId,
      p_delete_sessions: true
    });

    if (rpcErr) {
      // Fallback กรณียังไม่ได้รัน SQL ฟังก์ชัน delete_staff_user
      const { error: delRoleErr } = await db.from('user_roles').delete().eq('user_id', userId);
      if (delRoleErr) throw delRoleErr;
      await db.from('survey_sessions').delete().eq('owner_id', userId);
      if (email) {
        await db.from('survey_sessions').delete().eq('owner_email', email).neq('id', 1);
      }
      showToast(`ลบสิทธิ์ "${label}" ออกจากระบบแล้ว (หากต้องการลบอีเมลออกจาก Auth ให้รัน schema.sql ล่าสุด)`);
    } else {
      logAdminAudit('delete_user', `ลบบัญชี ${email || userId} (${label})`, null);
    showToast(`ลบบัญชี "${label}" ออกจากระบบเรียบร้อยแล้ว`);
    }

    await loadTeachersList();
    const { data: { user } } = await db.auth.getUser();
    await initTeacherSessions(user || currentAdminUser);
    await loadDashboard();
  } catch (err) {
    showToast('ลบบัญชีไม่สำเร็จ: ' + err.message, true);
  }
}

async function toggleTeacherActive(userId, nextActive) {
  if (currentAdminRole !== 'super_admin') return;
  const msg = nextActive ? 'ยืนยันเปิดสิทธิ์การใช้งานบัญชีนี้?' : 'ยืนยันระงับสิทธิ์การใช้งานบัญชีนี้ชั่วคราว?';
  if (!confirm(msg)) return;
  try {
    const { error } = await db.from('user_roles').update({ is_active: nextActive }).eq('user_id', userId);
    if (error) throw error;
    await loadTeachersList();
    logAdminAudit('toggle_user_active', `${nextActive ? 'เปิดสิทธิ์' : 'ระงับสิทธิ์'} ผู้ใช้ ${userId}`, null);
    showToast(nextActive ? 'เปิดสิทธิ์การใช้งานเรียบร้อยแล้ว' : 'ระงับสิทธิ์การใช้งานเรียบร้อยแล้ว');
  } catch (err) {
    showToast('ผิดพลาด: ' + err.message, true);
  }
}

async function initTeacherSessions(user) {
  currentAdminUser = user;
  const { data: list, error } = await db
    .from('survey_sessions')
    .select('*')
    .order('id', { ascending: true });

  if (error) {
    console.warn('survey_sessions fallback mode:', error.message);
    teacherSessions = [{ id: 1, title: 'แบบสอบถาม "ใครเอ่ย" (รอบหลัก)' }];
    activeAdminSessionId = 1;
    renderSessionDropdown();
    return;
  }

  let rows = list || [];

  // ดึงข้อมูลสายการดูแลของบัญชีที่ล็อกอินและทีมในระบบ เพื่อกรองรอบตามลำดับชั้นสิทธิ์
  let myRoleRow = null;
  let teamRows = [];
  if (user?.id) {
    try {
      const { data: rData } = await db.from('user_roles').select('*');
      teamRows = rData || [];
      myRoleRow = teamRows.find(r => r.user_id === user.id) || null;
    } catch (_) {}
  }
  const effRole = myRoleRow?.role || currentAdminRole || 'teacher';

  if (effRole !== 'viewer') {
    const unclaimed = rows.filter(r => !r.owner_id);
    if (unclaimed.length > 0 && user?.id) {
      for (const u of unclaimed) {
        try {
          await db.from('survey_sessions').update({ owner_id: user.id, owner_email: user.email || '' }).eq('id', u.id);
          u.owner_id = user.id;
          u.owner_email = user.email || '';
        } catch (_) {}
      }
    }
  }

  // กรองรอบตามลำดับชั้น:
  // ระดับ 4 (super_admin): เห็นทุกรอบ
  // ระดับ 3 (staff_admin): เห็นรอบของตน + รอบของครูและผู้ช่วยดูแลที่อยู่ใต้การดูแล
  // ระดับ 2 (teacher): เห็นรอบของตน + รอบของผู้ช่วยดูแลที่อยู่ใต้การดูแลของตน
  // ระดับ 1 (viewer): เห็นรอบของครู/ผู้ดูแลหลักที่คุมตนอยู่ (และรอบของตนหากมี)
  if (effRole === 'viewer' && user?.id) {
    const allowedOwnerIds = new Set([user.id]);
    if (myRoleRow?.supervised_by_user_id) allowedOwnerIds.add(myRoleRow.supervised_by_user_id);
    const supEmail = String(myRoleRow?.supervised_by_email || '').trim().toLowerCase();
    const visibleRows = rows.filter(r => {
      if (r.owner_id && allowedOwnerIds.has(r.owner_id)) return true;
      if (supEmail && String(r.owner_email || '').trim().toLowerCase() === supEmail) return true;
      return false;
    });
    if (visibleRows.length > 0) {
      rows = visibleRows;
    }
  } else if (effRole === 'teacher' && user?.id) {
    const allowedOwnerIds = new Set([user.id]);
    const myEmail = String(user.email || '').trim().toLowerCase();
    teamRows.forEach(m => {
      const isMySub = m.supervised_by_user_id === user.id ||
        (myEmail && String(m.supervised_by_email || '').trim().toLowerCase() === myEmail);
      if (isMySub && m.user_id) allowedOwnerIds.add(m.user_id);
    });
    const visibleRows = rows.filter(r => !r.owner_id || allowedOwnerIds.has(r.owner_id));
    if (visibleRows.length > 0) rows = visibleRows;
  } else if (effRole === 'staff_admin' && user?.id) {
    const allowedOwnerIds = new Set([user.id]);
    const myEmail = String(user.email || '').trim().toLowerCase();
    teamRows.forEach(m => {
      const isUnderMe = m.supervised_by_user_id === user.id ||
        (myEmail && String(m.supervised_by_email || '').trim().toLowerCase() === myEmail) ||
        m.role === 'teacher' || m.role === 'viewer';
      if (isUnderMe && m.user_id) allowedOwnerIds.add(m.user_id);
    });
    const visibleRows = rows.filter(r => !r.owner_id || allowedOwnerIds.has(r.owner_id));
    if (visibleRows.length > 0) rows = visibleRows;
  }

  if (rows.length === 0 && user?.id && effRole !== 'viewer') {
    const { data: created, error: createErr } = await db
      .from('survey_sessions')
      .insert([{
        owner_id: user.id,
        owner_email: user.email || '',
        title: `แบบสอบถาม "ใครเอ่ย" (${user.email.split('@')[0]})`,
        subtitle: 'เลือกชื่อเพื่อนตามความรู้สึกจริง'
      }])
      .select()
      .single();

    if (!createErr && created) {
      rows = [created];
      const qPayload = DEFAULT_STARTER_QUESTIONS.map(q => ({ ...q, session_id: created.id }));
      await db.from('questions').insert(qPayload);
    }
  }

  teacherSessions = rows;
  if (!teacherSessions.some(s => s.id === activeAdminSessionId)) {
    activeAdminSessionId = teacherSessions[0]?.id || 1;
  }
  localStorage.setItem('who_is_it_admin_session_id', String(activeAdminSessionId));
  renderSessionDropdown();
}

function getTeacherSessionNumberMap(sessions) {
  // นับลำดับรอบ #1, #2, ... แยกตามครูแต่ละคน (owner_id)
  const counters = new Map();
  const map = new Map();
  const ordered = [...(sessions || [])].sort((a, b) => Number(a.id) - Number(b.id));
  ordered.forEach(s => {
    const ownerKey = s.owner_id || s.owner_email || 'shared';
    const nextSeq = (counters.get(ownerKey) || 0) + 1;
    counters.set(ownerKey, nextSeq);
    map.set(Number(s.id), nextSeq);
  });
  return map;
}

function getDisplaySessionNum(sessionId) {
  const map = getTeacherSessionNumberMap(teacherSessions);
  return map.get(Number(sessionId)) || 1;
}

function getTeacherDisplayNameForSession(s) {
  const ownerId = s?.owner_id || '';
  const ownerEmail = String(s?.owner_email || '').trim().toLowerCase();

  if (Array.isArray(allTeachersCache) && allTeachersCache.length > 0) {
    const matched = allTeachersCache.find(t =>
      (ownerId && t.user_id === ownerId) ||
      (ownerEmail && String(t.email || '').trim().toLowerCase() === ownerEmail)
    );
    if (matched && String(matched.full_name || '').trim()) {
      return String(matched.full_name).trim();
    }
  }

  if (currentAdminUser && ((ownerId && currentAdminUser.id === ownerId) || (ownerEmail && String(currentAdminUser.email || '').trim().toLowerCase() === ownerEmail))) {
    const metaName = currentAdminUser.user_metadata?.full_name || currentAdminUser.user_metadata?.name;
    if (metaName && String(metaName).trim()) return String(metaName).trim();
  }

  if (ownerEmail) return ownerEmail.split('@')[0];
  return '';
}

function renderSessionDropdown() {
  const sel = document.getElementById('adminSessionSelect');
  const badge = document.getElementById('adminSessionIdBadge');
  const delBtn = document.getElementById('deleteSessionBtn');
  if (!sel) return;

  if (typeof syncAcademicYearFilterDropdown === 'function') {
    syncAcademicYearFilterDropdown(teacherSessions);
  }
  const activeYear = document.getElementById('adminYearFilterSelect')?.value || 'ALL';
  const filteredSessions = activeYear === 'ALL'
    ? teacherSessions
    : teacherSessions.filter(s => String(s.academic_year || '2569').trim() === activeYear);
  const displaySessions = filteredSessions.length > 0 ? filteredSessions : teacherSessions;
  const seqMap = getTeacherSessionNumberMap(teacherSessions);
  sel.innerHTML = '';
  displaySessions.forEach(s => {
    const opt = document.createElement('option');
    opt.value = String(s.id);
    const seqNo = seqMap.get(Number(s.id)) || 1;
    const rawTitle = String(s.title || 'แบบสอบถาม "ใครเอ่ย"').trim();
    const teacherName = getTeacherDisplayNameForSession(s);
    const alreadyHasName = teacherName && rawTitle.toLowerCase().includes(teacherName.toLowerCase());
    const teacherSuffix = (teacherName && !alreadyHasName) ? ` ${teacherName}` : '';
    const modeTag = s.session_type === 'satisfaction' ? ' [⭐ ประเมิน]' : s.session_type === 'quiz' ? ' [📝 ข้อสอบ]' : '';
    opt.textContent = `#${seqNo}${modeTag} • ${rawTitle}${teacherSuffix}`;
    if (s.id === activeAdminSessionId) opt.selected = true;
    sel.appendChild(opt);
  });

  const activeSeq = seqMap.get(Number(activeAdminSessionId)) || 1;
  if (badge) badge.textContent = `รอบที่ #${activeSeq}`;
  const frontLink = document.getElementById('goSurveyFrontLink');
  if (frontLink && typeof getSurveyFrontUrl === 'function') {
    frontLink.href = getSurveyFrontUrl('ALL');
  }
  if (delBtn) delBtn.classList.toggle('hidden', !canEditContent() || teacherSessions.length <= 1);
}

async function switchAdminSession(newSessionId) {
  const parsed = Number(newSessionId);
  if (!parsed || parsed === activeAdminSessionId) return;
  activeAdminSessionId = parsed;
  localStorage.setItem('who_is_it_admin_session_id', String(activeAdminSessionId));
  selectedStudentIds.clear();
  const roomFilterEl = document.getElementById('adminClassroomFilter');
  if (roomFilterEl) roomFilterEl.value = 'ALL';
  renderSessionDropdown();
  initQrTab();
  await loadDashboard();
  showToast(`สลับไปยังรอบที่ #${getDisplaySessionNum(activeAdminSessionId)} แล้ว`);
}

function openCreateSessionModal() {
  const titleEl = document.getElementById('newSessTitle');
  if (titleEl) titleEl.value = '';
  document.getElementById('createSessionModal')?.classList.remove('hidden');
}

function closeCreateSessionModal() {
  document.getElementById('createSessionModal')?.classList.add('hidden');
}

async function createNewSession() {
  const session_type = (document.getElementById('newSessType')?.value || 'who_is_it').trim();
  const title = (document.getElementById('newSessTitle')?.value || '').trim();
  const subtitle = (document.getElementById('newSessSubtitle')?.value || '').trim();
  const copyQ = Boolean(document.getElementById('newSessCopyQuestions')?.checked);
  const copySt = Boolean(document.getElementById('newSessCopyStudents')?.checked);

  if (!title) return showToast('กรุณากรอกชื่อรอบแบบสอบถามหรือชื่อวิชา/ภาคเรียน', true);

  const btn = document.getElementById('confirmCreateSessionBtn');
  btn.disabled = true;
  btn.textContent = 'กำลังสร้าง...';

  try {
    const { data: { user } } = await db.auth.getUser();
    const { data: created, error } = await db
      .from('survey_sessions')
      .insert([{
        owner_id: user?.id || null,
        owner_email: (user?.email || '').trim().toLowerCase(),
        session_type,
        academic_year: (document.getElementById('newSessAcademicYear')?.value || '2569').trim() || '2569',
        title,
        subtitle: subtitle || (session_type === 'satisfaction' ? 'กรุณาเลือกระดับความพึงพอใจตามความเป็นจริง' : session_type === 'quiz' ? 'เลือกคำตอบที่ถูกต้องที่สุดเพียงข้อเดียว' : 'เลือกชื่อเพื่อนตามความรู้สึกจริง')
      }])
      .select()
      .single();

    if (error) throw error;
    const newId = created.id;

    if (copyQ && dashboardCache?.questions?.length > 0) {
      const qRows = dashboardCache.questions.map(q => ({
        session_id: newId,
        sort_order: q.sort_order,
        title: q.title,
        badge_title: q.badge_title || 'ผู้ได้รับรางวัลดีเด่น',
        is_active: q.is_active !== false
      }));
      await db.from('questions').insert(qRows);
    } else {
      const starterPool = session_type === 'satisfaction'
        ? DEFAULT_SATISFACTION_QUESTIONS
        : session_type === 'quiz'
          ? DEFAULT_QUIZ_QUESTIONS
          : DEFAULT_STARTER_QUESTIONS;
      const qRows = starterPool.map(q => ({ ...q, session_id: newId }));
      await db.from('questions').insert(qRows);
    }

    if (copySt && dashboardCache?.allStudents?.length > 0) {
      const stRows = dashboardCache.allStudents.map(s => ({
        session_id: newId,
        master_student_id: s.master_student_id || null,
        classroom: s.classroom || 'ทั่วไป',
        no: s.no || '',
        student_code: s.student_code || '',
        prefix: s.prefix || '',
        full_name: s.full_name,
        nickname: s.nickname || '',
        avatar_url: s.avatar_url || '',
        pin: s.pin || String(Math.floor(100000 + Math.random() * 900000))
      }));
      await db.from('students').insert(stRows);
    }

    closeCreateSessionModal();
    activeAdminSessionId = newId;
    localStorage.setItem('who_is_it_admin_session_id', String(newId));
    await initTeacherSessions(user || currentAdminUser);
    initQrTab();
    await loadDashboard();
    logAdminAudit('create_session', `สร้างรอบใหม่ #${newId} [${session_type}] ${title}`, newId);
    showToast(`สร้างรอบใหม่ "${title}" เรียบร้อยแล้ว`);
  } catch (err) {
    showToast('สร้างรอบไม่สำเร็จ: ' + err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'สร้างรอบใหม่ทันที';
  }
}

async function deleteCurrentSession() {
  if (teacherSessions.length <= 1) return showToast('ไม่สามารถลบรอบสุดท้ายได้', true);
  const currentObj = teacherSessions.find(s => s.id === activeAdminSessionId);
  const label = currentObj ? currentObj.title : `#${activeAdminSessionId}`;
  if (!confirm(`ยืนยันลบรอบแบบสอบถาม "${label}" ใช่หรือไม่?
(รายชื่อนักเรียน คำถาม และคำตอบทั้งหมดในรอบนี้จะถูกลบถาวร)`)) return;

  try {
    const { error } = await db.from('survey_sessions').delete().eq('id', activeAdminSessionId);
    if (error) throw error;
    const { data: { user } } = await db.auth.getUser();
    await initTeacherSessions(user || currentAdminUser);
    initQrTab();
    await loadDashboard();
    logAdminAudit('delete_session', `ลบรอบ "${label}"`, activeAdminSessionId);
    showToast(`ลบรอบ "${label}" เรียบร้อยแล้ว`);
  } catch (err) {
    showToast('ลบรอบไม่สำเร็จ: ' + err.message, true);
  }
}


window.onload = async () => {
  const { data: { session } } = await db.auth.getSession();
  if (session) {
    showDashboardUI(session.user);
  }
};

async function loginAdmin() {
  const email = document.getElementById('loginEmail').value.trim();
  const password = document.getElementById('loginPassword').value;
  if (!email || !password) return showToast('กรุณากรอกอีเมลและรหัสผ่าน', true);

  const btn = document.getElementById('loginBtn');
  btn.disabled = true;
  btn.textContent = 'กำลังเข้าสู่ระบบ...';

  const { data, error } = await db.auth.signInWithPassword({ email, password });
  btn.disabled = false;
  btn.textContent = 'เข้าสู่ระบบ';

  if (error) return showToast('เข้าสู่ระบบไม่สำเร็จ: ' + error.message, true);
  showDashboardUI(data.user);
}

async function logoutAdmin() {
  if (realtimeChannel) db.removeChannel(realtimeChannel);
  await db.auth.signOut();
  location.reload();
}

async function sendResetEmail() {
  const email = document.getElementById('loginEmail').value.trim();
  if (!email) return showToast('กรุณากรอกอีเมลในช่องด้านบนก่อนกดลืมรหัสผ่าน', true);

  const redirectTo = window.location.href.split('?')[0].replace('admin.html', 'reset-password.html');
  const { error } = await db.auth.resetPasswordForEmail(email, { redirectTo });
  if (error) return showToast('ส่งลิงก์ไม่สำเร็จ: ' + error.message, true);
  showToast('ส่งลิงก์ตั้งรหัสผ่านใหม่ไปที่อีเมลแล้ว');
}

async function showDashboardUI(userOrEmail) {
  const userObj = typeof userOrEmail === 'object' ? userOrEmail : { email: userOrEmail };
  document.getElementById('adminEmailLabel').textContent = userObj.email || '';
  document.getElementById('loginBox').classList.add('hidden');
  document.getElementById('dashboardBox').classList.remove('hidden');
  document.getElementById('logoutBtn').classList.remove('hidden');
  document.getElementById('adminProfileBtn')?.classList.remove('hidden');

  try {
    const role = await resolveUserRoleAndUI(userObj);
    if (role === null) return;
  } catch (e) {
    console.warn('resolveUserRoleAndUI fallback:', e);
  }

  try {
    await initTeacherSessions(userObj);
  } catch (e) {
    console.warn('initTeacherSessions fallback:', e);
    if (!teacherSessions.length) {
      teacherSessions = [{ id: 1, title: 'แบบสอบถาม "ใครเอ่ย" (รอบหลัก)' }];
      activeAdminSessionId = 1;
      renderSessionDropdown();
    }
  }

  initQrTab();
  await loadDashboard();
  subscribeRealtime();
  // โหลดคลังรายชื่อกลางแบบเบื้องหลัง ไม่บล็อกการแสดงผลหน้าแรก
  loadMasterRoster().catch(() => {});
}

let adminSyncTimer = null;
let openRadarNickname = null;

function subscribeRealtime() {
  if (realtimeChannel) return;
  const triggerAdminSync = () => {
    clearTimeout(adminSyncTimer);
    adminSyncTimer = setTimeout(() => loadDashboard(true), 350);
  };

  realtimeChannel = db
    .channel('admin-full-realtime')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'responses' }, (payload) => {
      onTeacherNewResponseInserted(payload?.new);
      triggerAdminSync();
    })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'responses' }, triggerAdminSync)
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'responses' }, triggerAdminSync)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'students' }, triggerAdminSync)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'questions' }, triggerAdminSync)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'survey_sessions' }, triggerAdminSync)
    .subscribe();
}

function switchTab(tab) {
  if (tab === 'devmsgs' && !canManageAccounts()) tab = 'summary';
  if (tab === 'teachers' && !canManageTeamHierarchy()) tab = 'summary';
  if ((tab === 'master' || tab === 'auditlog') && !canManageMasterRoster()) tab = 'summary';
  if ((tab === 'omr' || tab === 'students' || tab === 'questions' || tab === 'settings') && !canEditContent()) tab = 'summary';
  if (tab === 'overview' && !canManageMasterRoster()) tab = 'summary';
  ['summary', 'certs', 'responses', 'omr', 'students', 'questions', 'qr', 'settings', 'master', 'teachers', 'overview', 'auditlog', 'devmsgs'].forEach(t => {
    document.getElementById('tab_' + t)?.classList.toggle('hidden', t !== tab);
    document.getElementById('tabBtn_' + t)?.classList.toggle('tab-active', t === tab);
  });
  if (tab === 'devmsgs' && typeof loadDevMessages === 'function') loadDevMessages();
  if (tab === 'auditlog' && typeof loadAuditLogs === 'function') loadAuditLogs();
  if (tab === 'omr' && typeof refreshOmrTab === 'function') {
    refreshOmrTab();
  } else if (tab !== 'omr' && typeof stopOmrCamera === 'function') {
    stopOmrCamera();
  }
}

async function loadDashboard(isRealtime = false) {
  try {
    const fetchAllSessionRows = async (table, orderCol, ascending = true) => {
      const rows = [];
      const pageSize = 1000;
      let from = 0;
      while (true) {
        const { data, error } = await db
          .from(table)
          .select('*')
          .eq('session_id', activeAdminSessionId)
          .order(orderCol, { ascending })
          .range(from, from + pageSize - 1);
        if (error) return { data: rows, error };
        if (data && data.length > 0) rows.push(...data);
        if (!data || data.length < pageSize) break;
        from += pageSize;
      }
      return { data: rows, error: null };
    };

    const [stRes, qRes, respRes, sessRes] = await Promise.all([
      fetchAllSessionRows('students', 'id', true),
      db.from('questions').select('*').eq('session_id', activeAdminSessionId).order('sort_order', { ascending: true }),
      fetchAllSessionRows('responses', 'created_at', false),
      db.from('survey_sessions').select('*').eq('id', activeAdminSessionId).maybeSingle()
    ]);

    const allStudents = (stRes.data || []).sort((a, b) => (parseInt(a.no) || 9999) - (parseInt(b.no) || 9999));
    const questions = qRes.data || [];
    const activeQuestions = questions.filter(q => q.is_active);
    const allResponses = respRes.data || [];
    const rawSess = sessRes.data || { is_open: true, use_nickname: true, allow_my_stats: true, require_student_pin: true, prevent_same_vote_all: true, max_select: 3 };
    const settings = {
      ...rawSess,
      is_open: rawSess.is_open !== false,
      use_nickname: rawSess.use_nickname !== false,
      allow_my_stats: rawSess.allow_my_stats !== false,
      require_student_pin: rawSess.require_student_pin !== false,
      prevent_same_vote_all: rawSess.prevent_same_vote_all !== false,
      max_select: rawSess.max_select || 3,
      site_title: rawSess.title || rawSess.site_title || 'แบบสอบถาม "ใครเอ่ย"',
      site_subtitle: rawSess.subtitle ?? rawSess.site_subtitle ?? 'เลือกชื่อเพื่อนตามความรู้สึกจริง'
    };

    const sessBannerTitle = document.getElementById('settingsSessionLabel');
    const modeLabelTh = settings.session_type === 'quiz' ? 'แบบทดสอบ' : settings.session_type === 'satisfaction' ? 'แบบประเมิน' : 'ใครเอ่ย';
    const seqNum = typeof getDisplaySessionNum === 'function' ? getDisplaySessionNum(activeAdminSessionId) : activeAdminSessionId;
    const scopeLabelText = `รอบที่ #${seqNum} [${modeLabelTh}] • ${settings.site_title}`;
    if (sessBannerTitle) {
      sessBannerTitle.textContent = scopeLabelText;
    }
    const antispamScopeLbl = document.getElementById('settingsAntispamScopeLabel');
    if (antispamScopeLbl) antispamScopeLbl.textContent = `คุมเฉพาะ ${scopeLabelText}`;
    const antispamScopeDesc = document.getElementById('settingsAntispamScopeDesc');
    if (antispamScopeDesc) {
      antispamScopeDesc.textContent = (settings.session_type === 'satisfaction' || settings.session_type === 'quiz')
        ? `รอบนี้เป็นโหมด "${modeLabelTh}" — รหัส PIN / รหัสสุ่มคูปอง และตัวกันซ้ำคุมเฉพาะรอบนี้เท่านั้น`
        : `ปัจจุบันรอบนี้เป็นโหมด "${modeLabelTh}" — การตั้งค่านี้คุมเฉพาะรอบนี้เท่านั้น`;
    }
    const useNickname = settings.use_nickname !== false;

    // อัปเดตตัวเลือกห้องเรียน
    const classrooms = Array.from(new Set(allStudents.map(s => s.classroom || 'ทั่วไป'))).sort(compareClassrooms);
    const roomFilterEl = document.getElementById('adminClassroomFilter');
    const currentRoom = roomFilterEl.value || 'ALL';
    roomFilterEl.innerHTML = '<option value="ALL">ทั้งหมดทุกชั้น/ทับ</option>';
    classrooms.forEach(c => {
      const opt = document.createElement('option');
      opt.value = c;
      opt.textContent = c;
      if (c === currentRoom) opt.selected = true;
      roomFilterEl.appendChild(opt);
    });

    const selectedRoom = roomFilterEl.value;
    const students = selectedRoom === 'ALL' ? allStudents : allStudents.filter(s => (s.classroom || 'ทั่วไป') === selectedRoom);
    const responses = selectedRoom === 'ALL' ? allResponses : allResponses.filter(r => (r.classroom || 'ทั่วไป') === selectedRoom);

    const submittedSet = new Set(responses.map(r => `${r.classroom || 'ทั่วไป'}::${r.full_name}`));
    const notSubmitted = students.filter(s => !submittedSet.has(`${s.classroom || 'ทั่วไป'}::${s.full_name}`));

    // คำนวณคะแนนโหวต
    const counts = {};
    const nickToStudent = {};
    const initNick = (nick) => {
      if (!nick || nick === 'ไม่มี') return;
      if (!counts[nick]) counts[nick] = new Array(activeQuestions.length).fill(0);
    };
    students.forEach(s => {
      const shortFirst = String(s.full_name || '').replace(/^(นางสาว|นาย|น\.ส\.|ด\.ช\.|ด\.ญ\.|เด็กชาย|เด็กหญิง)\s*/g, '').trim().split(/\s+/)[0];
      const displayKey = useNickname ? ((s.nickname || '').trim() || shortFirst) : shortFirst;
      if (displayKey) {
        initNick(displayKey);
        nickToStudent[displayKey] = s;
      }
      if (shortFirst && !nickToStudent[shortFirst]) nickToStudent[shortFirst] = s;
      if ((s.nickname || '').trim() && !nickToStudent[s.nickname.trim()]) nickToStudent[s.nickname.trim()] = s;
    });

    responses.forEach(r => {
      const ansArr = Array.isArray(r.answers) ? r.answers : [];
      ansArr.forEach((picks, qIdx) => {
        if (!Array.isArray(picks) || qIdx >= activeQuestions.length) return;
        picks.forEach(nick => {
          if (!nick || nick === 'ไม่มี') return;
          initNick(nick);
          counts[nick][qIdx] += 1;
        });
      });
    });

    const leaderboard = Object.keys(counts).map(nick => ({
      nickname: nick,
      student: nickToStudent[nick] || null,
      scores: counts[nick],
      total: counts[nick].reduce((a, b) => a + b, 0)
    })).sort((a, b) => b.total - a.total);

    const topByQuestion = activeQuestions.map((qObj, qIdx) => {
      let maxScore = 0;
      let winners = [];
      let winnerObjs = [];
      leaderboard.forEach(row => {
        const sc = row.scores[qIdx];
        if (sc > maxScore) {
          maxScore = sc;
          winners = [row.nickname];
          winnerObjs = [row];
        } else if (sc === maxScore && sc > 0) {
          winners.push(row.nickname);
          winnerObjs.push(row);
        }
      });
      return {
        question: qObj.title,
        badgeTitle: qObj.badge_title || 'ผู้ได้รับรางวัลดีเด่น',
        winners: maxScore > 0 ? winners.join(', ') : '-',
        winnerObjs,
        score: maxScore
      };
    });

    dashboardCache = { allStudents, allResponses, students, questions, activeQuestions, responses, leaderboard, topByQuestion, selectedRoom, settings };
    if (typeof refreshOmrTab === 'function') refreshOmrTab();
    renderRoomPills();

    // อัปเดตตัวเลือกห้องในแท็บ QR Code
    const qrRoomEl = document.getElementById('qrRoomSelect');
    if (qrRoomEl) {
      const prevQrRoom = qrRoomEl.value || 'ALL';
      qrRoomEl.innerHTML = '<option value="ALL">ทุกชั้น/ทับ (หน้าหลัก)</option>';
      classrooms.forEach(c => {
        const opt = document.createElement('option');
        opt.value = c;
        opt.textContent = c;
        if (c === prevQrRoom) opt.selected = true;
        qrRoomEl.appendChild(opt);
      });
      updateQrByRoom();
    }

    // อัปเดตสถิติ + Progress Bar
    const pct = students.length > 0 ? Math.round((submittedSet.size / students.length) * 100) : 0;
    document.getElementById('statSubmitted').textContent = `${submittedSet.size} / ${students.length}`;
    document.getElementById('statPending').textContent = notSubmitted.length;
    const pctEl = document.getElementById('statPercentText');
    const barEl = document.getElementById('statProgressBar');
    if (pctEl) pctEl.textContent = `${pct}%`;
    if (barEl) barEl.style.width = `${pct}%`;
    dashboardCache.notSubmitted = notSubmitted;
    dashboardCache.selectedRoom = selectedRoom;

    if (notSubmitted.length > 0) {
      document.getElementById('pendingBox').classList.remove('hidden');
      if (selectedRoom === 'ALL' && classrooms.length > 1) {
        const groupedHtml = classrooms.map(c => {
          const roomPending = notSubmitted.filter(s => (s.classroom || 'ทั่วไป') === c);
          if (roomPending.length === 0) return '';
          const namesStr = roomPending.map(s => `${s.no ? s.no + '.' : ''}${formatFullName(s)}${s.nickname ? ' (' + s.nickname + ')' : ''}`).join(', ');
          return `<div class="mt-1"><span class="font-bold">[${escapeHtml(c)} - เหลือ ${roomPending.length} คน]:</span> ${escapeHtml(namesStr)}</div>`;
        }).filter(Boolean).join('');
        document.getElementById('pendingList').innerHTML = groupedHtml;
      } else {
        document.getElementById('pendingList').textContent =
          notSubmitted.map(s => `${s.no ? s.no + '.' : ''}${formatFullName(s)}${s.nickname ? ' (' + s.nickname + ')' : ''}`).join(', ');
      }
    } else {
      document.getElementById('pendingBox').classList.add('hidden');
    }

    // แชมป์แต่ละข้อ
    document.getElementById('topQuestionsList').innerHTML = topByQuestion.map(item => `
      <div class="flex items-center justify-between bg-slate-50 dark:bg-slate-800 px-3 py-2 rounded-lg border border-slate-100 dark:border-slate-700">
        <span>${escapeHtml(item.question)}</span>
        <span class="font-semibold text-indigo-600 dark:text-indigo-400 shrink-0 ml-2">${escapeHtml(item.winners)} (${Number(item.score || 0)})</span>
      </div>
    `).join('');

    // ตารางรวม + ปุ่มดูกราฟรายคน (แสดงป้ายชั้น/ทับกำกับเมื่อดูรวมหลายห้อง)
    document.getElementById('leaderboardBody').innerHTML = leaderboard.map((row, i) => {
      const roomBadge = (selectedRoom === 'ALL' && classrooms.length > 1 && row.student?.classroom)
        ? ` <span class="ml-1.5 text-[10px] font-semibold px-2 py-0.5 rounded-full border ${getRoomBadgeColor(row.student.classroom)}">${escapeHtml(row.student.classroom)}</span>`
        : '';
      return `
      <tr>
        <td class="px-3 py-2 text-slate-500">${i + 1}</td>
        <td class="px-3 py-2 font-medium">${escapeHtml(row.nickname)}${roomBadge}</td>
        <td class="px-3 py-2 text-right font-bold text-indigo-600 dark:text-indigo-400">${row.total}</td>
        <td class="px-3 py-2 text-right">
          <button onclick="openRadarModal('${escapeJs(row.nickname)}')" class="text-xs bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 px-2.5 py-1 rounded-lg hover:opacity-80">
            🕸️ จุดเด่น
          </button>
        </td>
      </tr>
    `;
    }).join('');

    // เกียรติบัตรดีเด่น
    renderCertificatesTab(topByQuestion);

    // ตารางคำตอบรายคน (รองรับค้นหา)
    renderFilteredResponses();

    // ตารางจัดการนักเรียน & คำถาม (ป้องกันการเด้งหลุดโฟกัสขณะครูพิมพ์แก้ไขอยู่)
    const activeEl = document.activeElement;
    const isEditingStudents = isRealtime && activeEl && activeEl.closest('#studentsManageBody');
    const isEditingQuestions = isRealtime && activeEl && activeEl.closest('#questionsManageList');
    const isEditingSettings = isRealtime && activeEl && activeEl.closest('#tab_settings');

    if (!isEditingStudents) renderFilteredStudents();
    if (!isEditingQuestions) renderQuestionsManageList(questions);

    // สรุปผลตามโหมด (ใครเอ่ย / ประเมินความพึงพอใจ / แบบทดสอบ)
    if (typeof renderSpecialModeSummary === 'function') {
      renderSpecialModeSummary(settings.session_type || 'who_is_it', activeQuestions, students, responses);
    }
    if (typeof syncQuestionFormByMode === 'function') syncQuestionFormByMode();
    if (typeof syncAdminTabsByMode === 'function') syncAdminTabsByMode();

    // กราฟแท่ง Top 10
    renderChart(leaderboard.slice(0, 10));

    // อัปเดตหน้าต่าง Radar รายคนหากเปิดค้างไว้
    if (isRealtime && openRadarNickname && !document.getElementById('radarModal').classList.contains('hidden')) {
      openRadarModal(openRadarNickname);
    }

    // ค่าตั้งค่า
    if (!isEditingSettings) {
      document.getElementById('set_siteTitle').value = settings.site_title || 'แบบสอบถาม "ใครเอ่ย"';
      document.getElementById('set_siteSubtitle').value = settings.site_subtitle || '';
      document.getElementById('set_isOpen').checked = Boolean(settings.is_open);
      const useNickEl = document.getElementById('set_useNickname');
      if (useNickEl) useNickEl.checked = settings.use_nickname !== false;
      const showQuizEl = document.getElementById('set_showQuizResult');
      if (showQuizEl) showQuizEl.checked = settings.show_quiz_result !== false;
      const shufQEl = document.getElementById('set_quizShuffleQuestions');
      if (shufQEl) shufQEl.checked = Boolean(settings.quiz_shuffle_questions);
      const shufCEl = document.getElementById('set_quizShuffleChoices');
      if (shufCEl) shufCEl.checked = Boolean(settings.quiz_shuffle_choices);
      const timeLimEl = document.getElementById('set_quizTimeLimitMinutes');
      if (timeLimEl) timeLimEl.value = Number(settings.quiz_time_limit_minutes) || 0;
      const detTabEl = document.getElementById('set_quizDetectTabSwitch');
      if (detTabEl) detTabEl.checked = Boolean(settings.quiz_detect_tab_switch);
      const maxTabEl = document.getElementById('set_quizMaxTabSwitches');
      if (maxTabEl) maxTabEl.value = Number(settings.quiz_max_tab_switches) || 0;
      const whUrlEl = document.getElementById('set_webhookUrl');
      if (whUrlEl) whUrlEl.value = settings.webhook_url || '';
      const whNotifyEl = document.getElementById('set_webhookNotifyOnSubmit');
      if (whNotifyEl) whNotifyEl.checked = Boolean(settings.webhook_notify_on_submit);
      const satLockEl = document.getElementById('set_satLockDevice');
      if (satLockEl) satLockEl.checked = settings.sat_lock_device !== false;
      const satLockRoomEl = document.getElementById('set_satLockRoom');
      if (satLockRoomEl) satLockRoomEl.checked = Boolean(settings.sat_lock_room);
      const satFpEl = document.getElementById('set_satUseFingerprint');
      if (satFpEl) satFpEl.checked = Boolean(settings.sat_use_fingerprint);
      const satPinEl = document.getElementById('set_satRequirePin');
      if (satPinEl) satPinEl.checked = Boolean(settings.sat_require_pin);
      const satCoupEl = document.getElementById('set_satRequireCoupon');
      if (satCoupEl) satCoupEl.checked = Boolean(settings.sat_require_coupon);
      const satMinEl = document.getElementById('set_satMinSeconds');
      if (satMinEl) satMinEl.value = Number(settings.sat_min_seconds) || 0;
      const satCoupTxt = document.getElementById('set_satCouponsTextarea');
      if (satCoupTxt) {
        const arr = Array.isArray(settings.sat_coupons_json) ? settings.sat_coupons_json : [];
        satCoupTxt.value = arr.join(', ');
      }
      if (typeof toggleSatCouponBox === 'function') toggleSatCouponBox();
      const allowStatsEl = document.getElementById('set_allowMyStats');
      if (allowStatsEl) allowStatsEl.checked = settings.allow_my_stats !== false;
      const closeAtEl = document.getElementById('set_closeAt');
      if (closeAtEl) {
        if (settings.close_at) {
          const d = new Date(settings.close_at);
          if (!isNaN(d.getTime())) {
            const pad = n => String(n).padStart(2, '0');
            closeAtEl.value = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
          } else {
            closeAtEl.value = '';
          }
        } else {
          closeAtEl.value = '';
        }
      }
      const allowTextEl = document.getElementById('set_allowTextAnswer');
      if (allowTextEl) allowTextEl.checked = Boolean(settings.allow_text_answer);
      document.getElementById('set_maxSelect').value = settings.max_select || 3;
      document.getElementById('set_requireStudentPin').checked = settings.require_student_pin !== false;
      document.getElementById('set_preventSameVoteAll').checked = settings.prevent_same_vote_all !== false;
      document.getElementById('set_allowSelfVote').checked = Boolean(settings.allow_self_vote);
      document.getElementById('set_allowDuplicateSubmit').checked = Boolean(settings.allow_duplicate_submit);
      const notifySubEl = document.getElementById('set_notifyOnSubmit');
      if (notifySubEl) notifySubEl.checked = isTeacherSubmitNotifyEnabled();
    }
  } catch (err) {
    showToast('โหลดข้อมูลไม่สำเร็จ: ' + err.message, true);
  }
}

// ================= Radar Chart รายบุคคล =================
function openRadarModal(nickname) {
  if (!dashboardCache) return;
  openRadarNickname = nickname;
  const row = dashboardCache.leaderboard.find(r => r.nickname === nickname);
  if (!row) return;

  const fullTitle = row.student ? `${row.student.full_name} (${nickname})` : nickname;
  document.getElementById('radarModalTitle').textContent = `🕸️ จุดเด่น 15 ด้าน: ${fullTitle}`;
  document.getElementById('radarModal').classList.remove('hidden');

  const ctx = document.getElementById('adminRadarChart').getContext('2d');
  if (adminRadarInstance) adminRadarInstance.destroy();
  adminRadarInstance = new Chart(ctx, {
    type: 'radar',
    data: {
      labels: dashboardCache.activeQuestions.map((_, i) => `ข้อ ${i + 1}`),
      datasets: [{
        label: `คะแนนโหวต (${nickname})`,
        data: row.scores,
        backgroundColor: 'rgba(79, 70, 229, 0.25)',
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

  document.getElementById('radarModalBreakdown').innerHTML = dashboardCache.activeQuestions.map((q, i) => `
    <div class="flex justify-between items-center bg-slate-50 dark:bg-slate-800 px-3 py-1.5 rounded-lg">
      <span>${escapeHtml(q.title)}</span>
      <span class="font-bold text-indigo-600 dark:text-indigo-400 shrink-0 ml-2">${Number(row.scores[i] || 0)} คะแนน</span>
    </div>
  `).join('');
}

function closeRadarModal() {
  openRadarNickname = null;
  document.getElementById('radarModal').classList.add('hidden');
}

// ================= เกียรติบัตรดีเด่น =================
function renderCertificatesTab(topByQuestion) {
  initCertBuilderUI();
  const sType = getActiveSessionType();
  const secTitle = document.getElementById('certSectionTitle');
  const secDesc = document.getElementById('certSectionDesc');
  const allBtn = document.getElementById('printAllCertsBtn');
  const container = document.getElementById('certificatesList');

  if (sType === 'quiz') {
    if (secTitle) secTitle.textContent = '🏅 ใบประกาศผลสอบ / เกียรติบัตรผู้เข้าสอบ (A4 แนวนอน)';
    if (secDesc) secDesc.textContent = 'โหมดแบบทดสอบออนไลน์ไม่ได้ใช้ระบบโหวตเพื่อน — สามารถพิมพ์เกียรติบัตรหรือใบประกาศของผู้ทำแบบทดสอบได้';
    if (allBtn) allBtn.textContent = '🖨️ พิมพ์ใบประกาศทั้งหมด';

    const respondents = dashboardCache?.responses || [];
    const maxTotal = (dashboardCache?.activeQuestions || []).reduce((s, q) => s + (Number(q.points) || 1), 0);

    if (!respondents.length) {
      container.innerHTML = '<div class="col-span-full text-center text-xs text-slate-400 py-8">ยังไม่มีผู้ส่งคำตอบแบบทดสอบในรอบนี้</div>';
      return;
    }

    container.innerHTML = respondents.map(r => {
      let sc = 0;
      (dashboardCache?.activeQuestions || []).forEach((qObj, idx) => {
        const ans = Array.isArray(r.answers) ? String(r.answers[idx] || '').trim() : '';
        const corr = String(qObj.correct_answer || '').trim();
        if (corr && ans === corr) sc += (Number(qObj.points) || 1);
      });
      const fullName = formatFullName(r);
      const safeName = fullName.replace(/'/g, "\'");
      const safeSub = `${r.classroom ? r.classroom + ' • ' : ''}คะแนน ${sc}/${maxTotal}`;
      return `
        <div class="border dark:border-slate-700 rounded-xl p-3.5 bg-slate-50/70 dark:bg-slate-800/60 flex flex-col justify-between gap-2">
          <div>
            <div class="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold">ผู้ผ่านการทำแบบทดสอบ</div>
            <div class="text-sm font-bold mt-1 text-indigo-700 dark:text-indigo-300">${escapeHtml(fullName)} ${r.classroom ? `<span class="text-xs font-normal text-slate-500">(${escapeHtml(r.classroom)})</span>` : ''}</div>
            <div class="text-xs text-slate-500 mt-0.5">คะแนนที่ได้: <b>${sc} / ${maxTotal}</b></div>
          </div>
          <button type="button" onclick="openManualCertForStudent('${safeName}', 'ผู้ผ่านการทำแบบทดสอบ', '${safeSub.replace(/'/g, "\'")}')"
            class="w-full py-1.5 rounded-lg text-xs font-semibold bg-amber-500 hover:bg-amber-600 text-white">
            🖨️ พิมพ์ใบประกาศ
          </button>
        </div>
      `;
    }).join('');
    return;
  }

  if (sType === 'satisfaction') {
    if (secTitle) secTitle.textContent = '🏅 เกียรติบัตร / ใบขอบคุณผู้จัดกิจกรรมหรือผู้ประเมิน (A4 แนวนอน)';
    if (secDesc) secDesc.textContent = 'โหมดแบบประเมินความพึงพอใจไม่ได้ใช้ระบบคะแนนโหวตเพื่อน — สามารถพิมพ์เกียรติบัตรหรือใบขอบคุณได้ทันที';
    if (allBtn) allBtn.classList.add('hidden');

    const respCnt = (dashboardCache?.responses || []).length;
    container.innerHTML = `
      <div class="col-span-full border dark:border-slate-700 rounded-xl p-4 bg-slate-50/70 dark:bg-slate-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div class="text-xs font-bold text-indigo-700 dark:text-indigo-300">พิมพ์เกียรติบัตร / ใบขอบคุณแบบกำหนดชื่อเอง</div>
          <div class="text-xs text-slate-500 mt-0.5">มีผู้ส่งแบบประเมินแล้ว ${respCnt} รายการ • ระบุชื่อผู้รับบนเกียรติบัตรได้ทันที</div>
        </div>
        <button type="button" onclick="openCustomSatisfactionCert()" class="px-4 py-2 rounded-lg text-xs font-semibold bg-amber-500 hover:bg-amber-600 text-white shrink-0">
          🖨️ สร้าง/พิมพ์เกียรติบัตร
        </button>
      </div>
    `;
    return;
  }

  if (allBtn) {
    allBtn.classList.remove('hidden');
    allBtn.textContent = '🖨️ พิมพ์เกียรติบัตรทั้งหมดทุกข้อ';
  }
  if (secTitle) secTitle.textContent = '🏆 ออกเกียรติบัตรผู้ได้รับคะแนนโหวตสูงสุดแต่ละด้าน (A4 แนวนอน • 1 แผ่นต่อ 1 คน)';
  if (secDesc) secDesc.textContent = 'หากมีผู้ได้คะแนนอันดับ 1 เสมอกันหลายคน ระบบจะแยกเป็นเกียรติบัตรคนละ 1 แผ่นให้อัตโนมัติ';

  container.innerHTML = topByQuestion.map((item, idx) => {
    const hasWinner = item.score > 0 && item.winnerObjs.length > 0;
    const displayNames = hasWinner
      ? item.winnerObjs.map(w => (() => { const st = resolveStudentObjForCert(w); return st ? `${formatFullName(st)} (${w.nickname})` : w.nickname; })()).join(', ')
      : 'ยังไม่มีคะแนนโหวต';

    return `
      <div class="border dark:border-slate-700 rounded-xl p-3.5 bg-slate-50/70 dark:bg-slate-800/60 flex flex-col justify-between gap-2">
        <div>
          <div class="text-[11px] text-amber-700 dark:text-amber-400 font-semibold">${item.badgeTitle}</div>
          <div class="text-xs text-slate-500 mt-0.5">${item.question}</div>
          <div class="text-sm font-bold mt-1.5 text-indigo-700 dark:text-indigo-300">${displayNames}</div>
        </div>
        <button ${hasWinner ? '' : 'disabled'} onclick="openCertModal(${idx})"
          class="w-full py-1.5 rounded-lg text-xs font-semibold ${hasWinner ? 'bg-amber-500 hover:bg-amber-600 text-white' : 'bg-slate-200 text-slate-400 cursor-not-allowed'}">
          🖨️ พิมพ์เกียรติบัตร (${item.score} โหวต)
        </button>
      </div>
    `;
  }).join('');
}

function openManualCertForStudent(recipientName, badgeTitle, reasonText) {
  const customItem = {
    badgeTitle: badgeTitle || 'เกียรติบัตร',
    question: reasonText || (dashboardCache?.settings?.title || ''),
    winnerObjs: [{ nickname: recipientName, student: null }]
  };
  renderCertModalSheets([customItem], `🏅 ${badgeTitle}: ${recipientName}`);
}

function openCustomSatisfactionCert() {
  const name = prompt('กรอกชื่อ-นามสกุลผู้รับเกียรติบัตร / ใบขอบคุณ:');
  if (!name || !name.trim()) return;
  openManualCertForStudent(
    name.trim(),
    'ใบขอบคุณและเกียรติบัตร',
    dashboardCache?.settings?.title || 'แบบประเมินความพึงพอใจ'
  );
}

const CERT_BUILDER_STORAGE_KEY = 'who_is_it_cert_builder_v1';

function getCertBuilderConfig() {
  const fallback = {
    schoolName: '',
    signerName: 'ครูประจำชั้น / ผู้จัดกิจกรรม',
    signerTitle: '',
    logoDataUrl: '',
    sigDataUrl: '',
    logoSize: 76,
    sigSize: 60
  };
  try {
    const raw = localStorage.getItem(CERT_BUILDER_STORAGE_KEY);
    if (!raw) return fallback;
    return { ...fallback, ...JSON.parse(raw) };
  } catch (_) {
    return fallback;
  }
}

function setCertBuilderConfig(cfg) {
  try {
    localStorage.setItem(CERT_BUILDER_STORAGE_KEY, JSON.stringify(cfg));
  } catch (err) {
    showToast('บันทึกข้อมูลรูปเกียรติบัตรไม่สำเร็จ (ไฟล์อาจใหญ่เกินไป): ' + err.message, true);
  }
}

function initCertBuilderUI() {
  const cfg = getCertBuilderConfig();
  const schoolEl = document.getElementById('certSchoolNameInput');
  const signerEl = document.getElementById('certSignerInput');
  const titleEl = document.getElementById('certSignerTitleInput');
  const logoRange = document.getElementById('certLogoSizeRange');
  const sigRange = document.getElementById('certSigSizeRange');

  if (schoolEl) schoolEl.value = cfg.schoolName || '';
  if (signerEl) signerEl.value = cfg.signerName || 'ครูประจำชั้น / ผู้จัดกิจกรรม';
  if (titleEl) titleEl.value = cfg.signerTitle || '';
  if (logoRange) logoRange.value = String(cfg.logoSize || 76);
  if (sigRange) sigRange.value = String(cfg.sigSize || 60);

  refreshCertBuilderPreviews(cfg);
}

function refreshCertBuilderPreviews(cfg = getCertBuilderConfig()) {
  const logoThumb = document.getElementById('certLogoThumb');
  const logoPh = document.getElementById('certLogoPlaceholder');
  const clearLogoBtn = document.getElementById('clearCertLogoBtn');
  const logoSizeVal = document.getElementById('certLogoSizeVal');

  if (logoSizeVal) logoSizeVal.textContent = `${cfg.logoSize || 76}px`;
  if (cfg.logoDataUrl) {
    if (logoThumb) { logoThumb.src = cfg.logoDataUrl; logoThumb.classList.remove('hidden'); }
    if (logoPh) logoPh.classList.add('hidden');
    if (clearLogoBtn) clearLogoBtn.classList.remove('hidden');
  } else {
    if (logoThumb) { logoThumb.src = ''; logoThumb.classList.add('hidden'); }
    if (logoPh) logoPh.classList.remove('hidden');
    if (clearLogoBtn) clearLogoBtn.classList.add('hidden');
  }

  const sigThumb = document.getElementById('certSigThumb');
  const sigPh = document.getElementById('certSigPlaceholder');
  const clearSigBtn = document.getElementById('clearCertSigBtn');
  const sigSizeVal = document.getElementById('certSigSizeVal');

  if (sigSizeVal) sigSizeVal.textContent = `${cfg.sigSize || 60}px`;
  if (cfg.sigDataUrl) {
    if (sigThumb) { sigThumb.src = cfg.sigDataUrl; sigThumb.classList.remove('hidden'); }
    if (sigPh) sigPh.classList.add('hidden');
    if (clearSigBtn) clearSigBtn.classList.remove('hidden');
  } else {
    if (sigThumb) { sigThumb.src = ''; sigThumb.classList.add('hidden'); }
    if (sigPh) sigPh.classList.remove('hidden');
    if (clearSigBtn) clearSigBtn.classList.add('hidden');
  }
}

function saveCertBuilderText() {
  const cfg = getCertBuilderConfig();
  cfg.schoolName = (document.getElementById('certSchoolNameInput')?.value || '').trim();
  cfg.signerName = (document.getElementById('certSignerInput')?.value || '').trim() || 'ครูประจำชั้น';
  cfg.signerTitle = (document.getElementById('certSignerTitleInput')?.value || '').trim();
  cfg.logoSize = Math.max(48, Math.min(128, Number(document.getElementById('certLogoSizeRange')?.value) || 76));
  cfg.sigSize = Math.max(36, Math.min(110, Number(document.getElementById('certSigSizeRange')?.value) || 60));
  setCertBuilderConfig(cfg);
  refreshCertBuilderPreviews(cfg);
}

function handleCertImageUpload(type, event) {
  const file = event?.target?.files?.[0];
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    return showToast('กรุณาเลือกไฟล์รูปภาพ (PNG, JPG หรือ WEBP)', true);
  }

  const reader = new FileReader();
  reader.onload = function (evt) {
    const rawDataUrl = String(evt.target.result || '');
    const img = new Image();
    img.onload = function () {
      try {
        const maxDim = 600;
        let w = img.naturalWidth || img.width || 300;
        let h = img.naturalHeight || img.height || 300;
        if (w > maxDim || h > maxDim) {
          const ratio = Math.min(maxDim / w, maxDim / h);
          w = Math.max(1, Math.round(w * ratio));
          h = Math.max(1, Math.round(h * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        // บันทึกเป็น PNG เพื่อรักษาพื้นหลังโปร่งใสของโลโก้และลายเซ็น
        const optimizedDataUrl = canvas.toDataURL('image/png');
        const cfg = getCertBuilderConfig();
        if (type === 'logo') cfg.logoDataUrl = optimizedDataUrl;
        else cfg.sigDataUrl = optimizedDataUrl;
        setCertBuilderConfig(cfg);
        refreshCertBuilderPreviews(cfg);
        showToast(type === 'logo' ? 'อัปโหลดโลโก้โรงเรียนเรียบร้อยแล้ว' : 'อัปโหลดรูปลายเซ็น PNG เรียบร้อยแล้ว');
      } catch (err) {
        showToast('ประมวลผลรูปภาพไม่สำเร็จ: ' + err.message, true);
      }
    };
    img.onerror = function () {
      showToast('ไม่สามารถอ่านไฟล์รูปภาพนี้ได้', true);
    };
    img.src = rawDataUrl;
  };
  reader.readAsDataURL(file);
}

function clearCertImage(type) {
  const cfg = getCertBuilderConfig();
  if (type === 'logo') {
    cfg.logoDataUrl = '';
    const inp = document.getElementById('certLogoFileInput');
    if (inp) inp.value = '';
  } else {
    cfg.sigDataUrl = '';
    const inp = document.getElementById('certSigFileInput');
    if (inp) inp.value = '';
  }
  setCertBuilderConfig(cfg);
  refreshCertBuilderPreviews(cfg);
  showToast(type === 'logo' ? 'ลบโลโก้โรงเรียนแล้ว' : 'ลบลายเซ็นแล้ว');
}

function resetCertBuilderAll() {
  if (!confirm('รีเซ็ตโลโก้ ลายเซ็น และข้อความบนเกียรติบัตรกลับเป็นค่าเริ่มต้น?')) return;
  localStorage.removeItem(CERT_BUILDER_STORAGE_KEY);
  const logoInp = document.getElementById('certLogoFileInput');
  const sigInp = document.getElementById('certSigFileInput');
  if (logoInp) logoInp.value = '';
  if (sigInp) sigInp.value = '';
  initCertBuilderUI();
  showToast('รีเซ็ตการตั้งค่าเกียรติบัตรเรียบร้อยแล้ว');
}

let currentCertSheetsHtml = '';

function resolveStudentObjForCert(winnerObj) {
  if (winnerObj?.student && winnerObj.student.full_name) return winnerObj.student;
  const key = String(winnerObj?.nickname || '').trim();
  if (!key) return null;
  const keyClean = key.replace(/^(นางสาว|นาย|น\.ส\.|ด\.ช\.|ด\.ญ\.|เด็กชาย|เด็กหญิง)\s*/g, '').trim();

  const pools = [
    dashboardCache?.students || [],
    dashboardCache?.allStudents || [],
    typeof masterRosterCache !== 'undefined' ? masterRosterCache : []
  ];

  for (const pool of pools) {
    // 1. ตรงกับชื่อเล่น, ชื่อเต็ม, หรือชื่อต้นแบบเป๊ะๆ
    let found = pool.find(s => {
      const nick = String(s.nickname || '').trim();
      const fn = String(s.full_name || '').trim();
      const fullWithPrefix = formatFullName(s);
      const shortFirst = fn.replace(/^(นางสาว|นาย|น\.ส\.|ด\.ช\.|ด\.ญ\.|เด็กชาย|เด็กหญิง)\s*/g, '').trim().split(/\s+/)[0];
      return nick === key || fn === key || fullWithPrefix === key || shortFirst === key || shortFirst === keyClean;
    });
    if (found) return found;

    // 2. ชื่อจริงขึ้นต้นด้วยคำที่โหวต (กรณีโหวตเฉพาะชื่อจริงโดยไม่มีนามสกุล)
    found = pool.find(s => {
      const fnClean = String(s.full_name || '').replace(/^(นางสาว|นาย|น\.ส\.|ด\.ช\.|ด\.ญ\.|เด็กชาย|เด็กหญิง)\s*/g, '').trim();
      return keyClean && (fnClean === keyClean || fnClean.startsWith(keyClean + ' '));
    });
    if (found) return found;
  }
  return null;
}

function getCertificateRecipientDisplay(winnerObj) {
  const st = resolveStudentObjForCert(winnerObj);
  if (st) {
    const formatted = formatFullName(st);
    const roomParts = [];
    if (st.classroom) roomParts.push(`ชั้น ${st.classroom}`);
    if (st.no) roomParts.push(`เลขที่ ${st.no}`);
    return {
      fullName: formatted || winnerObj.nickname,
      roomText: roomParts.join(' • ')
    };
  }
  return {
    fullName: winnerObj?.nickname || '-',
    roomText: ''
  };
}

const CERT_CORNER_ORNAMENT_SVG = `
  <svg viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg" class="w-full h-full">
    <path d="M6 94 L6 16 Q6 6 16 6 L94 6" stroke="#b45309" stroke-width="3.5" fill="none"/>
    <path d="M15 80 L15 22 Q15 15 22 15 L80 15" stroke="#1e3a8a" stroke-width="1.8" fill="none"/>
    <path d="M16 16 C32 16 40 24 44 38 C30 34 22 26 16 16 Z" fill="#d97706" fill-opacity="0.85"/>
    <path d="M26 26 C38 22 50 22 60 15 C48 14 36 16 26 26 Z" fill="#1e3a8a" fill-opacity="0.8"/>
    <path d="M26 26 C22 38 22 50 15 60 C14 48 16 36 26 26 Z" fill="#1e3a8a" fill-opacity="0.8"/>
    <circle cx="16" cy="16" r="5" fill="#f59e0b" stroke="#1e3a8a" stroke-width="1.5"/>
    <circle cx="48" cy="15" r="2.2" fill="#d97706"/>
    <circle cx="15" cy="48" r="2.2" fill="#d97706"/>
  </svg>
`;

const CERT_WATERMARK_SVG = `
  <svg viewBox="0 0 240 240" fill="none" xmlns="http://www.w3.org/2000/svg" class="w-full h-full">
    <circle cx="120" cy="120" r="108" stroke="#b45309" stroke-width="2" stroke-dasharray="6 6"/>
    <circle cx="120" cy="120" r="92" stroke="#1e3a8a" stroke-width="2.5"/>
    <circle cx="120" cy="120" r="72" stroke="#d97706" stroke-width="1.5"/>
    <polygon points="120,26 138,88 202,88 150,126 170,188 120,150 70,188 90,126 38,88 102,88" fill="#d97706" fill-opacity="0.45" stroke="#b45309" stroke-width="2"/>
    <circle cx="120" cy="120" r="28" fill="#1e3a8a" fill-opacity="0.25"/>
  </svg>
`;

const CERT_DEFAULT_CREST_SVG = `
  <svg viewBox="0 0 80 80" width="58" height="58" fill="none" xmlns="http://www.w3.org/2000/svg" style="margin:0 auto;">
    <path d="M28 46 L20 74 L32 67 L38 75 L40 50 Z" fill="#1e3a8a"/>
    <path d="M52 46 L60 74 L48 67 L42 75 L40 50 Z" fill="#1d4ed8"/>
    <circle cx="40" cy="30" r="22" fill="#f59e0b" stroke="#b45309" stroke-width="2.5"/>
    <circle cx="40" cy="30" r="16.5" fill="#fef3c7" stroke="#d97706" stroke-width="1.5"/>
    <polygon points="40,17 44,26 53,27 46,33 48,42 40,37 32,42 34,33 27,27 36,26" fill="#d97706"/>
  </svg>
`;

const CERT_NAME_DIVIDER_SVG = `
  <svg viewBox="0 0 280 18" fill="none" xmlns="http://www.w3.org/2000/svg" class="cert-name-divider">
    <line x1="10" y1="9" x2="115" y2="9" stroke="#d97706" stroke-width="1.4"/>
    <line x1="165" y1="9" x2="270" y2="9" stroke="#d97706" stroke-width="1.4"/>
    <polygon points="140,2 148,9 140,16 132,9" fill="#1e3a8a"/>
    <circle cx="123" cy="9" r="2.5" fill="#f59e0b"/>
    <circle cx="157" cy="9" r="2.5" fill="#f59e0b"/>
  </svg>
`;

const CERT_GOLD_SEAL_SVG = `
  <svg viewBox="0 0 110 120" fill="none" xmlns="http://www.w3.org/2000/svg" class="w-full h-full">
    <path d="M38 74 L28 114 L44 104 L52 115 L55 78 Z" fill="#1e3a8a"/>
    <path d="M72 74 L82 114 L66 104 L58 115 L55 78 Z" fill="#1d4ed8"/>
    <circle cx="55" cy="48" r="36" fill="#d97706" stroke="#92400e" stroke-width="2" stroke-dasharray="5 3"/>
    <circle cx="55" cy="48" r="30" fill="#fbbf24" stroke="#b45309" stroke-width="2"/>
    <circle cx="55" cy="48" r="23" fill="#fef3c7" stroke="#d97706" stroke-width="1.5"/>
    <polygon points="55,31 60,42 72,43 63,51 66,63 55,56 44,63 47,51 38,43 50,42" fill="#b45309"/>
  </svg>
`;

function buildSingleCertificateHtml(recipientName, roomText, awardTitle, questionText, score, cfg, signer, signerTitle, schoolName, todayStr) {
  const logoHtml = cfg.logoDataUrl
    ? `<img src="${escapeHtml(cfg.logoDataUrl)}" alt="โลโก้โรงเรียน" style="height:${cfg.logoSize || 76}px; max-width:220px; object-fit:contain; margin:0 auto;" />`
    : CERT_DEFAULT_CREST_SVG;

  const schoolHtml = schoolName
    ? `<div class="cert-school-name">${escapeHtml(schoolName)}</div>`
    : '';

  const roomHtml = roomText
    ? `<div class="cert-student-sub">${escapeHtml(roomText)}</div>`
    : '';

  const sigHtml = cfg.sigDataUrl
    ? `<img src="${escapeHtml(cfg.sigDataUrl)}" alt="ลายเซ็นผู้ลงนาม" style="height:${cfg.sigSize || 60}px; max-width:240px; object-fit:contain; margin:0 auto -8px auto; position:relative; z-index:2;" />`
    : `<div style="height:24px;"></div>`;

  const signerTitleHtml = signerTitle
    ? `<div class="cert-signer-title">${escapeHtml(signerTitle)}</div>`
    : '';

  return `
    <div class="cert-sheet">
      <div class="cert-frame-outer">
        <div class="cert-frame-mid">
          <div class="cert-frame-inner">
            <div class="cert-watermark">${CERT_WATERMARK_SVG}</div>
            <div class="cert-corner-svg cert-corner-tl">${CERT_CORNER_ORNAMENT_SVG}</div>
            <div class="cert-corner-svg cert-corner-tr">${CERT_CORNER_ORNAMENT_SVG}</div>
            <div class="cert-corner-svg cert-corner-bl">${CERT_CORNER_ORNAMENT_SVG}</div>
            <div class="cert-corner-svg cert-corner-br">${CERT_CORNER_ORNAMENT_SVG}</div>

            <div class="cert-header-block">
              ${logoHtml}
              ${schoolHtml}
              <div class="cert-main-heading">เกียรติบัตร</div>
              <div class="cert-kicker-wrap">
                <span class="cert-kicker-line"></span>
                <span class="cert-kicker">ขอมอบเกียรติบัตรฉบับนี้เพื่อแสดงว่า</span>
                <span class="cert-kicker-line"></span>
              </div>
            </div>

            <div class="cert-body-block">
              <div class="cert-student-name">${escapeHtml(recipientName)}</div>
              ${CERT_NAME_DIVIDER_SVG}
              ${roomHtml}
              <div style="font-size:13.5px; color:#334155;">ได้รับคัดเลือกจากการประเมินเพื่อนร่วมชั้นเรียน ในหัวข้อ</div>
              <div class="cert-award-pill"><span>✦</span><span>${escapeHtml(awardTitle)}</span><span>✦</span></div>
              <div class="cert-meta-line">จากรายการ "${escapeHtml(questionText)}" • ให้ไว้ ณ วันที่ ${escapeHtml(todayStr)}</div>
            </div>

            <div class="cert-footer-row">
              <div class="cert-seal-wrap">${CERT_GOLD_SEAL_SVG}</div>
              <div class="cert-footer-block">
                ${sigHtml}
                <div class="cert-sig-line"></div>
                <div class="cert-signer-name">(${escapeHtml(signer)})</div>
                ${signerTitleHtml}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderCertModalSheets(items, modalTitle) {
  const cfg = getCertBuilderConfig();
  const signer = (document.getElementById('certSignerInput')?.value || cfg.signerName || 'ครูประจำชั้น').trim();
  const signerTitle = (document.getElementById('certSignerTitleInput')?.value || cfg.signerTitle || '').trim();
  const schoolName = (document.getElementById('certSchoolNameInput')?.value || cfg.schoolName || '').trim();
  const todayStr = new Date().toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' });

  const sType = getActiveSessionType();
  const sheets = [];
  items.forEach(item => {
    if (!item || !item.winnerObjs || item.winnerObjs.length === 0) return;
    if (sType === 'who_is_it' && (!item.score || item.score <= 0)) return;
    item.winnerObjs.forEach(w => {
      const info = getCertificateRecipientDisplay(w);
      const badgeLabel = sType === 'quiz'
        ? `${item.badgeTitle} (${item.question})`
        : sType === 'satisfaction'
          ? `${item.badgeTitle} — ${item.question}`
          : item.badgeTitle;
      const scoreDisplay = sType === 'quiz'
        ? `${item.question}`
        : sType === 'satisfaction'
          ? 'ผู้ประเมิน / ผู้ร่วมกิจกรรม'
          : item.score;
      sheets.push(
        buildSingleCertificateHtml(
          info.fullName,
          info.roomText,
          badgeLabel,
          item.question,
          scoreDisplay,
          cfg,
          signer,
          signerTitle,
          schoolName,
          todayStr
        )
      );
    });
  });

  if (sheets.length === 0) {
    showToast(sType === 'quiz' ? 'ยังไม่มีข้อมูลผู้ทำแบบทดสอบสำหรับออกใบประกาศ' : sType === 'satisfaction' ? 'ยังไม่มีรายชื่อผู้รับเกียรติบัตร' : 'ยังไม่มีผู้ได้รับคะแนนโหวตสำหรับออกเกียรติบัตร', true);
    return;
  }

  currentCertSheetsHtml = sheets.join('');
  document.getElementById('certModalTitle').textContent = `${modalTitle} • ทั้งหมด ${sheets.length} แผ่น`;
  document.getElementById('certModalSubtitle').textContent = `แยก 1 แผ่นต่อ 1 คนอัตโนมัติ (แสดงคำนำหน้า-ชื่อ-นามสกุล • ขนาด A4 แนวนอน)`;
  document.getElementById('certPrintArea').innerHTML = currentCertSheetsHtml;
  document.getElementById('certModal').classList.remove('hidden');
}

function openCertModal(qIdx) {
  const item = dashboardCache?.topByQuestion?.[qIdx];
  if (!item || item.winnerObjs.length === 0) return;
  renderCertModalSheets([item], `🏆 เกียรติบัตร: ${item.badgeTitle}`);
}

function openAllCertsModal() {
  const sType = getActiveSessionType();
  if (sType === 'satisfaction') {
    return openCustomSatisfactionCert();
  }
  if (sType === 'quiz') {
    const respondents = dashboardCache?.responses || [];
    if (!respondents.length) return showToast('ยังไม่มีผู้ส่งคำตอบแบบทดสอบในรอบนี้', true);
    const maxTotal = (dashboardCache?.activeQuestions || []).reduce((s, q) => s + (Number(q.points) || 1), 0);
    const items = respondents.map(r => {
      let sc = 0;
      (dashboardCache?.activeQuestions || []).forEach((qObj, qIdx) => {
        const ans = Array.isArray(r.answers) ? String(r.answers[qIdx] || '').trim() : '';
        const corr = String(qObj.correct_answer || '').trim();
        if (corr && ans === corr) sc += (Number(qObj.points) || 1);
      });
      return {
        badgeTitle: 'ผู้ผ่านการทำแบบทดสอบ',
        question: `${r.classroom ? r.classroom + ' • ' : ''}คะแนน ${sc}/${maxTotal}`,
        winnerObjs: [{ nickname: formatFullName(r), student: r }],
        score: sc
      };
    });
    return renderCertModalSheets(items, '🏅 ใบประกาศผลสอบทั้งหมด');
  }

  const items = (dashboardCache?.topByQuestion || []).filter(it => it.score > 0 && it.winnerObjs.length > 0);
  if (!items.length) return showToast('ยังไม่มีคะแนนโหวตสำหรับออกเกียรติบัตร', true);
  renderCertModalSheets(items, '🏆 เกียรติบัตรทุกด้าน');
}

function printCurrentCertificates() {
  if (!currentCertSheetsHtml) return;
  const printRoot = document.getElementById('topLevelCertPrintRoot');
  if (!printRoot) return window.print();

  printRoot.innerHTML = currentCertSheetsHtml;

  let pageStyle = document.getElementById('certLandscapePageStyle');
  if (!pageStyle) {
    pageStyle = document.createElement('style');
    pageStyle.id = 'certLandscapePageStyle';
    document.head.appendChild(pageStyle);
  }
  pageStyle.textContent = '@page { size: A4 landscape; margin: 0; }';

  const prevCertDocTitle = document.title;
  const certSType = getActiveSessionType();
  const certPrefix = certSType === 'quiz'
    ? 'ใบประกาศผลสอบ'
    : certSType === 'satisfaction'
      ? 'เกียรติบัตรผู้ประเมิน'
      : 'เกียรติบัตรดีเด่น';
  const certSessTitle = (dashboardCache?.settings?.title || '').trim();
  document.title = certSessTitle ? `${certPrefix} - ${certSessTitle}` : certPrefix;

  document.body.classList.add('printing-certs');
  const cleanup = () => {
    document.body.classList.remove('printing-certs');
    if (pageStyle) pageStyle.textContent = '';
    document.title = prevCertDocTitle;
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  setTimeout(() => window.print(), 80);
}

function closeCertModal() {
  document.getElementById('certModal').classList.add('hidden');
}

// ================= จัดการนักเรียน (CRUD) =================
function renderFilteredResponses() {
  if (!dashboardCache) return;
  const kw = (document.getElementById('respSearchInput')?.value || '').trim().toLowerCase();
  const rawList = kw
    ? dashboardCache.responses.filter(r =>
        `${r.classroom || ''} ${r.no || ''} ${r.prefix || ''} ${r.full_name || ''} ${r.nickname || ''}`.toLowerCase().includes(kw)
      )
    : dashboardCache.responses;

  const list = [...rawList].sort((a, b) => {
    const rA = a.classroom || 'ทั่วไป';
    const rB = b.classroom || 'ทั่วไป';
    if (rA !== rB) return compareClassrooms(rA, rB);
    return (parseInt(a.no) || 9999) - (parseInt(b.no) || 9999);
  });

  document.getElementById('respTotalCount').textContent = list.length;

  const validIds = new Set((dashboardCache.responses || []).map(r => Number(r.id)));
  selectedResponseIds.forEach(id => { if (!validIds.has(id)) selectedResponseIds.delete(id); });

  let lastRoom = null;
  const rowsHtml = [];
  list.forEach(r => {
    const rId = Number(r.id);
    const isChecked = selectedResponseIds.has(rId);
    const room = r.classroom || 'ทั่วไป';
    if (room !== lastRoom) {
      lastRoom = room;
      const badgeCls = getRoomBadgeColor(room);
      rowsHtml.push(`
        <tr class="bg-slate-100/95 dark:bg-slate-800/95 border-y-2 border-indigo-200 dark:border-indigo-900">
          <td colspan="7" class="px-3 py-1.5">
            <span class="inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-0.5 rounded-full border ${badgeCls}">
              🏫 ชั้น/ทับ: ${escapeHtml(room)}
            </span>
          </td>
        </tr>
      `);
    }
    const dt = r.created_at ? new Date(r.created_at).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }) : '-';
    rowsHtml.push(`
      <tr class="${isChecked ? 'bg-indigo-50/60 dark:bg-indigo-950/30' : ''}">
        <td class="px-3 py-2 text-center">
          <input type="checkbox" class="resp-row-check w-4 h-4 rounded accent-indigo-600 cursor-pointer" value="${rId}" ${isChecked ? 'checked' : ''} onchange="toggleSelectResponse(${rId}, this.checked)" />
        </td>
        <td class="px-3 py-2 text-slate-500">${dt}</td>
        <td class="px-3 py-2"><span class="text-[11px] font-semibold px-2 py-0.5 rounded-full border ${getRoomBadgeColor(room)}">${escapeHtml(room)}</span></td>
        <td class="px-3 py-2">${r.no || '-'}</td>
        <td class="px-3 py-2 font-medium">${formatFullName(r)}</td>
        <td class="px-3 py-2 text-indigo-600 dark:text-indigo-400 font-medium">${r.nickname || '-'}</td>
        <td class="px-3 py-2 text-right">
          <button onclick="openIndividualPdfModal(${rId})" class="text-indigo-600 dark:text-indigo-400 hover:underline text-xs mr-2.5 font-medium">📄 ใบตอบ PDF</button>
          <button onclick="deleteSingleResponse(${rId})" class="text-rose-600 hover:underline text-xs">ลบ</button>
        </td>
      </tr>
    `);
  });

  document.getElementById('responsesTableBody').innerHTML = rowsHtml.join('');
  updateSelectedResponsesUI();
}

function renderFilteredStudents() {
  if (!dashboardCache) return;
  const kw = (document.getElementById('studentSearchInput')?.value || '').trim().toLowerCase();
  const list = kw
    ? dashboardCache.students.filter(s =>
        `${s.classroom || ''} ${s.no || ''} ${s.student_code || ''} ${s.prefix || ''} ${s.full_name || ''} ${s.nickname || ''}`.toLowerCase().includes(kw)
      )
    : dashboardCache.students;
  renderStudentsManageTable(list);
}

function copyPendingForLine() {
  if (!dashboardCache || !dashboardCache.notSubmitted || dashboardCache.notSubmitted.length === 0) return;

  const grouped = {};
  dashboardCache.notSubmitted.forEach(s => {
    const r = (s.classroom || 'ทั่วไป').trim();
    if (!grouped[r]) grouped[r] = [];
    grouped[r].push(s);
  });

  const roomKeys = Object.keys(grouped);
  const baseLink = getSurveyFrontUrl('ALL');

  const sections = roomKeys.map(room => {
    const list = grouped[room];
    const memberLines = list.map((s, idx) => {
      const noPart = s.no ? `เลขที่ ${s.no} ` : '';
      const nickPart = s.nickname ? ` (${s.nickname})` : '';
      return `   ${idx + 1}. ${noPart}${formatFullName(s)}${nickPart}`;
    });
    const roomLink = getSurveyFrontUrl(room);
    return [
      `🏫 ชั้น/ทับ: ${room} (เหลือ ${list.length} คน)`,
      ...memberLines,
      `🔗 ลิงก์ห้องนี้: ${roomLink}`
    ].join('\n');
  });

  const headerLine = roomKeys.length > 1
    ? `📢 แจ้งเตือนทำแบบสอบถาม "ใครเอ่ย" (แยกตามชั้น/ทับ • รวม ${dashboardCache.notSubmitted.length} คน)`
    : `📢 แจ้งเตือนทำแบบสอบถาม "ใครเอ่ย" (ชั้น/ทับ ${roomKeys[0]} • เหลือ ${dashboardCache.notSubmitted.length} คน)`;

  const msg = [
    headerLine,
    '────────────────────',
    sections.join('\n\n────────────────────\n\n'),
    roomKeys.length > 1 ? `\n🌐 ลิงก์รวมทุกห้อง: ${baseLink}` : ''
  ].filter(Boolean).join('\n');

  navigator.clipboard.writeText(msg).then(() => {
    showToast('คัดลอกข้อความทวงงานแบบแยกชั้นสำหรับส่ง LINE เรียบร้อยแล้ว!');
  });
}

let currentDisplayedStudents = [];
let selectedStudentIds = new Set();

function getRoomBadgeColor(roomName) {
  const palette = [
    'bg-indigo-100 text-indigo-800 border-indigo-200 dark:bg-indigo-950 dark:text-indigo-300 dark:border-indigo-800',
    'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-800',
    'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-800',
    'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950 dark:text-rose-300 dark:border-rose-800',
    'bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-950 dark:text-sky-300 dark:border-sky-800',
    'bg-purple-100 text-purple-800 border-purple-200 dark:bg-purple-950 dark:text-purple-300 dark:border-purple-800'
  ];
  let hash = 0;
  const str = String(roomName || '');
  for (let i = 0; i < str.length; i++) hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  return palette[hash % palette.length];
}

function selectRoomFromPill(room) {
  const roomFilterEl = document.getElementById('adminClassroomFilter');
  if (roomFilterEl) {
    roomFilterEl.value = room;
    selectedStudentIds.clear();
    loadDashboard();
  }
}

function renderRoomPills() {
  if (!dashboardCache) return;
  const allSt = dashboardCache.allStudents || [];
  const allResp = dashboardCache.allResponses || [];
  const selectedRoom = dashboardCache.selectedRoom || 'ALL';
  const rooms = Array.from(new Set(allSt.map(s => s.classroom || 'ทั่วไป'))).sort(compareClassrooms);

  const stWrap = document.getElementById('studentRoomPillsWrap');
  if (stWrap) {
    if (rooms.length <= 1) {
      stWrap.innerHTML = '';
    } else {
      const allActive = selectedRoom === 'ALL';
      let html = `<button type="button" onclick="selectRoomFromPill('ALL')" class="text-xs px-3 py-1 rounded-full border font-medium transition ${allActive ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-indigo-50'}">ทั้งหมด (${allSt.length})</button>`;
      rooms.forEach(r => {
        const cnt = allSt.filter(s => (s.classroom || 'ทั่วไป') === r).length;
        const active = selectedRoom === r;
        html += `<button type="button" onclick="selectRoomFromPill('${escapeJs(r)}')" class="text-xs px-3 py-1 rounded-full border font-medium transition ${active ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-indigo-50'}">🏫 ${escapeHtml(r)} (${cnt})</button>`;
      });
      stWrap.innerHTML = html;
    }
  }

  const respWrap = document.getElementById('respRoomPillsWrap');
  if (respWrap) {
    if (rooms.length <= 1) {
      respWrap.innerHTML = '';
    } else {
      const allActive = selectedRoom === 'ALL';
      let html = `<button type="button" onclick="selectRoomFromPill('ALL')" class="text-xs px-3 py-1 rounded-full border font-medium transition ${allActive ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-indigo-50'}">ทั้งหมด (${allResp.length})</button>`;
      rooms.forEach(r => {
        const cnt = allResp.filter(x => (x.classroom || 'ทั่วไป') === r).length;
        const active = selectedRoom === r;
        html += `<button type="button" onclick="selectRoomFromPill('${escapeJs(r)}')" class="text-xs px-3 py-1 rounded-full border font-medium transition ${active ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-indigo-50'}">🏫 ${escapeHtml(r)} (${cnt})</button>`;
      });
      respWrap.innerHTML = html;
    }
  }
}

function updateSelectionUI() {
  const displayedIds = new Set(currentDisplayedStudents.map(s => s.id));
  // กรองเอาเฉพาะ ID ที่ยังอยู่ในตารางปัจจุบัน
  selectedStudentIds.forEach(id => {
    if (!displayedIds.has(id)) selectedStudentIds.delete(id);
  });

  const count = selectedStudentIds.size;
  const countEl = document.getElementById('selectedStudentsCount');
  if (countEl) countEl.textContent = count;

  const clearBtn = document.getElementById('clearSelectionBtn');
  if (clearBtn) clearBtn.classList.toggle('hidden', count === 0);

  const selectAllChk = document.getElementById('selectAllStudentsChk');
  if (selectAllChk) {
    selectAllChk.checked = currentDisplayedStudents.length > 0 && count === currentDisplayedStudents.length;
    selectAllChk.indeterminate = count > 0 && count < currentDisplayedStudents.length;
  }

  // ซิงก์สถานะ checkbox หัวข้อแต่ละห้อง
  document.querySelectorAll('.room-select-chk').forEach(chk => {
    const room = chk.getAttribute('data-room');
    const roomStudents = currentDisplayedStudents.filter(s => (s.classroom || 'ทั่วไป') === room);
    const checkedCount = roomStudents.filter(s => selectedStudentIds.has(s.id)).length;
    chk.checked = roomStudents.length > 0 && checkedCount === roomStudents.length;
    chk.indeterminate = checkedCount > 0 && checkedCount < roomStudents.length;
  });
}

function toggleStudentSelection(id, isChecked) {
  if (isChecked) selectedStudentIds.add(id);
  else selectedStudentIds.delete(id);
  const row = document.getElementById(`stRow_${id}`);
  if (row) row.classList.toggle('bg-indigo-50/70', isChecked);
  updateSelectionUI();
}

function toggleSelectAllStudents(isChecked) {
  if (isChecked) {
    currentDisplayedStudents.forEach(s => selectedStudentIds.add(s.id));
  } else {
    selectedStudentIds.clear();
  }
  document.querySelectorAll('.student-row-chk').forEach(chk => {
    chk.checked = isChecked;
    const row = chk.closest('tr');
    if (row) row.classList.toggle('bg-indigo-50/70', isChecked);
  });
  updateSelectionUI();
}

function toggleSelectRoomStudents(room, isChecked) {
  const roomStudents = currentDisplayedStudents.filter(s => (s.classroom || 'ทั่วไป') === room);
  roomStudents.forEach(s => {
    if (isChecked) selectedStudentIds.add(s.id);
    else selectedStudentIds.delete(s.id);
    const chk = document.querySelector(`.student-row-chk[value="${s.id}"]`);
    if (chk) {
      chk.checked = isChecked;
      const row = chk.closest('tr');
      if (row) row.classList.toggle('bg-indigo-50/70', isChecked);
    }
  });
  updateSelectionUI();
}

function clearStudentSelection() {
  toggleSelectAllStudents(false);
}

function renderStudentsManageTable(students) {
  const sorted = [...(students || [])].sort((a, b) => {
    const rA = a.classroom || 'ทั่วไป';
    const rB = b.classroom || 'ทั่วไป';
    if (rA !== rB) return compareClassrooms(rA, rB);
    return (parseInt(a.no) || 9999) - (parseInt(b.no) || 9999);
  });
  currentDisplayedStudents = sorted;
  document.getElementById('studentTotalCount').textContent = sorted.length;

  const roomCounts = {};
  sorted.forEach(s => {
    const r = s.classroom || 'ทั่วไป';
    roomCounts[r] = (roomCounts[r] || 0) + 1;
  });

  const pagedList = typeof paginateArrayAndRenderBar === 'function'
    ? paginateArrayAndRenderBar(sorted, 'students', 'studentsPaginationBar', () => renderFilteredStudents())
    : sorted;
  let lastRoom = null;
  const rowsHtml = [];

  pagedList.forEach(s => {
    const room = s.classroom || 'ทั่วไป';
    if (room !== lastRoom) {
      lastRoom = room;
      const badgeCls = getRoomBadgeColor(room);
      rowsHtml.push(`
        <tr class="bg-slate-100/95 dark:bg-slate-800/95 border-y-2 border-indigo-200 dark:border-indigo-900">
          <td class="px-2.5 py-2 text-center">
            <input type="checkbox" class="room-select-chk w-4 h-4 accent-indigo-600 cursor-pointer" data-room="${escapeHtml(room)}"
              onchange="toggleSelectRoomStudents('${escapeJs(room)}', this.checked)" title="เลือกนักเรียนทั้งหมดในชั้น ${escapeHtml(room)}" />
          </td>
          <td colspan="9" class="px-3 py-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <span class="inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-0.5 rounded-full border ${badgeCls}">
                  🏫 ชั้น/ทับ: ${escapeHtml(room)}
                </span>
                <span class="text-[11px] font-medium text-slate-500 dark:text-slate-400">จำนวน ${roomCounts[room]} คน</span>
              </div>
              <div class="flex flex-wrap items-center gap-1.5">
                <button type="button" onclick="autoRunStudentNumbers('${escapeJs(room)}', false)" class="text-[11px] bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1 rounded-md font-medium transition" title="รันเลขที่ 1, 2, 3... เฉพาะชั้นนี้">
                  🔢 รันเลขห้องนี้
                </button>
                <button type="button" onclick="autoRunStudentNumbers('${escapeJs(room)}', true)" class="text-[11px] bg-teal-600 hover:bg-teal-700 text-white px-2.5 py-1 rounded-md font-medium transition" title="เรียงตามชื่อ ก-ฮ แล้วรันเลข 1, 2, 3... เฉพาะชั้นนี้">
                  🔤 เรียง ก-ฮ + รันเลข
                </button>
                <button type="button" onclick="renameSingleRoom('${escapeJs(room)}')" class="text-[11px] bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 hover:bg-slate-50 px-2.5 py-1 rounded-md font-medium transition">
                  ✏️ เปลี่ยนชื่อห้องนี้
                </button>
              </div>
            </div>
          </td>
        </tr>
      `);
    }

    const isChecked = selectedStudentIds.has(s.id);
    rowsHtml.push(`
      <tr id="stRow_${s.id}" class="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 ${isChecked ? 'bg-indigo-50/70 dark:bg-indigo-950/30' : ''}">
        <td class="px-2.5 py-2 text-center">
          <input type="checkbox" class="student-row-chk w-4 h-4 accent-indigo-600 cursor-pointer" value="${s.id}" ${isChecked ? 'checked' : ''}
            onchange="toggleStudentSelection(${s.id}, this.checked)" />
        </td>
        <td class="px-2.5 py-2">
          <div class="flex items-center justify-center gap-1">
            <button type="button" onclick="${s.avatar_url ? `openAvatarPreviewModal('${escapeJs(s.avatar_url)}', '${escapeJs(formatFullName(s))}', ${s.id}, 'student')` : `triggerAdminStudentAvatarUpload(${s.id})`}" title="${s.avatar_url ? 'คลิกเพื่อดูรูปขนาดใหญ่ / เปลี่ยนรูป' : 'คลิกเพื่ออัปโหลดรูปโปรไฟล์'}"
              class="relative w-9 h-9 rounded-full border border-slate-300 dark:border-slate-600 bg-slate-100 dark:bg-slate-800 overflow-hidden flex items-center justify-center hover:ring-2 hover:ring-indigo-500 transition shrink-0 cursor-pointer">
              ${s.avatar_url
                ? `<img src="${escapeHtml(s.avatar_url)}" alt="${escapeHtml(s.full_name || '')}" class="w-full h-full object-cover" />`
                : `<span class="text-xs font-bold text-slate-500 dark:text-slate-400">${escapeHtml((s.nickname || s.full_name || '?').trim().charAt(0))}</span>`}
            </button>
            ${s.avatar_url
              ? `<button type="button" onclick="removeAdminStudentAvatar(${s.id})" title="ลบรูปโปรไฟล์" class="text-[11px] text-rose-500 hover:text-rose-700 px-0.5 leading-none">&times;</button>`
              : ''}
          </div>
        </td>
        <td class="px-1.5 py-2">
          <input type="text" value="${escapeHtml(s.classroom || '')}" onchange="updateStudentField(${s.id}, 'classroom', this.value)"
            placeholder="ชั้น/ทับ" class="w-16 rounded border border-slate-300 dark:border-slate-600 px-1.5 py-1 text-xs bg-white dark:bg-slate-800" />
        </td>
        <td class="px-1.5 py-2 text-center">
          <input type="text" value="${escapeHtml(s.no || '')}" onchange="updateStudentField(${s.id}, 'no', this.value)"
            placeholder="เลขที่" class="w-11 text-center rounded border border-slate-300 dark:border-slate-600 px-1 py-1 text-xs bg-white dark:bg-slate-800" />
        </td>
        <td class="px-1.5 py-2">
          <input type="text" value="${escapeHtml(s.student_code || '')}" onchange="updateStudentField(${s.id}, 'student_code', this.value)"
            placeholder="รหัสนักเรียน" class="w-20 font-mono rounded border border-slate-300 dark:border-slate-600 px-1.5 py-1 text-xs bg-white dark:bg-slate-800" />
        </td>
        <td class="px-1.5 py-2">
          <input type="text" value="${escapeHtml(s.prefix || '')}" onchange="updateStudentField(${s.id}, 'prefix', this.value)"
            placeholder="คำนำหน้า" class="w-14 rounded border border-slate-300 dark:border-slate-600 px-1.5 py-1 text-xs bg-white dark:bg-slate-800" />
        </td>
        <td class="px-1.5 py-2">
          <input type="text" value="${escapeHtml(s.full_name || '')}" onchange="updateStudentField(${s.id}, 'full_name', this.value)"
            placeholder="ชื่อ-นามสกุล" class="w-36 rounded border border-slate-300 dark:border-slate-600 px-1.5 py-1 text-xs font-medium bg-white dark:bg-slate-800" />
        </td>
        <td class="px-3 py-2">
          <input type="text" value="${escapeHtml(s.nickname || '')}" onchange="updateStudentField(${s.id}, 'nickname', this.value)"
            class="w-24 rounded border border-slate-300 dark:border-slate-600 px-2 py-1 text-xs bg-white dark:bg-slate-800" />
        </td>
        <td class="px-3 py-2">
          <input type="text" value="${escapeHtml(s.pin || '')}" onchange="updateStudentField(${s.id}, 'pin', this.value)"
            class="w-20 rounded border border-slate-300 dark:border-slate-600 px-2 py-1 text-xs font-mono bg-white dark:bg-slate-800" />
        </td>
        <td class="px-3 py-2 text-right">
          <button onclick="deleteStudent(${s.id})" class="text-rose-600 hover:underline text-xs">ลบ</button>
        </td>
      </tr>
    `);
  });

  document.getElementById('studentsManageBody').innerHTML = rowsHtml.join('');
  updateSelectionUI();
}

async function bulkUpdateClassroom() {
  const newRoom = (document.getElementById('bulkClassroomInput')?.value || '').trim();
  const ids = Array.from(selectedStudentIds);
  if (ids.length === 0) return showToast('กรุณาติ๊กเลือกนักเรียนในตารางที่ต้องการย้ายชั้น/ทับก่อน', true);
  if (!newRoom) return showToast('กรุณากรอกชื่อชั้น/ทับที่ต้องการเปลี่ยนก่อน', true);

  if (!confirm(`ยืนยันเปลี่ยน "ชั้น/ทับ" ของนักเรียนที่เลือกไว้ ${ids.length} คน เป็น "${newRoom}" ใช่หรือไม่?`)) return;

  const btn = document.getElementById('bulkClassroomBtn');
  btn.disabled = true;
  btn.textContent = 'กำลังย้าย...';

  try {
    const { error } = await db.from('students').update({ classroom: newRoom }).in('id', ids);
    if (error) throw error;

    document.getElementById('bulkClassroomInput').value = '';
    selectedStudentIds.clear();
    showToast(`เปลี่ยนชั้น/ทับเป็น "${newRoom}" เรียบร้อยแล้ว (${ids.length} คน)`);
    await loadDashboard();
  } catch (err) {
    showToast('เปลี่ยนไม่สำเร็จ: ' + err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = '🏫 ย้ายคนที่เลือก';
  }
}

async function renameSingleRoom(oldRoom) {
  const newRoom = prompt(`เปลี่ยนชื่อชั้น/ทับ "${oldRoom}" เป็น:`, oldRoom);
  if (newRoom === null) return;
  const cleanNew = newRoom.trim();
  if (!cleanNew || cleanNew === oldRoom) return;

  const roomStudents = (dashboardCache?.allStudents || []).filter(s => (s.classroom || 'ทั่วไป') === oldRoom);
  if (!roomStudents.length) return;

  try {
    const ids = roomStudents.map(s => s.id);
    const { error } = await db.from('students').update({ classroom: cleanNew }).in('id', ids);
    if (error) throw error;

    const roomFilterEl = document.getElementById('adminClassroomFilter');
    if (roomFilterEl && roomFilterEl.value === oldRoom) {
      const opt = document.createElement('option');
      opt.value = cleanNew;
      opt.textContent = cleanNew;
      roomFilterEl.appendChild(opt);
      roomFilterEl.value = cleanNew;
    }
    showToast(`เปลี่ยนชื่อห้อง "${oldRoom}" เป็น "${cleanNew}" แล้ว (${ids.length} คน)`);
    await loadDashboard();
  } catch (err) {
    showToast('เปลี่ยนชื่อห้องไม่สำเร็จ: ' + err.message, true);
  }
}

async function bulkRegeneratePins() {
  const ids = Array.from(selectedStudentIds);
  if (ids.length === 0) return showToast('กรุณาติ๊กเลือกนักเรียนที่ต้องการสุ่ม PIN ใหม่ก่อน', true);
  if (!confirm(`ยืนยันสุ่มรหัส PIN 4 หลักใหม่ให้นักเรียนที่เลือก ${ids.length} คน ใช่หรือไม่?`)) return;

  const btn = document.getElementById('bulkPinBtn');
  btn.disabled = true;
  btn.textContent = 'กำลังสุ่ม...';

  try {
    const batchSize = 20;
    for (let i = 0; i < ids.length; i += batchSize) {
      const chunk = ids.slice(i, i + batchSize);
      const results = await Promise.all(
        chunk.map(id => {
          const newPin = String(Math.floor(100000 + Math.random() * 900000));
          return db.from('students').update({ pin: newPin }).eq('id', id);
        })
      );
      const failed = results.find(r => r.error);
      if (failed) throw failed.error;
    }
    selectedStudentIds.clear();
    showToast(`สุ่มรหัส PIN ใหม่ให้ ${ids.length} คนเรียบร้อยแล้ว`);
    await loadDashboard();
  } catch (err) {
    showToast('สุ่ม PIN ไม่สำเร็จ: ' + err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = '🔑 สุ่ม PIN ใหม่ที่เลือก';
  }
}

async function bulkDeleteStudents() {
  const ids = Array.from(selectedStudentIds);
  if (ids.length === 0) return showToast('กรุณาติ๊กเลือกนักเรียนที่ต้องการลบก่อน', true);
  if (!confirm(`ยืนยันลบรายชื่อนักเรียนที่เลือกทั้งหมด ${ids.length} คน? (ไม่สามารถกู้คืนได้)`)) return;

  const btn = document.getElementById('bulkDeleteBtn');
  btn.disabled = true;
  btn.textContent = 'กำลังลบ...';

  try {
    const { error } = await db.from('students').delete().in('id', ids);
    if (error) throw error;
    selectedStudentIds.clear();
    showToast(`ลบรายชื่อนักเรียน ${ids.length} คนเรียบร้อยแล้ว`);
    await loadDashboard();
  } catch (err) {
    showToast('ลบไม่สำเร็จ: ' + err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = '🗑️ ลบคนที่เลือก';
  }
}

// รันเลขที่ 1, 2, 3... แยกตามชั้น/ทับ (ไม่นับรวมข้ามห้อง)
async function autoRunStudentNumbers(targetRoom = null, sortThai = false) {
  const targetList = targetRoom
    ? currentDisplayedStudents.filter(s => (s.classroom || 'ทั่วไป') === targetRoom)
    : currentDisplayedStudents;

  if (!targetList.length) return showToast('ไม่มีรายชื่อนักเรียนสำหรับรันเลขที่', true);

  // จัดกลุ่มแยกตามชั้น/ทับ เพื่อให้ทุกห้องเริ่มนับ 1 ใหม่เสมอ
  const grouped = {};
  targetList.forEach(s => {
    const r = s.classroom || 'ทั่วไป';
    if (!grouped[r]) grouped[r] = [];
    grouped[r].push(s);
  });

  const roomNames = Object.keys(grouped);
  const confirmMsg = targetRoom
    ? `ยืนยัน${sortThai ? 'เรียงชื่อ ก-ฮ และ' : ''}รันเลขที่ 1 ถึง ${targetList.length} เฉพาะชั้น "${targetRoom}" ใช่หรือไม่?`
    : `ยืนยันรันเลขที่เริ่มจาก 1 ใหม่ แยกทีละชั้น/ทับ (${roomNames.length} ห้อง รวม ${targetList.length} คน) ใช่หรือไม่?`;

  if (!confirm(confirmMsg)) return;

  const btn = document.getElementById('autoRunNoBtn');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'กำลังรันเลขที่...';
  }

  try {
    const updates = [];
    roomNames.forEach(r => {
      const list = [...grouped[r]];
      if (sortThai) {
        list.sort((a, b) => String(a.full_name || '').localeCompare(String(b.full_name || ''), 'th'));
      }
      list.forEach((st, idx) => {
        updates.push({ id: st.id, no: String(idx + 1) });
      });
    });

    const batchSize = 20;
    for (let i = 0; i < updates.length; i += batchSize) {
      const chunk = updates.slice(i, i + batchSize);
      const results = await Promise.all(
        chunk.map(u => db.from('students').update({ no: u.no }).eq('id', u.id))
      );
      const failed = results.find(r => r.error);
      if (failed) throw failed.error;
    }

    showToast(targetRoom
      ? `รันเลขที่ 1 - ${targetList.length} สำหรับชั้น "${targetRoom}" เรียบร้อยแล้ว`
      : `รันเลขที่แยกตามชั้น (${roomNames.length} ห้อง) เรียบร้อยแล้ว`);
    await loadDashboard();
  } catch (err) {
    showToast('รันเลขที่ไม่สำเร็จ: ' + err.message, true);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '🔢 รันเลขแยกตามชั้น (1, 2, 3...)';
    }
  }
}

// ================= พิมพ์บัตรรหัส PIN ตัดแจกนักเรียน =================
let showPinCardQr = true;

function getStudentQuickLoginUrl(student) {
  const baseUrl = getSurveyFrontUrl(student.classroom || 'ALL');
  const sep = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${sep}st=${encodeURIComponent(String(student.id))}`;
}

function togglePinCardsQr() {
  showPinCardQr = !showPinCardQr;
  openPinCardsModal();
}

function openPinCardsModal() {
  if (!dashboardCache || !dashboardCache.students || dashboardCache.students.length === 0) {
    return showToast('ยังไม่มีรายชื่อนักเรียนสำหรับพิมพ์บัตร PIN', true);
  }
  const sorted = [...dashboardCache.students].sort((a, b) => {
    const rA = a.classroom || 'ทั่วไป';
    const rB = b.classroom || 'ทั่วไป';
    if (rA !== rB) return compareClassrooms(rA, rB);
    return (parseInt(a.no) || 9999) - (parseInt(b.no) || 9999);
  });

  document.getElementById('pinPrintArea').innerHTML = sorted.map(s => {
    const quickUrl = getStudentQuickLoginUrl(s);
    const qrSrc = `https://api.qrserver.com/v1/create-qr-code/?size=140x140&margin=4&data=${encodeURIComponent(quickUrl)}`;
    const qrBlock = showPinCardQr ? `
      <div class="flex flex-col items-center justify-center py-1">
        <img src="${escapeHtml(qrSrc)}" alt="QR ${escapeHtml(formatFullName(s))}" class="w-24 h-24 rounded-lg border border-slate-200 bg-white p-0.5" loading="lazy" />
        <span class="text-[9px] text-slate-500 mt-0.5">สแกน QR เข้าชื่อตัวเองอัตโนมัติ</span>
      </div>
    ` : '';

    return `
      <div class="border-2 border-dashed border-slate-300 rounded-xl p-3 text-center space-y-1.5 bg-slate-50/50 break-inside-avoid">
        <div class="text-[10px] font-semibold text-indigo-600">แบบสอบถาม "ใครเอ่ย" • ${escapeHtml(s.classroom || 'ทั่วไป')}</div>
        <div class="text-xs font-bold text-slate-800">${s.no ? 'เลขที่ ' + escapeHtml(s.no) + ' ' : ''}${escapeHtml(formatFullName(s))}</div>
        ${qrBlock}
        <div class="pt-0.5">
          <span class="text-[10px] text-slate-500">รหัส PIN เข้าทำ:</span>
          <div class="text-lg font-mono font-bold tracking-widest text-indigo-700 bg-white border border-indigo-200 rounded-lg py-0.5 mt-0.5">${escapeHtml(s.pin || '-')}</div>
        </div>
      </div>
    `;
  }).join('');

  document.getElementById('pinCardsModal').classList.remove('hidden');
}

function closePinCardsModal() {
  document.getElementById('pinCardsModal').classList.add('hidden');
}

function printPinCards() {
  document.body.classList.add('printing-pins');
  window.print();
  setTimeout(() => document.body.classList.remove('printing-pins'), 500);
}

function formatAnswerPersonLabel(rawToken, nameMode) {
  const clean = String(rawToken || '').trim();
  if (!clean || clean === 'ไม่มีใครตรงกับข้อนี้') return clean;
  if (!dashboardCache || !Array.isArray(dashboardCache.allStudents)) return clean;

  const matched = dashboardCache.allStudents.find(s =>
    (s.nickname && s.nickname.trim() === clean) ||
    (s.full_name && s.full_name.trim() === clean) ||
    (formatFullName(s).trim() === clean)
  );
  if (!matched) return clean;

  const full = formatFullName(matched).trim();
  const nick = (matched.nickname || '').trim();

  if (nameMode === 'FULL_ONLY') return full || clean;
  if (nameMode === 'NICK_ONLY') return nick || full || clean;
  if (full && nick && full !== nick) return `${full} (${nick})`;
  return full || nick || clean;
}

function buildSingleSurveySheetHtml(respObj, qList, nameMode, surveyTitle) {
  const isBlank = !respObj;
  const studentFullName = isBlank ? '' : formatFullName(respObj);
  const studentClass = isBlank ? '' : (respObj.classroom || '');
  const studentNo = isBlank ? '' : (respObj.no || '');
  const subtitleText = String(dashboardCache?.settings?.site_subtitle || 'เลือกชื่อเพื่อนตามความรู้สึกจริง').trim();
  const totalQ = qList.length;

  const questionsHtml = qList.map((q, idx) => {
    let ansText = '';
    if (!isBlank && Array.isArray(respObj.answers)) {
      const rawAns = respObj.answers[idx];
      if (Array.isArray(rawAns)) {
        ansText = rawAns.map(tok => formatAnswerPersonLabel(tok, nameMode)).filter(Boolean).join(', ');
      } else if (typeof rawAns === 'string') {
        ansText = rawAns.trim();
      }
    }
    return `
      <div style="display:flex; align-items:flex-end; gap:6px; margin-bottom:9px; font-size:13.5px;">
        <span style="white-space:nowrap;">${idx + 1}. ${escapeHtml(String(q.title || '').replace(/^\d+\.\s*/, ''))}</span>
        <span class="a4-dotted-line" style="flex:1; font-weight:600; color:#0f172a;">${escapeHtml(ansText)}</span>
      </div>
    `;
  }).join('');

  return `
    <div class="a4-survey-sheet" style="display:flex; flex-direction:column; justify-content:space-between;">
      <div>
        <div style="text-align:center; padding-bottom:10px; margin-bottom:12px; border-bottom:1.5px solid #334155;">
          <div style="font-size:17px; font-weight:700; letter-spacing:0.2px;">${escapeHtml(surveyTitle || 'แบบสอบถามใครเอ่ย')}</div>
          ${subtitleText ? `<div style="font-size:12px; color:#475569; margin-top:2px;">${escapeHtml(subtitleText)}</div>` : ''}
        </div>

        <div style="font-size:13px; margin-bottom:14px; background:#f8fafc; border:1px solid #cbd5e1; border-radius:6px; padding:8px 12px;">
          <div style="text-indent:1.5em;">
            <b>คำชี้แจง</b> 1. ให้นักเรียนใส่ชื่อเพื่อน (กี่คนก็ได้) รวมทั้งตัวเอง ลงในข้อความต่าง ๆ ที่ตรงกับลักษณะของเพื่อนหรือลักษณะของนักเรียน
          </div>
          <div style="padding-left:3.6em; margin-top:3px;">
            2. คำตอบที่นักเรียนตอบมาทุกข้อ (รวม ${totalQ} ข้อ) จะได้รับการปกปิดไว้เป็นความลับและใช้เพื่อการส่งเสริมผู้เรียนเท่านั้น
          </div>
        </div>

        <div style="display:flex; align-items:flex-end; gap:8px; font-size:13.5px; margin-bottom:16px;">
          <span style="white-space:nowrap; font-weight:600;">ชื่อ-นามสกุล</span>
          <span class="a4-dotted-line" style="flex:1; font-weight:600; text-align:center;">${escapeHtml(studentFullName)}</span>
          <span style="white-space:nowrap; font-weight:600;">ชั้น</span>
          <span class="a4-dotted-line" style="width:82px; font-weight:600; text-align:center;">${escapeHtml(studentClass)}</span>
          <span style="white-space:nowrap; font-weight:600;">เลขที่</span>
          <span class="a4-dotted-line" style="width:52px; font-weight:600; text-align:center;">${escapeHtml(studentNo)}</span>
        </div>

        <div>
          ${questionsHtml}
        </div>
      </div>

      ${(() => {
        const sigState = typeof getIndSignatureState === 'function'
          ? getIndSignatureState()
          : { name: '', signatureData: '' };
        const hasName = Boolean(sigState.name && sigState.name.trim());
        const hasSig = Boolean(sigState.signatureData && sigState.signatureData.trim());
        const showSignerBlock = hasName || hasSig;

        const signerRightHtml = showSignerBlock ? `
          <div style="text-align:right; min-width:210px;">
            ${hasSig ? `<div style="display:flex; justify-content:flex-end; margin-bottom:2px;"><img src="${sigState.signatureData}" alt="ลายเซ็น" style="max-height:42px; max-width:160px; object-fit:contain;" /></div>` : ''}
            <div>ลงชื่อผู้ตรวจ/ครูประจำชั้น ${hasName ? `<span style="font-weight:600; color:#0f172a; border-bottom:1px dotted #64748b; padding:0 8px;">${escapeHtml(sigState.name.trim())}</span>` : '_______________________'}</div>
            <div style="margin-top:4px;">วันที่ ____ / ____________ / ________</div>
          </div>
        ` : '';

        return `
          <div style="margin-top:18px; padding-top:10px; border-top:1px dashed #94a3b8; display:flex; justify-content:${showSignerBlock ? 'space-between' : 'flex-start'}; align-items:flex-end; font-size:11.5px; color:#475569;">
            <div>
              <div>สถานะเอกสาร: ${isBlank ? 'แบบฟอร์มเปล่าสำหรับแจกนักเรียน' : 'บันทึกคำตอบจากระบบเรียบร้อยแล้ว'}</div>
              <div style="margin-top:2px;">จำนวนข้อประเมินทั้งหมด: ${totalQ} ข้อ</div>
            </div>
            ${signerRightHtml}
          </div>
        `;
      })()}
    </div>
  `;
}

function openIndividualPdfModal(preselectResponseId = null) {
  if (!dashboardCache) return showToast('กรุณารอโหลดข้อมูลสักครู่', true);
  const sel = document.getElementById('indSheetTargetSelect');
  if (!sel) return;

  const sortedResponses = [...dashboardCache.responses].sort((a, b) => {
    const rCmp = compareClassrooms(a.classroom || '', b.classroom || '');
    if (rCmp !== 0) return rCmp;
    return (parseInt(a.no, 10) || 9999) - (parseInt(b.no, 10) || 9999);
  });

  sel.innerHTML = `
    <option value="ALL_ROOM">ทุกคนที่ส่งแล้ว (${sortedResponses.length} คน - หน้าละ 1 คน)</option>
    <option value="BLANK">แบบฟอร์มเปล่า (สำหรับพิมพ์แจกเขียน)</option>
  `;

  sortedResponses.forEach(r => {
    const opt = document.createElement('option');
    opt.value = String(r.id);
    const roomTag = r.classroom ? `[${r.classroom}] ` : '';
    const noTag = r.no ? `เลขที่ ${r.no} ` : '';
    opt.textContent = `${roomTag}${noTag}${formatFullName(r)}${r.nickname ? ' (' + r.nickname + ')' : ''}`;
    if (preselectResponseId !== null && String(r.id) === String(preselectResponseId)) {
      opt.selected = true;
    }
    sel.appendChild(opt);
  });

  syncIndSignatureControlsUI();
  renderIndividualSheetsPreview();
  document.getElementById('individualPdfModal').classList.remove('hidden');
}

function closeIndividualPdfModal() {
  document.getElementById('individualPdfModal')?.classList.add('hidden');
}

function renderIndividualSheetsPreview() {
  if (!dashboardCache) return;
  const targetVal = document.getElementById('indSheetTargetSelect')?.value || 'ALL_ROOM';
  const nameMode = document.getElementById('indSheetNameMode')?.value || 'FULL_AND_NICK';
  const qList = dashboardCache.activeQuestions || [];
  const surveyTitle = (document.getElementById('setSiteTitle')?.value || '').trim() || 'แบบสอบถามใครเอ่ย';
  const container = document.getElementById('individualSheetPrintArea');
  if (!container) return;

  if (targetVal === 'BLANK') {
    container.innerHTML = buildSingleSurveySheetHtml(null, qList, nameMode, surveyTitle);
    return;
  }

  const sortedResponses = [...dashboardCache.responses].sort((a, b) => {
    const rCmp = compareClassrooms(a.classroom || '', b.classroom || '');
    if (rCmp !== 0) return rCmp;
    return (parseInt(a.no, 10) || 9999) - (parseInt(b.no, 10) || 9999);
  });

  const listToRender = targetVal === 'ALL_ROOM'
    ? sortedResponses
    : sortedResponses.filter(r => String(r.id) === String(targetVal));

  if (listToRender.length === 0) {
    container.innerHTML = '<div class="bg-white rounded-xl p-8 text-center text-sm text-slate-500">ยังไม่มีข้อมูลคำตอบในห้องที่เลือก</div>';
    return;
  }

  container.innerHTML = listToRender
    .map(r => buildSingleSurveySheetHtml(r, qList, nameMode, surveyTitle))
    .join('');
}

function printIndividualSheets() {
  const src = document.getElementById('individualSheetPrintArea');
  const root = document.getElementById('topLevelSheetPrintRoot');
  if (!src || !root) return;
  root.innerHTML = src.innerHTML;
  document.body.classList.add('printing-sheets');
  const cleanup = () => {
    document.body.classList.remove('printing-sheets');
    root.innerHTML = '';
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  window.print();
  setTimeout(cleanup, 1500);
}


async function addSingleStudent() {
  const classroom = document.getElementById('addStClass').value.trim() || 'ทั่วไป';
  let no = document.getElementById('addStNo').value.trim();
  if (!no) {
    const sameRoom = (dashboardCache?.allStudents || []).filter(s => (s.classroom || 'ทั่วไป') === classroom);
    const maxNo = sameRoom.reduce((m, s) => Math.max(m, parseInt(s.no, 10) || 0), 0);
    no = String(maxNo + 1);
  }
  const student_code = (document.getElementById('addStCode')?.value || '').trim();
  let prefix = document.getElementById('addStPrefix').value.trim();
  let rawName = document.getElementById('addStName').value.trim();
  const nickname = document.getElementById('addStNick').value.trim();
  const pin = document.getElementById('addStPin').value.trim() || String(Math.floor(100000 + Math.random() * 900000));

  if (!rawName) return showToast('กรุณากรอกชื่อ-นามสกุล', true);
  const split = splitPrefixFromName(rawName);
  if (!prefix && split.prefix) prefix = split.prefix;
  const full_name = split.full_name;

  const rowPayload = { session_id: activeAdminSessionId, classroom, no, prefix, full_name, nickname, pin };
  if (student_code) rowPayload.student_code = student_code;
  if (pendingAddStudentAvatarUrl) rowPayload.avatar_url = pendingAddStudentAvatarUrl;
  const { error } = await db.from('students').insert([rowPayload]);
  if (error) return showToast('เพิ่มไม่สำเร็จ: ' + error.message, true);

  document.getElementById('addStNo').value = '';
  if (document.getElementById('addStCode')) document.getElementById('addStCode').value = '';
  document.getElementById('addStPrefix').value = '';
  clearAddStudentAvatar();
  document.getElementById('addStName').value = '';
  document.getElementById('addStNick').value = '';
  document.getElementById('addStPin').value = '';
  showToast(`เพิ่มรายชื่อเรียบร้อย (PIN: ${pin})`);
  loadDashboard();
}

async function syncStudentEditToMaster(studentObj, field, finalVal) {
  const shouldSync = document.getElementById('syncEditToMasterChk')?.checked;
  if (!shouldSync || !studentObj) return false;
  const masterFieldMap = {
    classroom: 'classroom',
    no: 'no',
    student_code: 'student_code',
    prefix: 'prefix',
    full_name: 'full_name',
    nickname: 'nickname',
    avatar_url: 'avatar_url',
    pin: 'default_pin'
  };
  const targetCol = masterFieldMap[field];
  if (!targetCol) return false;

  let masterId = studentObj.master_student_id || null;
  if (!masterId && masterRosterCache.length > 0) {
    const matched = masterRosterCache.find(m =>
      (studentObj.student_code && m.student_code && String(m.student_code).trim() === String(studentObj.student_code).trim()) ||
      (String(m.classroom || '').trim() === String(studentObj.classroom || '').trim() &&
       String(m.full_name || '').trim() === String(studentObj.full_name || '').trim())
    );
    if (matched) masterId = matched.id;
  }
  if (!masterId) return false;

  const { error } = await db
    .from('school_students')
    .update({ [targetCol]: finalVal, updated_at: new Date().toISOString() })
    .eq('id', masterId);
  if (!error) {
    const cached = masterRosterCache.find(m => m.id === masterId);
    if (cached) cached[targetCol] = finalVal;
    renderMasterRosterTable();
    return true;
  }
  return false;
}

async function updateStudentField(id, field, value) {
  const cleanVal = String(value || '').trim();
  if (field === 'full_name' && !cleanVal) {
    showToast('ชื่อ-นามสกุลห้ามเว้นว่าง', true);
    loadDashboard();
    return;
  }
  const finalVal = (field === 'classroom' && !cleanVal) ? 'ทั่วไป' : cleanVal;
  const prevStudent = (dashboardCache?.allStudents || dashboardCache?.students || []).find(s => s.id === id);
  const { error } = await db.from('students').update({ [field]: finalVal }).eq('id', id);
  if (error) {
    showToast('อัปเดตไม่สำเร็จ: ' + error.message, true);
    loadDashboard();
    return;
  }
  const syncedMaster = await syncStudentEditToMaster(prevStudent, field, finalVal);
  showToast(syncedMaster ? 'บันทึกข้อมูลนักเรียนและอัปเดตคลังกลางแล้ว' : 'บันทึกข้อมูลนักเรียนแล้ว');
  if (field === 'classroom' || field === 'no' || field === 'full_name') {
    loadDashboard();
  }
}

async function deleteStudent(id) {
  if (!confirm('ยืนยันการลบรายชื่อนักเรียนคนนี้?')) return;
  const { error } = await db.from('students').delete().eq('id', id);
  if (error) return showToast('ลบไม่สำเร็จ: ' + error.message, true);
  showToast('ลบรายชื่อเรียบร้อย');
  loadDashboard();
}

function exportStudentsPinSheet() {
  if (!dashboardCache) return;
  const headers = ['ชั้น/ทับ', 'เลขที่', 'รหัสนักเรียน', 'คำนำหน้า', 'ชื่อ-นามสกุล', 'ชื่อเล่น', 'รหัส PIN เข้าทำแบบสอบถาม'];
  const rows = dashboardCache.students.map(s => [s.classroom, s.no, s.student_code || '', s.prefix || '', s.full_name, s.nickname, s.pin]);
  const ws = XLSX.utils.aoa_to_sheet([headers].concat(rows));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'รายชื่อและรหัสPIN');
  XLSX.writeFile(wb, 'ใบรายชื่อและรหัสPINนักเรียน.xlsx');
}

// ================= จัดการคำถาม (Dynamic CMS) =================
function renderQuestionsManageList(questions) {
  const sType = getActiveSessionType();
  document.getElementById('questionsManageList').innerHTML = questions.map(q => {
    if (sType === 'satisfaction') {
      const qType = q.question_type || 'rating';
      return `
        <div class="border dark:border-slate-700 rounded-xl p-3 bg-slate-50 dark:bg-slate-800/60 flex flex-col sm:flex-row gap-2 items-center">
          <input type="number" value="${q.sort_order}" onchange="updateQuestionField(${q.id}, 'sort_order', Number(this.value))"
            class="w-16 text-center rounded-lg border border-slate-300 dark:border-slate-600 px-2 py-1.5 text-xs bg-white dark:bg-slate-800" title="ลำดับ" />
          <input type="text" value="${escapeHtml(q.title)}" onchange="updateQuestionField(${q.id}, 'title', this.value)"
            class="flex-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 px-3 py-1.5 text-xs bg-white dark:bg-slate-800" />
          <select onchange="updateQuestionField(${q.id}, 'question_type', this.value)" class="w-full sm:w-48 rounded-lg border border-slate-300 dark:border-slate-600 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-800">
            <option value="rating" ${qType === 'rating' ? 'selected' : ''}>⭐ ระดับคะแนน 1–5</option>
            <option value="comment" ${qType === 'comment' ? 'selected' : ''}>💬 ข้อเสนอแนะพิมพ์ข้อความ</option>
          </select>
          <button onclick="deleteQuestionItem(${q.id})" class="text-rose-600 hover:underline text-xs px-2 shrink-0">ลบ</button>
        </div>
      `;
    }

    if (sType === 'quiz') {
      const opts = Array.isArray(q.options_json) ? q.options_json : ['', '', '', ''];
      const corr = q.correct_answer || 'ก';
      return `
        <div class="border dark:border-slate-700 rounded-xl p-3 bg-slate-50 dark:bg-slate-800/60 space-y-2">
          <div class="flex flex-col sm:flex-row gap-2 items-center">
            <input type="number" value="${q.sort_order}" onchange="updateQuestionField(${q.id}, 'sort_order', Number(this.value))"
              class="w-16 text-center rounded-lg border border-slate-300 dark:border-slate-600 px-2 py-1.5 text-xs bg-white dark:bg-slate-800" title="ลำดับ" />
            <input type="text" value="${escapeHtml(q.title)}" onchange="updateQuestionField(${q.id}, 'title', this.value)"
              class="flex-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 px-3 py-1.5 text-xs font-semibold bg-white dark:bg-slate-800" />
            <select onchange="updateQuestionField(${q.id}, 'correct_answer', this.value)" class="w-full sm:w-28 rounded-lg border border-emerald-300 dark:border-emerald-700 px-2 py-1.5 text-xs font-bold bg-emerald-50/50 dark:bg-slate-800">
              <option value="ก" ${corr === 'ก' ? 'selected' : ''}>เฉลย: ก</option>
              <option value="ข" ${corr === 'ข' ? 'selected' : ''}>เฉลย: ข</option>
              <option value="ค" ${corr === 'ค' ? 'selected' : ''}>เฉลย: ค</option>
              <option value="ง" ${corr === 'ง' ? 'selected' : ''}>เฉลย: ง</option>
            </select>
            <input type="number" min="0.5" step="0.5" value="${q.points || 1}" onchange="updateQuestionField(${q.id}, 'points', Number(this.value) || 1)"
              class="w-full sm:w-20 text-center rounded-lg border border-slate-300 dark:border-slate-600 px-2 py-1.5 text-xs bg-white dark:bg-slate-800" title="คะแนน" />
            <button onclick="deleteQuestionItem(${q.id})" class="text-rose-600 hover:underline text-xs px-2 shrink-0">ลบ</button>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pl-0 sm:pl-18">
            <input type="text" value="${escapeHtml(opts[0] || '')}" onchange="updateQuizOptionField(${q.id}, 0, this.value)" placeholder="ก." class="rounded-lg border border-slate-300 dark:border-slate-600 px-2.5 py-1 text-xs bg-white dark:bg-slate-800" />
            <input type="text" value="${escapeHtml(opts[1] || '')}" onchange="updateQuizOptionField(${q.id}, 1, this.value)" placeholder="ข." class="rounded-lg border border-slate-300 dark:border-slate-600 px-2.5 py-1 text-xs bg-white dark:bg-slate-800" />
            <input type="text" value="${escapeHtml(opts[2] || '')}" onchange="updateQuizOptionField(${q.id}, 2, this.value)" placeholder="ค." class="rounded-lg border border-slate-300 dark:border-slate-600 px-2.5 py-1 text-xs bg-white dark:bg-slate-800" />
            <input type="text" value="${escapeHtml(opts[3] || '')}" onchange="updateQuizOptionField(${q.id}, 3, this.value)" placeholder="ง." class="rounded-lg border border-slate-300 dark:border-slate-600 px-2.5 py-1 text-xs bg-white dark:bg-slate-800" />
          </div>
        </div>
      `;
    }

    return `
      <div class="border dark:border-slate-700 rounded-xl p-3 bg-slate-50 dark:bg-slate-800/60 flex flex-col sm:flex-row gap-2 items-center">
        <input type="number" value="${q.sort_order}" onchange="updateQuestionField(${q.id}, 'sort_order', Number(this.value))"
          class="w-16 text-center rounded-lg border border-slate-300 dark:border-slate-600 px-2 py-1.5 text-xs bg-white dark:bg-slate-800" title="ลำดับ" />
        <input type="text" value="${escapeHtml(q.title)}" onchange="updateQuestionField(${q.id}, 'title', this.value)"
          class="flex-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 px-3 py-1.5 text-xs bg-white dark:bg-slate-800" />
        <input type="text" value="${escapeHtml(q.badge_title || '')}" onchange="updateQuestionField(${q.id}, 'badge_title', this.value)"
          class="w-full sm:w-56 rounded-lg border border-slate-300 dark:border-slate-600 px-3 py-1.5 text-xs bg-white dark:bg-slate-800" placeholder="ชื่อรางวัล" />
        <button onclick="deleteQuestionItem(${q.id})" class="text-rose-600 hover:underline text-xs px-2 shrink-0">ลบ</button>
      </div>
    `;
  }).join('');
}

async function addQuestionItem() {
  const sType = getActiveSessionType();
  const nextOrder = (dashboardCache?.questions?.length || 0) + 1;

  if (sType === 'satisfaction') {
    const title = (document.getElementById('newSatTitle')?.value || '').trim();
    const question_type = document.getElementById('newSatType')?.value || 'rating';
    if (!title) return showToast('กรุณากรอกหัวข้อประเมิน', true);
    const { error } = await db.from('questions').insert([{ session_id: activeAdminSessionId, sort_order: nextOrder, title, question_type, is_active: true }]);
    if (error) return showToast('เพิ่มหัวข้อไม่สำเร็จ: ' + error.message, true);
    document.getElementById('newSatTitle').value = '';
    showToast('เพิ่มหัวข้อประเมินเรียบร้อยแล้ว');
    return loadDashboard();
  }

  if (sType === 'quiz') {
    const title = (document.getElementById('newQuizTitle')?.value || '').trim();
    const optA = (document.getElementById('newQuizOptA')?.value || '').trim();
    const optB = (document.getElementById('newQuizOptB')?.value || '').trim();
    const optC = (document.getElementById('newQuizOptC')?.value || '').trim();
    const optD = (document.getElementById('newQuizOptD')?.value || '').trim();
    const correct_answer = document.getElementById('newQuizCorrect')?.value || 'ก';
    const points = Number(document.getElementById('newQuizPoints')?.value) || 1;
    if (!title) return showToast('กรุณากรอกโจทย์คำถามข้อสอบ', true);
    if (!optA || !optB) return showToast('กรุณากรอกตัวเลือก ก และ ข อย่างน้อย 2 ข้อ', true);
    const { error } = await db.from('questions').insert([{
      session_id: activeAdminSessionId,
      sort_order: nextOrder,
      title,
      question_type: 'choice',
      options_json: [optA, optB, optC, optD],
      correct_answer,
      points,
      is_active: true
    }]);
    if (error) return showToast('เพิ่มข้อสอบไม่สำเร็จ: ' + error.message, true);
    ['newQuizTitle', 'newQuizOptA', 'newQuizOptB', 'newQuizOptC', 'newQuizOptD'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    showToast('เพิ่มข้อสอบเรียบร้อยแล้ว');
    return loadDashboard();
  }

  const title = document.getElementById('newQTitle').value.trim();
  const badge_title = document.getElementById('newQBadge').value.trim() || 'ผู้ได้รับรางวัลดีเด่น';
  if (!title) return showToast('กรุณากรอกข้อความคำถาม', true);

  const { error } = await db.from('questions').insert([{ session_id: activeAdminSessionId, sort_order: nextOrder, title, badge_title, is_active: true }]);
  if (error) return showToast('เพิ่มคำถามไม่สำเร็จ: ' + error.message, true);

  document.getElementById('newQTitle').value = '';
  document.getElementById('newQBadge').value = '';
  showToast('เพิ่มคำถามเรียบร้อยแล้ว');
  loadDashboard();
}

async function updateQuestionField(id, field, value) {
  const { error } = await db.from('questions').update({ [field]: value }).eq('id', id);
  if (error) return showToast('แก้ไขคำถามไม่สำเร็จ: ' + error.message, true);
  showToast('บันทึกคำถามแล้ว');
}

async function deleteQuestionItem(id) {
  if (!confirm('ยืนยันการลบคำถามข้อนี้?')) return;
  const { error } = await db.from('questions').delete().eq('id', id);
  if (error) return showToast('ลบไม่สำเร็จ: ' + error.message, true);
  showToast('ลบคำถามเรียบร้อย');
  loadDashboard();
}

// ================= ลบคำตอบรายคน & กราฟแท่ง =================
async function deleteSingleResponse(id) {
  if (!confirm('ต้องการลบคำตอบรายการนี้ใช่หรือไม่? (นักเรียนจะสามารถส่งใหม่ได้)')) return;
  const { error } = await db.from('responses').delete().eq('id', id);
  if (error) return showToast('ลบไม่สำเร็จ: ' + error.message, true);
  showToast('ลบคำตอบเรียบร้อยแล้ว');
  loadDashboard();
}

async function deleteAllResponses() {
  const selectedRoom = document.getElementById('adminClassroomFilter')?.value || 'ALL';
  const currentList = dashboardCache?.responses || [];
  if (currentList.length === 0) {
    return showToast('ยังไม่มีรายการคำตอบให้ลบในขณะนี้', true);
  }

  const scopeText = selectedRoom === 'ALL'
    ? `คำตอบทั้งหมด (${currentList.length} รายการ) ของรอบนี้`
    : `คำตอบทั้งหมดของห้อง "${selectedRoom}" (${currentList.length} รายการ) ในรอบนี้`;

  if (!confirm(`⚠️ ยืนยันการลบ ${scopeText} ใช่หรือไม่?\n(ข้อมูลที่ลบแล้วจะไม่สามารถกู้คืนได้)`)) return;

  const btn = document.getElementById('deleteAllResponsesBtn');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'กำลังลบ...';
  }

  try {
    let query = db.from('responses').delete().eq('session_id', activeAdminSessionId);
    if (selectedRoom !== 'ALL') {
      query = query.eq('classroom', selectedRoom);
    }
    const { error } = await query;
    if (error) throw error;
    showToast(`ลบ${scopeText} เรียบร้อยแล้ว`);
    await loadDashboard();
  } catch (err) {
    showToast('ลบไม่สำเร็จ: ' + (err.message || err), true);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '🗑️ ลบทั้งหมด';
    }
  }
}

function renderChart(topData) {
  const ctx = document.getElementById('votesChart').getContext('2d');
  if (votesChartInstance) votesChartInstance.destroy();
  votesChartInstance = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: topData.map(d => d.nickname),
      datasets: [{
        label: 'คะแนนโหวตรวม',
        data: topData.map(d => d.total),
        backgroundColor: '#4F46E5',
        borderRadius: 6
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: { y: { beginAtZero: true, ticks: { precision: 0 } } }
    }
  });
}

// ================= Export Excel & CSV =================
function findMatchedStudentForExport(classroom, fullName, nickname) {
  const list = dashboardCache?.allStudents || dashboardCache?.students || [];
  const cRoom = String(classroom || '').trim();
  const cName = String(fullName || '').trim();
  const cNick = String(nickname || '').trim();
  if (cName) {
    const exact = list.find(s => String(s.classroom || '').trim() === cRoom && String(s.full_name || '').trim() === cName);
    if (exact) return exact;
    const byName = list.find(s => String(s.full_name || '').trim() === cName);
    if (byName) return byName;
  }
  if (cNick) {
    const byNick = list.find(s => String(s.nickname || '').trim() === cNick || formatFullName(s) === cNick);
    if (byNick) return byNick;
  }
  return null;
}

function exportFullExcel() {
  if (!dashboardCache) return;
  const wb = XLSX.utils.book_new();
  const qList = dashboardCache.activeQuestions;

  const sumHeaders = ['อันดับ', 'รหัสนักเรียน', 'ชั้น/ทับ', 'เลขที่', 'ชื่อ-นามสกุล', 'ชื่อเล่น'].concat(qList.map((_, i) => 'ข้อ ' + (i + 1))).concat(['รวมโหวตทั้งหมด']);
  const sumRows = dashboardCache.leaderboard.map((r, i) => {
    const st = r.student || findMatchedStudentForExport('', '', r.nickname);
    return [
      i + 1,
      st?.student_code || '',
      st?.classroom || '',
      st?.no || '',
      st ? formatFullName(st) : '',
      r.nickname
    ].concat(r.scores).concat([r.total]);
  });
  const wsSummary = XLSX.utils.aoa_to_sheet([sumHeaders].concat(sumRows));
  XLSX.utils.book_append_sheet(wb, wsSummary, 'สรุปผลคะแนน');

  const rawHeaders = ['เวลาส่ง', 'ชั้น/ทับ', 'เลขที่', 'รหัสนักเรียน', 'คำนำหน้า', 'ชื่อ-นามสกุล', 'ชื่อเล่นผู้ตอบ'].concat(qList.map(q => q.title));
  const rawRows = dashboardCache.responses.map(r => {
    const dt = r.created_at ? new Date(r.created_at).toLocaleString('th-TH') : '';
    const st = findMatchedStudentForExport(r.classroom, r.full_name, r.nickname);
    const ansCols = qList.map((_, idx) => {
      const a = Array.isArray(r.answers) ? r.answers[idx] : '';
      if (Array.isArray(a)) return a.join(', ');
      return typeof a === 'string' ? a : '';
    });
    return [dt, r.classroom || '', r.no || '', st?.student_code || '', r.prefix || '', r.full_name, r.nickname].concat(ansCols);
  });
  const wsRaw = XLSX.utils.aoa_to_sheet([rawHeaders].concat(rawRows));
  XLSX.utils.book_append_sheet(wb, wsRaw, 'คำตอบรายบุคคล');

  XLSX.writeFile(wb, 'ผลแบบสอบถามใครเอ่ย_ฉบับสมบูรณ์.xlsx');
  showToast('ดาวน์โหลดไฟล์ Excel เรียบร้อยแล้ว');
}

function exportRawCSV() {
  if (!dashboardCache) return;
  const qList = dashboardCache.activeQuestions;
  const headers = ['เวลาส่ง', 'ชั้น/ทับ', 'เลขที่', 'รหัสนักเรียน', 'คำนำหน้า', 'ชื่อ-นามสกุล', 'ชื่อเล่นผู้ตอบ'].concat(qList.map(q => q.title));
  const rows = dashboardCache.responses.map(r => {
    const dt = r.created_at ? new Date(r.created_at).toLocaleString('th-TH') : '';
    const st = findMatchedStudentForExport(r.classroom, r.full_name, r.nickname);
    const ansCols = qList.map((_, idx) => {
      const a = Array.isArray(r.answers) ? r.answers[idx] : '';
      if (Array.isArray(a)) return a.join(', ');
      return typeof a === 'string' ? a : '';
    });
    return [dt, r.classroom || '', r.no || '', st?.student_code || '', r.prefix || '', r.full_name, r.nickname].concat(ansCols);
  });

  const csvLines = [headers].concat(rows).map(row =>
    row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(',')
  );
  const blob = new Blob(['\uFEFF' + csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'ข้อมูลคำตอบใครเอ่ย.csv';
  a.click();
  URL.revokeObjectURL(url);
  showToast('ดาวน์โหลดไฟล์ CSV เรียบร้อยแล้ว');
}

// ================= QR Code Tab =================
function getSurveyFrontUrl(room = 'ALL') {
  const base = window.location.href.split('?')[0].split('#')[0].replace('admin.html', 'index.html');
  const params = new URLSearchParams();
  if (activeAdminSessionId) {
    params.set('session', String(activeAdminSessionId));
  }
  if (room && room !== 'ALL') {
    params.set('room', room);
  }
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

function initQrTab() {
  updateQrByRoom();
}

function updateQrByRoom() {
  const room = document.getElementById('qrRoomSelect')?.value || 'ALL';
  const url = getSurveyFrontUrl(room);
  document.getElementById('adminQrUrl').textContent = url;
  document.getElementById('adminQrImg').src =
    `https://api.qrserver.com/v1/create-qr-code/?size=400x400&margin=12&data=${encodeURIComponent(url)}`;
}

function copyAdminSurveyUrl() {
  const room = document.getElementById('qrRoomSelect')?.value || 'ALL';
  navigator.clipboard.writeText(getSurveyFrontUrl(room)).then(() => {
    showToast('คัดลอกลิงก์แบบสอบถามเรียบร้อยแล้ว');
  });
}

async function downloadQrImage() {
  try {
    const imgUrl = document.getElementById('adminQrImg').src;
    const res = await fetch(imgUrl);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'QR_แบบสอบถามใครเอ่ย.png';
    a.click();
    URL.revokeObjectURL(url);
  } catch (e) {
    showToast('ดาวน์โหลดรูปไม่สำเร็จ กรุณากดค้างที่รูปเพื่อบันทึก', true);
  }
}

// ================= นำเข้ารายชื่อนักเรียนจากไฟล์ =================
function handleFileSelect(e) {
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = function (evt) {
    try {
      const data = new Uint8Array(evt.target.result);
      const workbook = XLSX.read(data, { type: 'array' });
      const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(firstSheet, { header: 1, defval: '' });

      let startIdx = 0;
      const headerRow = rows.length > 0 ? rows[0].map(c => String(c || '').trim()) : [];
      const headerText = headerRow.join(' ');
      if (rows.length > 0 && (headerText.includes('ชื่อ') || headerText.includes('เลขที่') || headerText.includes('รหัสนักเรียน') || headerText.toLowerCase().includes('student'))) {
        startIdx = 1;
      }

      const findColIdx = (patterns) => headerRow.findIndex(h => patterns.some(p => p.test(h)));
      const idxClass = startIdx ? findColIdx([/ชั้น|ห้อง|ทับ|class/i]) : -1;
      const idxNo = startIdx ? findColIdx([/เลขที่|^no$/i]) : -1;
      const idxCode = startIdx ? findColIdx([/รหัสนักเรียน|รหัสประจำตัว|เลขประจำตัว|student[_\s-]?id|student[_\s-]?code/i]) : -1;
      const idxPrefix = startIdx ? findColIdx([/คำนำหน้า|prefix/i]) : -1;
      const idxName = startIdx ? findColIdx([/ชื่อ-?นามสกุล|ชื่อจริง|full[_\s-]?name/i]) : -1;
      const idxNick = startIdx ? findColIdx([/ชื่อเล่น|nickname/i]) : -1;
      const idxPin = startIdx ? findColIdx([/pin|รหัสผ่าน|รหัสเข้า/i]) : -1;
      const useHeaderMapping = startIdx === 1 && idxName !== -1;

      const hasPrefixCol = headerText.includes('คำนำหน้า');
      const hasCodeCol = /รหัสนักเรียน|รหัสประจำตัว|เลขประจำตัว|student[_\s-]?(id|code)/i.test(headerText);
      parsedImportStudents = [];
      for (let i = startIdx; i < rows.length; i++) {
        const r = rows[i];
        if (!r || r.length === 0) continue;
        let classroom = 'ม.1/1', no = '', student_code = '', prefix = '', rawName = '', nickname = '', pin = '';
        if (useHeaderMapping) {
          classroom = idxClass !== -1 ? String(r[idxClass] || 'ม.1/1').trim() : 'ม.1/1';
          no = idxNo !== -1 ? String(r[idxNo] || '').trim() : '';
          student_code = idxCode !== -1 ? String(r[idxCode] || '').trim() : '';
          prefix = idxPrefix !== -1 ? String(r[idxPrefix] || '').trim() : '';
          rawName = String(r[idxName] || '').trim();
          nickname = idxNick !== -1 ? String(r[idxNick] || '').trim() : '';
          pin = idxPin !== -1 ? String(r[idxPin] || '').trim() : '';
        } else if (r.length >= 7 || (hasCodeCol && hasPrefixCol)) {
          classroom = String(r[0] || 'ม.1/1').trim();
          no = String(r[1] || '').trim();
          student_code = String(r[2] || '').trim();
          prefix = String(r[3] || '').trim();
          rawName = String(r[4] || '').trim();
          nickname = String(r[5] || '').trim();
          pin = String(r[6] || '').trim();
        } else if (hasCodeCol && !hasPrefixCol) {
          classroom = String(r[0] || 'ม.1/1').trim();
          no = String(r[1] || '').trim();
          student_code = String(r[2] || '').trim();
          rawName = String(r[3] || '').trim();
          nickname = String(r[4] || '').trim();
          pin = String(r[5] || '').trim();
        } else if (hasPrefixCol || r.length >= 6) {
          classroom = String(r[0] || 'ม.1/1').trim();
          no = String(r[1] || '').trim();
          prefix = String(r[2] || '').trim();
          rawName = String(r[3] || '').trim();
          nickname = String(r[4] || '').trim();
          pin = String(r[5] || '').trim();
        } else if (r.length >= 4 && isNaN(Number(r[0]))) {
          classroom = String(r[0] || 'ม.1/1').trim();
          no = String(r[1] || '').trim();
          rawName = String(r[2] || '').trim();
          nickname = String(r[3] || '').trim();
          pin = String(r[4] || '').trim();
        } else {
          no = String(r[0] || '').trim();
          rawName = String(r[1] || '').trim();
          nickname = String(r[2] || '').trim();
          pin = String(r[3] || '').trim();
        }
        const split = splitPrefixFromName(rawName);
        if (!prefix && split.prefix) prefix = split.prefix;
        const full_name = split.full_name;
        if (!no) {
          const roomCount = parsedImportStudents.filter(x => x.classroom === classroom).length;
          no = String(roomCount + 1);
        }
        if (!pin) pin = String(Math.floor(100000 + Math.random() * 900000));
        if (full_name) parsedImportStudents.push({ classroom, no, student_code, prefix, full_name, nickname, pin });
      }

      if (parsedImportStudents.length === 0) {
        showToast('ไม่พบรายชื่อในไฟล์ กรุณาตรวจสอบรูปแบบคอลัมน์', true);
        return;
      }

      document.getElementById('importCountText').textContent = `พบรายชื่อทั้งหมด ${parsedImportStudents.length} คน`;
      document.getElementById('importPreviewBody').innerHTML = parsedImportStudents
        .slice(0, 50)
        .map(s => `
          <tr>
            <td class="px-3 py-1.5">${escapeHtml(s.classroom)}</td>
            <td class="px-3 py-1.5 text-slate-500">${escapeHtml(s.no || '-')}</td>
            <td class="px-3 py-1.5 font-mono text-slate-600 dark:text-slate-300">${escapeHtml(s.student_code || '-')}</td>
            <td class="px-3 py-1.5 text-slate-500">${escapeHtml(s.prefix || '-')}</td>
            <td class="px-3 py-1.5 font-medium">${escapeHtml(s.full_name)}</td>
            <td class="px-3 py-1.5">${escapeHtml(s.nickname || '-')}</td>
            <td class="px-3 py-1.5 font-mono text-indigo-600">${escapeHtml(s.pin)}</td>
          </tr>
        `).join('');
      document.getElementById('importPreviewBox').classList.remove('hidden');
    } catch (err) {
      showToast('อ่านไฟล์ไม่สำเร็จ: ' + err.message, true);
    }
  };
  reader.readAsArrayBuffer(file);
}

async function confirmImportStudents() {
  const mode = document.getElementById('importMode').value;
  const btn = document.getElementById('confirmImportBtn');
  if (mode === 'replace' && !confirm('ยืนยันการลบรายชื่อเดิมทั้งหมดแล้วแทนที่ด้วยไฟล์ใหม่?')) return;

  btn.disabled = true;
  btn.textContent = 'กำลังบันทึก...';

  try {
    if (mode === 'replace') {
      const { error: delErr } = await db.from('students').delete().eq('session_id', activeAdminSessionId);
      if (delErr) throw delErr;
    }

    const payloadWithSession = parsedImportStudents.map(st => ({ ...st, session_id: activeAdminSessionId }));
    const { error: upErr } = await db
      .from('students')
      .upsert(payloadWithSession, { onConflict: 'session_id,classroom,full_name', ignoreDuplicates: mode === 'append' });

    if (upErr) throw upErr;

    showToast(`นำเข้ารายชื่อเรียบร้อย (${parsedImportStudents.length} รายการ)`);
    document.getElementById('studentFileInput').value = '';
    document.getElementById('importPreviewBox').classList.add('hidden');
    parsedImportStudents = [];
    loadDashboard();
  } catch (err) {
    showToast('ผิดพลาด: ' + err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'ยืนยันนำเข้ารายชื่อลง Supabase';
  }
}

function downloadTemplate() {
  const csvContent = '\uFEFFชั้น/ทับ,เลขที่,รหัสนักเรียน,คำนำหน้า,ชื่อ-นามสกุล,ชื่อเล่น,รหัส PIN\nม.1/1,1,68001,ด.ช.,สมชาย ใจดี,ชาย,1001\nม.1/1,2,68002,ด.ญ.,สมหญิง รักเรียน,หญิง,1002\n';
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'ตัวอย่างรายชื่อนักเรียน_Pro.csv';
  a.click();
  URL.revokeObjectURL(url);
}

// ================= ตั้งค่าระบบ & รีเซ็ต =================
async function saveAdminSettings() {
  const btn = document.getElementById('saveSettingsBtn');
  btn.disabled = true;
  btn.textContent = 'กำลังบันทึก...';

  try {
    const newTitle = document.getElementById('set_siteTitle').value.trim() || 'แบบสอบถาม "ใครเอ่ย"';
    const newSub = document.getElementById('set_siteSubtitle').value.trim();
    const satLockDevVal = document.getElementById('set_satLockDevice') ? document.getElementById('set_satLockDevice').checked : true;
    const satLockRmVal = document.getElementById('set_satLockRoom') ? document.getElementById('set_satLockRoom').checked : false;
    const satUseFpVal = document.getElementById('set_satUseFingerprint') ? document.getElementById('set_satUseFingerprint').checked : false;
    const satReqPinVal = document.getElementById('set_satRequirePin') ? document.getElementById('set_satRequirePin').checked : false;
    const satReqCoupVal = document.getElementById('set_satRequireCoupon') ? document.getElementById('set_satRequireCoupon').checked : false;
    const satMinSecVal = Math.max(0, Math.min(300, Number(document.getElementById('set_satMinSeconds')?.value) || 0));
    const satCouponsVal = parseSatCouponsFromTextarea();

    const fullPayload = {
      title: newTitle,
      subtitle: newSub,
      is_open: document.getElementById('set_isOpen').checked,
      use_nickname: document.getElementById('set_useNickname') ? document.getElementById('set_useNickname').checked : true,
      allow_my_stats: document.getElementById('set_allowMyStats') ? document.getElementById('set_allowMyStats').checked : true,
      show_quiz_result: document.getElementById('set_showQuizResult') ? document.getElementById('set_showQuizResult').checked : true,
      quiz_shuffle_questions: document.getElementById('set_quizShuffleQuestions') ? document.getElementById('set_quizShuffleQuestions').checked : false,
      quiz_shuffle_choices: document.getElementById('set_quizShuffleChoices') ? document.getElementById('set_quizShuffleChoices').checked : false,
      quiz_time_limit_minutes: Math.max(0, Math.min(300, Number(document.getElementById('set_quizTimeLimitMinutes')?.value) || 0)),
      quiz_detect_tab_switch: document.getElementById('set_quizDetectTabSwitch') ? document.getElementById('set_quizDetectTabSwitch').checked : false,
      quiz_max_tab_switches: Math.max(0, Math.min(50, Number(document.getElementById('set_quizMaxTabSwitches')?.value) || 0)),
      webhook_url: (document.getElementById('set_webhookUrl')?.value || '').trim(),
      webhook_notify_on_submit: document.getElementById('set_webhookNotifyOnSubmit') ? document.getElementById('set_webhookNotifyOnSubmit').checked : false,
      sat_lock_device: satLockDevVal,
      sat_lock_room: satLockRmVal,
      sat_use_fingerprint: satUseFpVal,
      sat_require_pin: satReqPinVal,
      sat_require_coupon: satReqCoupVal,
      sat_min_seconds: satMinSecVal,
      sat_coupons_json: satCouponsVal,
      close_at: document.getElementById('set_closeAt')?.value ? new Date(document.getElementById('set_closeAt').value).toISOString() : null,
      allow_text_answer: document.getElementById('set_allowTextAnswer') ? document.getElementById('set_allowTextAnswer').checked : false,
      max_select: Math.max(1, Math.min(10, Number(document.getElementById('set_maxSelect').value) || 3)),
      require_student_pin: document.getElementById('set_requireStudentPin').checked,
      prevent_same_vote_all: document.getElementById('set_preventSameVoteAll').checked,
      allow_self_vote: document.getElementById('set_allowSelfVote').checked,
      allow_duplicate_submit: document.getElementById('set_allowDuplicateSubmit').checked
    };

    let { error } = await db.from('survey_sessions').update(fullPayload).eq('id', activeAdminSessionId);
    if (error && /column|schema cache/i.test(error.message || '')) {
      const basePayload = { ...fullPayload };
      delete basePayload.sat_lock_device;
      delete basePayload.sat_lock_room;
      delete basePayload.sat_use_fingerprint;
      delete basePayload.sat_require_pin;
      delete basePayload.sat_require_coupon;
      delete basePayload.sat_min_seconds;
      delete basePayload.sat_coupons_json;
      delete basePayload.quiz_shuffle_questions;
      delete basePayload.quiz_shuffle_choices;
      delete basePayload.quiz_time_limit_minutes;
      delete basePayload.quiz_detect_tab_switch;
      delete basePayload.quiz_max_tab_switches;
      delete basePayload.webhook_url;
      delete basePayload.webhook_notify_on_submit;
      const retry = await db.from('survey_sessions').update(basePayload).eq('id', activeAdminSessionId);
      if (!retry.error) {
        throw new Error('ยังไม่ได้รัน SQL อัปเดตคอลัมน์ใหม่ (v102) ใน Supabase — บันทึกค่าพื้นฐานให้แล้ว กรุณารัน SQL เพื่อเปิดใช้คุมสอบ/Webhook ครับ');
      }
      error = retry.error;
    }
    if (error) throw error;

    const sessObj = teacherSessions.find(s => s.id === activeAdminSessionId);
    if (sessObj) {
      sessObj.title = newTitle;
      sessObj.subtitle = newSub;
      sessObj.sat_lock_device = satLockDevVal;
      sessObj.sat_lock_room = satLockRmVal;
      sessObj.sat_use_fingerprint = satUseFpVal;
      sessObj.sat_require_pin = satReqPinVal;
      sessObj.sat_require_coupon = satReqCoupVal;
      sessObj.sat_min_seconds = satMinSecVal;
      sessObj.sat_coupons_json = satCouponsVal;
      renderSessionDropdown();
    }
    const notifySubEl = document.getElementById('set_notifyOnSubmit');
    if (notifySubEl) {
      setTeacherSubmitNotifyEnabled(Boolean(notifySubEl.checked));
      if (notifySubEl.checked && 'Notification' in window && Notification.permission === 'default') {
        Notification.requestPermission().catch(() => {});
      }
    }
    logAdminAudit('save_settings', `บันทึกการตั้งค่ารอบ #${activeAdminSessionId} (${newTitle})`, activeAdminSessionId);
    showToast('บันทึกการตั้งค่าเรียบร้อยแล้ว');
  } catch (err) {
    showToast('ผิดพลาด: ' + err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = '💾 บันทึกการตั้งค่าทั้งหมด';
  }
}

async function handleResetResponses() {
  if (!confirm('ยืนยันการล้างคำตอบทั้งหมด? ข้อมูลคำตอบเดิมจะหายถาวร')) return;
  try {
    const { error } = await db.from('responses').delete().eq('session_id', activeAdminSessionId);
    if (error) throw error;
    showToast('ล้างคำตอบทั้งหมดเรียบร้อยแล้ว');
    loadDashboard();
  } catch (err) {
    showToast('ผิดพลาด: ' + err.message, true);
  }
}

async function randomizeSessionStudentPins() {
  const students = dashboardCache?.allStudents || [];
  if (!students.length) {
    return showToast('ยังไม่มีรายชื่อนักเรียนในรอบนี้', true);
  }
  const roomFilter = document.getElementById('classroomFilter')?.value || 'ALL';
  const targets = (roomFilter && roomFilter !== 'ALL')
    ? students.filter(s => (s.classroom || 'ทั่วไป') === roomFilter)
    : students;

  if (!targets.length) {
    return showToast('ไม่พบนักเรียนในชั้น/ทับที่เลือก', true);
  }

  const scopeLabel = (roomFilter && roomFilter !== 'ALL') ? `ห้อง ${roomFilter}` : 'ทั้งรอบนี้';
  if (!confirm(`ยืนยันสุ่มรหัส PIN 4 หลักใหม่ให้นักเรียน ${targets.length} คน (${scopeLabel})?`)) return;

  try {
    let updated = 0;
    for (const st of targets) {
      const nextPin = String(Math.floor(100000 + Math.random() * 900000));
      const { error } = await db.from('students').update({ pin: nextPin }).eq('id', st.id);
      if (error) throw error;
      st.pin = nextPin;
      updated += 1;
    }
    showToast(`สุ่มรหัส PIN 4 หลักใหม่เรียบร้อยแล้ว ${updated} คน`);
    if (typeof renderFilteredStudents === 'function') renderFilteredStudents();
  } catch (err) {
    showToast('สุ่ม PIN ไม่สำเร็จ: ' + err.message, true);
  }
}

async function exportSessionBackupJson() {
  try {
    const sessId = activeAdminSessionId || 1;
    const [sessRes, stRes, qRes, respRes] = await Promise.all([
      db.from('survey_sessions').select('*').eq('id', sessId).maybeSingle(),
      db.from('students').select('*').eq('session_id', sessId).order('id', { ascending: true }),
      db.from('questions').select('*').eq('session_id', sessId).order('sort_order', { ascending: true }),
      db.from('responses').select('*').eq('session_id', sessId).order('id', { ascending: true })
    ]);

    const sessionTitle = String(sessRes.data?.title || '').trim();
    const safeTitle = (sessionTitle || `session-${sessId}`)
      .replace(/[\/:*?"<>|]+/g, '-')
      .replace(/\s+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60);

    const payload = {
      exported_at: new Date().toISOString(),
      session_id: sessId,
      session_title: sessionTitle || null,
      session: sessRes.data || null,
      students: stRes.data || [],
      questions: qRes.data || [],
      responses: respRes.data || []
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `who-is-it-${safeTitle}-backup.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    const seqDisplay = typeof getDisplaySessionNum === 'function' ? getDisplaySessionNum(sessId) : sessId;
    const labelText = sessionTitle ? `รอบ #${seqDisplay} (${sessionTitle})` : `รอบ #${seqDisplay}`;
    showToast(`สำรองข้อมูล${labelText} เรียบร้อยแล้ว`);
  } catch (err) {
    showToast('สำรองข้อมูลไม่สำเร็จ: ' + err.message, true);
  }
}

function triggerRestoreBackupJson() {
  const input = document.getElementById('restoreBackupFileInput');
  if (!input) return;
  input.value = '';
  input.click();
}

async function handleRestoreBackupJson(event) {
  const file = event?.target?.files?.[0];
  if (!file) return;

  try {
    const rawText = await file.text();
    const data = JSON.parse(rawText);
    if (!data || (!Array.isArray(data.students) && !Array.isArray(data.questions) && !Array.isArray(data.responses))) {
      return showToast('ไฟล์สำรองข้อมูลไม่ถูกต้องหรือไม่มีข้อมูลที่กู้คืนได้', true);
    }

    const sessId = activeAdminSessionId || 1;
    const seqNo = typeof getDisplaySessionNum === 'function' ? getDisplaySessionNum(sessId) : sessId;
    const stCount = (data.students || []).length;
    const qCount = (data.questions || []).length;
    const respCount = (data.responses || []).length;

    const backupTitle = String(data.session_title || data.session?.title || '').trim();
    const titleLine = backupTitle ? `- ชื่อรอบในไฟล์: ${backupTitle}
` : '';
    if (!confirm(`ยืนยันกู้คืนข้อมูลจากไฟล์ "${file.name}" ลงสู่ รอบที่ #${seqNo}?

${titleLine}- นักเรียน: ${stCount} คน
- คำถาม: ${qCount} ข้อ
- คำตอบ: ${respCount} ชุด

ข้อมูลเดิมในรอบนี้จะถูกแทนที่ด้วยข้อมูลจากไฟล์สำรอง`)) {
      return;
    }

    if (data.session && typeof data.session === 'object') {
      const sessPatch = {
        title: data.session.title || undefined,
        subtitle: data.session.subtitle ?? undefined,
        is_open: data.session.is_open !== undefined ? Boolean(data.session.is_open) : undefined,
        max_select: data.session.max_select ? Math.max(1, Math.min(10, Number(data.session.max_select))) : undefined,
        allow_self_vote: data.session.allow_self_vote !== undefined ? Boolean(data.session.allow_self_vote) : undefined,
        allow_duplicate_submit: data.session.allow_duplicate_submit !== undefined ? Boolean(data.session.allow_duplicate_submit) : undefined,
        require_student_pin: data.session.require_student_pin !== undefined ? Boolean(data.session.require_student_pin) : undefined,
        prevent_same_vote_all: data.session.prevent_same_vote_all !== undefined ? Boolean(data.session.prevent_same_vote_all) : undefined,
        use_nickname: data.session.use_nickname !== undefined ? Boolean(data.session.use_nickname) : undefined,
        allow_my_stats: data.session.allow_my_stats !== undefined ? Boolean(data.session.allow_my_stats) : undefined,
        close_at: data.session.close_at !== undefined ? data.session.close_at : undefined,
        allow_text_answer: data.session.allow_text_answer !== undefined ? Boolean(data.session.allow_text_answer) : undefined
      };
      Object.keys(sessPatch).forEach(k => { if (sessPatch[k] === undefined) delete sessPatch[k]; });
      if (Object.keys(sessPatch).length > 0) {
        const { error: sessErr } = await db.from('survey_sessions').update(sessPatch).eq('id', sessId);
        if (sessErr) throw sessErr;
      }
    }

    // ลบข้อมูลเดิมของรอบนี้ก่อนแทนที่
    const [delResp, delQ, delSt] = await Promise.all([
      db.from('responses').delete().eq('session_id', sessId),
      db.from('questions').delete().eq('session_id', sessId),
      db.from('students').delete().eq('session_id', sessId)
    ]);
    if (delResp.error) throw delResp.error;
    if (delQ.error) throw delQ.error;
    if (delSt.error) throw delSt.error;

    if (stCount > 0) {
      const stRows = data.students.map((s, idx) => ({
        session_id: sessId,
        classroom: s.classroom || 'ทั่วไป',
        no: String(s.no || idx + 1),
        student_code: String(s.student_code || ''),
        prefix: s.prefix || '',
        full_name: s.full_name || s.fullName || '',
        nickname: s.nickname || '',
        avatar_url: String(s.avatar_url || ''),
        pin: String(s.pin || '1234')
      })).filter(r => r.full_name.trim());
      if (stRows.length > 0) {
        const { error: insStErr } = await db.from('students').insert(stRows);
        if (insStErr) throw insStErr;
      }
    }

    if (qCount > 0) {
      const qRows = data.questions.map((q, idx) => ({
        session_id: sessId,
        sort_order: Number(q.sort_order || idx + 1),
        title: q.title || '',
        badge_title: q.badge_title || 'ผู้ได้รับรางวัลดีเด่น',
        is_active: q.is_active !== false
      })).filter(r => r.title.trim());
      if (qRows.length > 0) {
        const { error: insQErr } = await db.from('questions').insert(qRows);
        if (insQErr) throw insQErr;
      }
    }

    if (respCount > 0) {
      const respRows = data.responses.map(r => ({
        session_id: sessId,
        classroom: r.classroom || 'ทั่วไป',
        no: String(r.no || ''),
        prefix: r.prefix || '',
        full_name: r.full_name || r.fullName || '',
        nickname: r.nickname || '',
        answers: r.answers || {}
      })).filter(r => r.full_name.trim() && r.answers);
      if (respRows.length > 0) {
        const { error: insRespErr } = await db.from('responses').insert(respRows);
        if (insRespErr) throw insRespErr;
      }
    }

    showToast(`กู้คืนข้อมูลเข้าสู่ รอบที่ #${seqNo} เรียบร้อยแล้ว`);
    if (typeof loadDashboard === 'function') await loadDashboard();
  } catch (err) {
    showToast('กู้คืนข้อมูลไม่สำเร็จ: ' + err.message, true);
  }
}

function escapeHtml(str) {
  return String(str).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeJs(str) {
  return String(str).replace(/'/g, "\\'");
}


const QUESTION_PRESET_THEMES = {
  friendly: [
    { title: 'ใครเอ่ยสร้างเสียงหัวเราะให้ห้องได้ตลอด', badge_title: 'ขวัญใจสายฮาประจำห้อง' },
    { title: 'ใครเอ่ยเป็นเพื่อนซี้สายลุยไปไหนไปกัน', badge_title: 'เพื่อนซี้สายลุยดีเด่น' },
    { title: 'ใครเอ่ยมีมุกเด็ดคำคมโดนใจที่สุด', badge_title: 'เจ้าพ่อ/เจ้าแม่มุกเด็ด' },
    { title: 'ใครเอ่ยชวนเพื่อนกินเก่งที่สุดในห้อง', badge_title: 'สายกินตัวจริงเสียงจริง' },
    { title: 'ใครเอ่ยมีสไตล์การแต่งตัวโดดเด่นสะดุดตา', badge_title: 'แฟชันไอคอนประจำห้อง' }
  ],
  virtue: [
    { title: 'ใครเอ่ยชอบช่วยเหลือเพื่อนเมื่อมีปัญหา', badge_title: 'ผู้มีจิตอาสาและมีน้ำใจ' },
    { title: 'ใครเอ่ยมีความรับผิดชอบต่องานที่ได้รับมอบหมาย', badge_title: 'ผู้มีความรับผิดชอบยอดเยี่ยม' },
    { title: 'ใครเอ่ยพูดจาสุภาพและให้เกียรติผู้อื่นเสมอ', badge_title: 'ผู้มีมารยาทและวาจาสุภาพ' },
    { title: 'ใครเอ่ยตรงต่อเวลาและรักษาคำพูด', badge_title: 'ผู้มีวินัยและตรงต่อเวลา' },
    { title: 'ใครเอ่ยช่วยดูแลความเรียบร้อยของห้องเรียน', badge_title: 'ผู้พิทักษ์ความเรียบร้อย' }
  ],
  guidance: [
    { title: 'ใครเอ่ยมีความเป็นผู้นำและกล้าแสดงออก', badge_title: 'ผู้นำรุ่นใหม่ไฟแรง' },
    { title: 'ใครเอ่ยทำงานร่วมกับผู้อื่นได้ดีและรับฟังความคิดเห็น', badge_title: 'นักทำงานเป็นทีมยอดเยี่ยม' },
    { title: 'ใครเอ่ยมีความคิดสร้างสรรค์และไอเดียใหม่ๆ', badge_title: 'นักคิดสร้างสรรค์ดีเด่น' },
    { title: 'ใครเอ่ยตั้งใจเรียนและใฝ่รู้ใฝ่เรียน', badge_title: 'ผู้ใฝ่เรียนรู้ยอดเยี่ยม' },
    { title: 'ใครเอ่ยเป็นที่พึ่งทางใจและรับฟังเพื่อนได้ดี', badge_title: 'ผู้รับฟังและให้กำลังใจดีเด่น' }
  ]
};

async function applyQuestionPreset(mode = 'append') {
  const key = document.getElementById('questionPresetSelect')?.value || 'friendly';
  const presetList = QUESTION_PRESET_THEMES[key] || QUESTION_PRESET_THEMES.friendly;
  const sessId = activeAdminSessionId || 1;

  const isReplace = mode === 'replace';
  const msg = isReplace
    ? `ยืนยันแทนที่ชุดคำถามเดิมของรอบนี้ด้วยชุดสำเร็จรูป (${presetList.length} ข้อ)?`
    : `ยืนยันเพิ่มคำถามชุดสำเร็จรูปต่อท้ายอีก ${presetList.length} ข้อ?`;
  if (!confirm(msg)) return;

  try {
    if (isReplace) {
      const { error: delErr } = await db.from('questions').delete().eq('session_id', sessId);
      if (delErr) throw delErr;
    }

    const existingCount = isReplace ? 0 : (dashboardCache?.questions?.length || 0);
    const rows = presetList.map((item, idx) => ({
      session_id: sessId,
      sort_order: existingCount + idx + 1,
      title: `${existingCount + idx + 1}. ${item.title}`,
      badge_title: item.badge_title,
      is_active: true
    }));

    const { error: insErr } = await db.from('questions').insert(rows);
    if (insErr) throw insErr;

    showToast(isReplace ? 'แทนที่ชุดคำถามสำเร็จรูปเรียบร้อยแล้ว' : `เพิ่มคำถามสำเร็จรูป ${rows.length} ข้อเรียบร้อยแล้ว`);
    if (typeof loadDashboard === 'function') await loadDashboard();
  } catch (err) {
    showToast('นำเข้าชุดคำถามไม่สำเร็จ: ' + err.message, true);
  }
}

function downloadChartPng() {
  const canvas = document.getElementById('votesChart');
  if (!canvas) return showToast('ไม่พบกราฟสำหรับบันทึกภาพ', true);

  try {
    const tmpCanvas = document.createElement('canvas');
    tmpCanvas.width = canvas.width;
    tmpCanvas.height = canvas.height;
    const ctx = tmpCanvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, tmpCanvas.width, tmpCanvas.height);
    ctx.drawImage(canvas, 0, 0);

    const dataUrl = tmpCanvas.toDataURL('image/png', 1.0);
    const a = document.createElement('a');
    const sessId = activeAdminSessionId || 1;
    a.href = dataUrl;
    a.download = `who-is-it-chart-session-${sessId}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    showToast('บันทึกภาพกราฟ (PNG) เรียบร้อยแล้ว');
  } catch (err) {
    showToast('บันทึกภาพกราฟไม่สำเร็จ: ' + err.message, true);
  }
}


let parsedImportQuestions = [];

function downloadQuestionTemplate() {
  try {
    const sampleRows = [
      ['ข้อความคำถาม', 'ชื่อรางวัลบนเกียรติบัตร'],
      ['ใครเอ่ยชอบช่วยเหลือเพื่อน', 'ผู้มีจิตอาสาและชอบช่วยเหลือเพื่อน'],
      ['ใครเอ่ยทำงานร่วมกับเพื่อนได้ดี', 'นักทำงานเป็นทีมดีเด่น'],
      ['ใครเอ่ยตรงต่อเวลาเสมอ', 'ผู้มีวินัยและตรงต่อเวลา'],
      ['ใครเอ่ยพูดจาสุภาพเรียบร้อย', 'ผู้มีมารยาทและวาจาสุภาพ'],
      ['ใครเอ่ยมีอารมณ์ขันสร้างรอยยิ้มให้เพื่อน', 'ขวัญใจอารมณ์ดีประจำห้อง']
    ];
    if (typeof XLSX !== 'undefined') {
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet(sampleRows);
      ws['!cols'] = [{ wch: 44 }, { wch: 36 }];
      XLSX.utils.book_append_sheet(wb, ws, 'ชุดคำถาม');
      XLSX.writeFile(wb, 'ตัวอย่างไฟล์นำเข้าคำถาม_ใครเอ่ย.xlsx');
    } else {
      const csv = '\uFEFF' + sampleRows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'ตัวอย่างไฟล์นำเข้าคำถาม_ใครเอ่ย.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    }
    showToast('ดาวน์โหลดไฟล์ตัวอย่างคำถามเรียบร้อยแล้ว');
  } catch (err) {
    showToast('สร้างไฟล์ตัวอย่างไม่สำเร็จ: ' + err.message, true);
  }
}

function handleQuestionFileSelect(event) {
  const file = event?.target?.files?.[0];
  if (!file) return;

  const isTxt = file.name.toLowerCase().endsWith('.txt');
  const reader = new FileReader();
  reader.onload = function (evt) {
    try {
      let rows = [];
      if (isTxt) {
        const text = String(evt.target.result || '');
        rows = text
          .split(/\r?\n/)
          .map(line => line.trim())
          .filter(Boolean)
          .map(line => {
            const parts = line.includes('|') ? line.split('|') : line.split('\t');
            return [String(parts[0] || '').trim(), String(parts[1] || '').trim()];
          });
      } else {
        const data = new Uint8Array(evt.target.result);
        const workbook = XLSX.read(data, { type: 'array' });
        const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
        rows = XLSX.utils.sheet_to_json(firstSheet, { header: 1, defval: '' });
      }

      let startIdx = 0;
      if (rows.length > 0) {
        const firstRowText = rows[0].join(' ');
        if (firstRowText.includes('ข้อความคำถาม') || firstRowText.includes('คำถาม') || firstRowText.includes('ชื่อรางวัล')) {
          startIdx = 1;
        }
      }

      parsedImportQuestions = [];
      for (let i = startIdx; i < rows.length; i++) {
        const r = rows[i];
        if (!r || r.length === 0) continue;

        let rawTitle = '';
        let rawBadge = '';
        // รองรับทั้งรูปแบบ [คำถาม, รางวัล] และ [ลำดับ, คำถาม, รางวัล]
        if (r.length >= 3 && /^\d+\.?$/.test(String(r[0] || '').trim())) {
          rawTitle = String(r[1] || '').trim();
          rawBadge = String(r[2] || '').trim();
        } else {
          rawTitle = String(r[0] || '').trim();
          rawBadge = String(r[1] || '').trim();
        }

        const cleanTitle = rawTitle.replace(/^\d+\.\s*/, '').trim();
        if (!cleanTitle) continue;
        parsedImportQuestions.push({
          title: cleanTitle,
          badge_title: rawBadge || 'ผู้ได้รับรางวัลดีเด่น'
        });
      }

      const previewBox = document.getElementById('questionImportPreviewBox');
      const countText = document.getElementById('questionImportCountText');
      const previewBody = document.getElementById('questionImportPreviewBody');

      if (!parsedImportQuestions.length) {
        if (previewBox) previewBox.classList.add('hidden');
        return showToast('ไม่พบรายการคำถามในไฟล์ที่เลือก', true);
      }

      if (countText) countText.textContent = `พบคำถามพร้อมนำเข้า ${parsedImportQuestions.length} ข้อ`;
      if (previewBody) {
        previewBody.innerHTML = parsedImportQuestions.map((q, idx) => `
          <tr>
            <td class="px-3 py-1.5 text-slate-500">${idx + 1}</td>
            <td class="px-3 py-1.5 font-medium">${escapeHtml(q.title)}</td>
            <td class="px-3 py-1.5 text-slate-600 dark:text-slate-300">${escapeHtml(q.badge_title)}</td>
          </tr>
        `).join('');
      }
      if (previewBox) previewBox.classList.remove('hidden');
    } catch (err) {
      showToast('อ่านไฟล์คำถามไม่สำเร็จ: ' + err.message, true);
    }
  };

  if (isTxt) reader.readAsText(file, 'utf-8');
  else reader.readAsArrayBuffer(file);
}

async function confirmImportQuestions() {
  if (!parsedImportQuestions.length) {
    return showToast('กรุณาเลือกไฟล์คำถามก่อนนำเข้า', true);
  }

  const btn = document.getElementById('confirmQuestionImportBtn');
  const mode = document.getElementById('questionImportMode')?.value || 'append';
  const isReplace = mode === 'replace';
  const sessId = activeAdminSessionId || 1;

  if (isReplace && !confirm(`ยืนยันแทนที่ชุดคำถามเดิมทั้งหมดของรอบนี้ด้วยคำถามใหม่ ${parsedImportQuestions.length} ข้อ?`)) {
    return;
  }

  try {
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'กำลังนำเข้าชุดคำถาม...';
    }

    if (isReplace) {
      const { error: delErr } = await db.from('questions').delete().eq('session_id', sessId);
      if (delErr) throw delErr;
    }

    const baseOrder = isReplace ? 0 : (dashboardCache?.questions?.length || 0);
    const insertRows = parsedImportQuestions.map((q, idx) => ({
      session_id: sessId,
      sort_order: baseOrder + idx + 1,
      title: `${baseOrder + idx + 1}. ${q.title}`,
      badge_title: q.badge_title || 'ผู้ได้รับรางวัลดีเด่น',
      is_active: true
    }));

    const { error: insErr } = await db.from('questions').insert(insertRows);
    if (insErr) throw insErr;

    parsedImportQuestions = [];
    const inputEl = document.getElementById('questionFileInput');
    if (inputEl) inputEl.value = '';
    document.getElementById('questionImportPreviewBox')?.classList.add('hidden');

    showToast(`นำเข้าคำถามเรียบร้อยแล้ว ${insertRows.length} ข้อ`);
    if (typeof loadDashboard === 'function') await loadDashboard();
  } catch (err) {
    showToast('นำเข้าคำถามไม่สำเร็จ: ' + err.message, true);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'ยืนยันนำเข้าชุดคำถามลงรอบนี้';
    }
  }
}


const TEACHER_SUBMIT_NOTIFY_KEY = 'who_is_it_teacher_notify_v1';

function isTeacherSubmitNotifyEnabled() {
  const saved = localStorage.getItem(TEACHER_SUBMIT_NOTIFY_KEY);
  if (saved === null) return true;
  return saved === 'true';
}

function setTeacherSubmitNotifyEnabled(enabled) {
  localStorage.setItem(TEACHER_SUBMIT_NOTIFY_KEY, enabled ? 'true' : 'false');
}

async function onTeacherNewResponseInserted(row) {
  if (!row || Number(row.session_id) !== Number(activeAdminSessionId)) return;
  if (!isTeacherSubmitNotifyEnabled()) return;

  const stName = formatFullName(row) || 'นักเรียน';
  const nick = row.nickname ? ` (${row.nickname})` : '';
  const room = row.classroom ? ` • ${row.classroom}` : '';
  const title = `มีนักเรียนส่งคำตอบใหม่${room}`;
  const body = `${stName}${nick} ส่งแบบสอบถามเรียบร้อยแล้ว`;

  showToast(`🔔 ${title}: ${stName}${nick}`);

  try {
    if (navigator.vibrate) navigator.vibrate([100, 50, 100]);
  } catch (_) {}

  if (!('Notification' in window)) return;
  if (Notification.permission === 'default') {
    try { await Notification.requestPermission(); } catch (_) {}
  }
  if (Notification.permission !== 'granted') return;

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, {
          body,
          tag: `who-is-it-resp-${row.id || Date.now()}`,
          renotify: true,
          icon: 'https://cdn-icons-png.flaticon.com/512/3407/3407022.png',
          badge: 'https://cdn-icons-png.flaticon.com/512/3407/3407022.png',
          data: { url: './admin.html' }
        });
        return;
      }
    }
    const n = new Notification(title, {
      body,
      icon: 'https://cdn-icons-png.flaticon.com/512/3407/3407022.png'
    });
    n.onclick = () => {
      window.focus();
      n.close();
    };
  } catch (_) {}
}


// ================= รูปโปรไฟล์นักเรียน (Admin) =================
let pendingAddStudentAvatarUrl = '';
let activeAvatarUploadStudentId = null;

function compressAvatarImageFile(file, size = 180, quality = 0.8) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      return reject(new Error('กรุณาเลือกไฟล์รูปภาพ'));
    }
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

async function handleAddStudentAvatarSelect(event) {
  const file = event?.target?.files?.[0];
  if (!file) return;
  try {
    pendingAddStudentAvatarUrl = await compressAvatarImageFile(file, 180, 0.8);
    const preview = document.getElementById('addStAvatarPreview');
    const ph = document.getElementById('addStAvatarPh');
    const clearBtn = document.getElementById('clearAddStAvatarBtn');
    if (preview) { preview.src = pendingAddStudentAvatarUrl; preview.classList.remove('hidden'); }
    if (ph) ph.classList.add('hidden');
    if (clearBtn) clearBtn.classList.remove('hidden');
  } catch (err) {
    showToast('อัปโหลดรูปไม่สำเร็จ: ' + err.message, true);
  }
}

function clearAddStudentAvatar() {
  pendingAddStudentAvatarUrl = '';
  const preview = document.getElementById('addStAvatarPreview');
  const ph = document.getElementById('addStAvatarPh');
  const clearBtn = document.getElementById('clearAddStAvatarBtn');
  const inp = document.getElementById('addStAvatarInput');
  if (preview) { preview.src = ''; preview.classList.add('hidden'); }
  if (ph) ph.classList.remove('hidden');
  if (clearBtn) clearBtn.classList.add('hidden');
  if (inp) inp.value = '';
}

function triggerAdminStudentAvatarUpload(studentId) {
  activeAvatarUploadStudentId = studentId;
  const inp = document.getElementById('adminRowAvatarFileInput');
  if (inp) {
    inp.value = '';
    inp.click();
  }
}

async function handleAdminRowAvatarUpload(event) {
  const file = event?.target?.files?.[0];
  const stId = activeAvatarUploadStudentId;
  if (!file || !stId) return;
  try {
    const dataUrl = typeof uploadAvatarToStorageOrDataUrl === 'function' ? await uploadAvatarToStorageOrDataUrl(file, 'students', stId, 240, 0.82) : await compressAvatarImageFile(file, 180, 0.8);
    const prevSt = (dashboardCache?.allStudents || dashboardCache?.students || []).find(s => s.id === stId);
    const { error } = await db.from('students').update({ avatar_url: dataUrl }).eq('id', stId);
    if (error) throw error;
    const synced = await syncStudentEditToMaster(prevSt, 'avatar_url', dataUrl);
    showToast(synced ? 'อัปเดตรูปโปรไฟล์และซิงค์คลังกลางแล้ว' : 'อัปเดตรูปโปรไฟล์นักเรียนเรียบร้อยแล้ว');
    loadDashboard();
  } catch (err) {
    showToast('อัปเดตรูปไม่สำเร็จ: ' + err.message, true);
  } finally {
    activeAvatarUploadStudentId = null;
    if (event?.target) event.target.value = '';
  }
}

async function removeAdminStudentAvatar(studentId) {
  if (!confirm('ยืนยันการลบรูปโปรไฟล์ของนักเรียนคนนี้?')) return;
  const prevSt = (dashboardCache?.allStudents || dashboardCache?.students || []).find(s => s.id === studentId);
  const { error } = await db.from('students').update({ avatar_url: '' }).eq('id', studentId);
  if (error) return showToast('ลบรูปไม่สำเร็จ: ' + error.message, true);
  await syncStudentEditToMaster(prevSt, 'avatar_url', '');
  showToast('ลบรูปโปรไฟล์เรียบร้อยแล้ว');
  loadDashboard();
}


// ================= คลังรายชื่อกลางของโรงเรียน (Master Roster) =================
let masterRosterCache = [];
let parsedMasterStudents = [];
let activeMasterRoomFilter = 'ALL';

async function loadMasterRoster() {
  const metaEl = document.getElementById('masterPullMetaText');
  try {
    const allRows = [];
    const pageSize = 1000;
    let from = 0;

    while (true) {
      const { data, error } = await db
        .from('school_students')
        .select('*')
        .order('id', { ascending: true })
        .range(from, from + pageSize - 1);

      if (error) {
        if (metaEl) {
          metaEl.textContent = 'ยังไม่ได้สร้างตารางคลังกลาง (school_students) ใน Supabase กรุณารัน SQL อัปเดตก่อนใช้งาน';
        }
        masterRosterCache = [];
        renderMasterPullOptions();
        renderMasterRosterTable();
        return;
      }

      if (data && data.length > 0) {
        allRows.push(...data);
      }
      if (!data || data.length < pageSize) break;
      from += pageSize;
    }

    masterRosterCache = allRows;
    renderMasterPullOptions();
    renderMasterRosterTable();
  } catch (err) {
    if (metaEl) metaEl.textContent = 'โหลดคลังรายชื่อกลางไม่สำเร็จ: ' + err.message;
  }
}

function isAllowedMasterPullRoom(roomName) {
  const normalized = String(roomName || '').trim().replace(/\s+/g, '');
  return /^(ม\.?[1-6]|ปวช\.?[1-3])(\/|$)/i.test(normalized);
}

function renderMasterPullOptions() {
  const metaEl = document.getElementById('masterPullMetaText');
  const sel = document.getElementById('masterPullRoomSelect');
  const isSuper = canPullAllMasterRooms();
  const roomCounts = {};
  masterRosterCache.forEach(s => {
    const r = (s.classroom || 'ทั่วไป').trim();
    if (!isSuper && !isAllowedMasterPullRoom(r)) return;
    roomCounts[r] = (roomCounts[r] || 0) + 1;
  });
  const rooms = Object.keys(roomCounts).sort(compareClassrooms);
  const allowedTotal = rooms.reduce((sum, r) => sum + roomCounts[r], 0);

  if (metaEl) {
    if (masterRosterCache.length === 0) {
      metaEl.textContent = 'ยังไม่มีรายชื่อในคลังกลาง (ให้ผู้ดูแลระบบสูงสุดอัปโหลดไฟล์รายชื่อในแท็บ "คลังรายชื่อกลาง" ก่อน)';
    } else if (rooms.length === 0) {
      metaEl.textContent = 'ไม่พบห้องเรียนระดับ ม.ต้น - ปวช. ในคลังกลาง';
    } else if (isSuper) {
      metaEl.textContent = `ผู้ดูแลระบบสูงสุด: เลือกดึงได้ทั้งแบบรายห้องหรือทั้งหมดทุกห้องในทีเดียว (${rooms.length} ห้องเรียน • ${allowedTotal} คน)`;
    } else {
      metaEl.textContent = `เลือกดึงได้เฉพาะรายห้อง (ม.ต้น - ปวช.): พร้อมใช้งาน ${rooms.length} ห้องเรียน (${allowedTotal} คน)`;
    }
  }

  if (sel) {
    const prevVal = sel.value || '';
    const allOptHtml = (isSuper && allowedTotal > 0)
      ? `<option value="ALL">🌟 ดึงนักเรียนทั้งหมดทุกห้อง (${allowedTotal} คน) [Super Admin]</option>`
      : '';
    sel.innerHTML = `<option value="">-- กรุณาเลือกห้องเรียน${isSuper ? ' หรือทั้งหมดทุกห้อง' : ' (ม.ต้น - ปวช.)'}</option>` +
      allOptHtml +
      rooms.map(r => `<option value="${escapeHtml(r)}">ห้อง ${escapeHtml(r)} (${roomCounts[r]} คน)</option>`).join('');
    sel.value = (prevVal === 'ALL' && isSuper) || rooms.includes(prevVal) ? prevVal : '';
  }
}

async function pullFromMasterRosterToSession() {
  if (!masterRosterCache.length) {
    return showToast('ยังไม่มีรายชื่อในคลังกลาง กรุณาให้ผู้ดูแลระบบสูงสุดอัปโหลดไฟล์ก่อน', true);
  }
  const isSuper = canPullAllMasterRooms();
  const room = (document.getElementById('masterPullRoomSelect')?.value || '').trim();
  const mode = document.getElementById('masterPullModeSelect')?.value || 'append';
  const btn = document.getElementById('pullMasterRosterBtn');

  if (!room) {
    return showToast('กรุณาเลือกห้องเรียนที่ต้องการดึงรายชื่อ', true);
  }
  if (room === 'ALL' && !isSuper) {
    return showToast('กรุณาเลือกห้องเรียนที่ต้องการดึงรายชื่อ (ไม่อนุญาตให้ดึงทุกห้องในคลังกลางพร้อมกัน)', true);
  }
  if (room !== 'ALL' && !isSuper && !isAllowedMasterPullRoom(room)) {
    return showToast('อนุญาตให้ดึงเฉพาะห้องเรียนระดับ ม.ต้น - ปวช. เท่านั้น', true);
  }

  const sourceList = room === 'ALL'
    ? masterRosterCache
    : masterRosterCache.filter(s => (s.classroom || 'ทั่วไป').trim() === room);

  if (!sourceList.length) {
    return showToast('ไม่พบรายชื่อนักเรียนในห้องที่เลือก', true);
  }

  if (mode === 'replace') {
    const msg = room === 'ALL'
      ? `⚠️ ยืนยันแทนที่รายชื่อเดิมทั้งหมดในรอบนี้ด้วยนักเรียนทั้งหมดทุกห้องจากคลังกลาง (${sourceList.length} คน)?`
      : `ยืนยันแทนที่รายชื่อเดิมทั้งหมดในรอบนี้ด้วยรายชื่อห้อง ${room} จากคลังกลาง (${sourceList.length} คน)?`;
    if (!confirm(msg)) return;
  } else if (room === 'ALL') {
    if (!confirm(`ยืนยันดึงรายชื่อนักเรียนทั้งหมดทุกห้องจากคลังกลาง (${sourceList.length} คน) เข้ารอบนี้?`)) return;
  }

  try {
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'กำลังดึงรายชื่อ...';
    }

    if (mode === 'replace') {
      const { error: delErr } = await db.from('students').delete().eq('session_id', activeAdminSessionId);
      if (delErr) throw delErr;
    }

    // กรองชื่อซ้ำในชุดข้อมูลเดียวกันก่อนส่ง (ป้องกัน error onConflict ซ้ำภายใน batch)
    const dedupMap = new Map();
    sourceList.forEach(s => {
      const cls = (s.classroom || 'ทั่วไป').trim();
      const fn = (s.full_name || '').trim();
      if (!fn) return;
      const key = `${cls}::${fn}`;
      if (!dedupMap.has(key)) {
        dedupMap.set(key, {
          session_id: activeAdminSessionId,
          master_student_id: s.id,
          classroom: cls,
          no: String(s.no || ''),
          student_code: String(s.student_code || ''),
          prefix: s.prefix || '',
          full_name: fn,
          nickname: s.nickname || '',
          avatar_url: s.avatar_url || '',
          pin: String(s.default_pin || '').trim() || String(Math.floor(100000 + Math.random() * 900000))
        });
      }
    });
    const payload = Array.from(dedupMap.values());

    // แบ่งส่งทีละ 250 คน เพื่อให้ดึงนักเรียนพันกว่าคนได้ลื่นไม่ติด timeout
    const chunkSize = 250;
    for (let i = 0; i < payload.length; i += chunkSize) {
      const chunk = payload.slice(i, i + chunkSize);
      if (btn && payload.length > chunkSize) {
        btn.textContent = `กำลังดึงรายชื่อ... (${Math.min(i + chunk.length, payload.length)}/${payload.length})`;
      }
      const { error: upErr } = await db
        .from('students')
        .upsert(chunk, { onConflict: 'session_id,classroom,full_name', ignoreDuplicates: mode === 'append' });
      if (upErr) throw upErr;
    }

    // กรณีเลือกโหมด 'append' (เพิ่มเฉพาะคนที่ยังไม่มี) ให้ช่วยเติมรหัสนักเรียน/ชื่อเล่นที่ยังว่างอยู่ของคนเดิมในรอบนี้จากคลังกลางด้วย
    if (mode === 'append' && Array.isArray(dashboardCache?.allStudents) && dashboardCache.allStudents.length > 0) {
      const existingMap = new Map();
      dashboardCache.allStudents.forEach(st => {
        const key = `${String(st.classroom || '').trim()}::${String(st.full_name || '').trim()}`;
        existingMap.set(key, st);
      });
      const backfillTasks = [];
      payload.forEach(p => {
        const key = `${p.classroom}::${p.full_name}`;
        const cur = existingMap.get(key);
        if (!cur) return;
        const patch = {};
        if (!String(cur.student_code || '').trim() && String(p.student_code || '').trim()) {
          patch.student_code = p.student_code;
        }
        if (!cur.master_student_id && p.master_student_id) {
          patch.master_student_id = p.master_student_id;
        }
        if (!String(cur.nickname || '').trim() && String(p.nickname || '').trim()) {
          patch.nickname = p.nickname;
        }
        if (!String(cur.avatar_url || '').trim() && String(p.avatar_url || '').trim()) {
          patch.avatar_url = p.avatar_url;
        }
        if (Object.keys(patch).length > 0) {
          backfillTasks.push(db.from('students').update(patch).eq('id', cur.id));
        }
      });
      for (let i = 0; i < backfillTasks.length; i += 25) {
        await Promise.all(backfillTasks.slice(i, i + 25));
      }
    }

    showToast(`ดึงรายชื่อจากคลังกลางเข้ารอบนี้เรียบร้อย (${payload.length} คน)`);
    await loadDashboard();
  } catch (err) {
    showToast('ดึงรายชื่อไม่สำเร็จ: ' + err.message, true);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '📥 ดึงรายชื่อเข้ารอบนี้';
    }
  }
}

function handleMasterFileSelect(e) {
  if (!canManageMasterRoster()) {
    return showToast('เฉพาะผู้ดูแลระบบประจำหรือผู้ดูแลระบบสูงสุดเท่านั้นที่อัปโหลดไฟล์เข้าคลังกลางได้', true);
  }
  const file = e?.target?.files?.[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = function (evt) {
    try {
      const data = new Uint8Array(evt.target.result);
      const workbook = XLSX.read(data, { type: 'array' });
      const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(firstSheet, { header: 1, defval: '' });

      let startIdx = 0;
      const headerRow = rows.length > 0 ? rows[0].map(c => String(c || '').trim()) : [];
      const headerText = headerRow.join(' ');
      if (rows.length > 0 && (headerText.includes('ชื่อ') || headerText.includes('เลขที่') || headerText.includes('รหัสนักเรียน') || headerText.toLowerCase().includes('student'))) {
        startIdx = 1;
      }

      const findColIdx = (patterns) => headerRow.findIndex(h => patterns.some(p => p.test(h)));
      const idxClass = startIdx ? findColIdx([/ชั้น|ห้อง|ทับ|class/i]) : -1;
      const idxNo = startIdx ? findColIdx([/เลขที่|^no$/i]) : -1;
      const idxCode = startIdx ? findColIdx([/รหัสนักเรียน|รหัสประจำตัว|เลขประจำตัว|student[_\s-]?id|student[_\s-]?code/i]) : -1;
      const idxPrefix = startIdx ? findColIdx([/คำนำหน้า|prefix/i]) : -1;
      const idxName = startIdx ? findColIdx([/ชื่อ-?นามสกุล|ชื่อจริง|full[_\s-]?name/i]) : -1;
      const idxNick = startIdx ? findColIdx([/ชื่อเล่น|nickname/i]) : -1;
      const idxPin = startIdx ? findColIdx([/pin|รหัสผ่าน|รหัสเข้า/i]) : -1;
      const useHeaderMapping = startIdx === 1 && idxName !== -1;

      const hasPrefixCol = headerText.includes('คำนำหน้า');
      const hasCodeCol = /รหัสนักเรียน|รหัสประจำตัว|เลขประจำตัว|student[_\s-]?(id|code)/i.test(headerText);
      parsedMasterStudents = [];

      for (let i = startIdx; i < rows.length; i++) {
        const r = rows[i];
        if (!r || r.length === 0) continue;
        let classroom = 'ม.1/1', no = '', student_code = '', prefix = '', rawName = '', nickname = '', default_pin = '';
        if (useHeaderMapping) {
          classroom = idxClass !== -1 ? String(r[idxClass] || 'ม.1/1').trim() : 'ม.1/1';
          no = idxNo !== -1 ? String(r[idxNo] || '').trim() : '';
          student_code = idxCode !== -1 ? String(r[idxCode] || '').trim() : '';
          prefix = idxPrefix !== -1 ? String(r[idxPrefix] || '').trim() : '';
          rawName = String(r[idxName] || '').trim();
          nickname = idxNick !== -1 ? String(r[idxNick] || '').trim() : '';
          default_pin = idxPin !== -1 ? String(r[idxPin] || '').trim() : '';
        } else if (r.length >= 7 || (hasCodeCol && hasPrefixCol)) {
          classroom = String(r[0] || 'ม.1/1').trim();
          no = String(r[1] || '').trim();
          student_code = String(r[2] || '').trim();
          prefix = String(r[3] || '').trim();
          rawName = String(r[4] || '').trim();
          nickname = String(r[5] || '').trim();
          default_pin = String(r[6] || '').trim();
        } else if (hasCodeCol && !hasPrefixCol) {
          classroom = String(r[0] || 'ม.1/1').trim();
          no = String(r[1] || '').trim();
          student_code = String(r[2] || '').trim();
          rawName = String(r[3] || '').trim();
          nickname = String(r[4] || '').trim();
          default_pin = String(r[5] || '').trim();
        } else if (hasPrefixCol || r.length >= 6) {
          classroom = String(r[0] || 'ม.1/1').trim();
          no = String(r[1] || '').trim();
          prefix = String(r[2] || '').trim();
          rawName = String(r[3] || '').trim();
          nickname = String(r[4] || '').trim();
          default_pin = String(r[5] || '').trim();
        } else if (r.length >= 4 && isNaN(Number(r[0]))) {
          classroom = String(r[0] || 'ม.1/1').trim();
          no = String(r[1] || '').trim();
          rawName = String(r[2] || '').trim();
          nickname = String(r[3] || '').trim();
          default_pin = String(r[4] || '').trim();
        } else {
          no = String(r[0] || '').trim();
          rawName = String(r[1] || '').trim();
          nickname = String(r[2] || '').trim();
          default_pin = String(r[3] || '').trim();
        }

        const split = splitPrefixFromName(rawName);
        if (!prefix && split.prefix) prefix = split.prefix;
        const full_name = split.full_name;
        if (!no) {
          const roomCount = parsedMasterStudents.filter(x => x.classroom === classroom).length;
          no = String(roomCount + 1);
        }
        if (!default_pin) default_pin = String(Math.floor(100000 + Math.random() * 900000));
        if (full_name) {
          parsedMasterStudents.push({ classroom, no, student_code, prefix, full_name, nickname, default_pin });
        }
      }

      if (!parsedMasterStudents.length) {
        return showToast('ไม่พบรายชื่อในไฟล์ที่เลือก', true);
      }

      document.getElementById('masterImportCountText').textContent = `พบรายชื่อพร้อมนำเข้าคลังกลาง ${parsedMasterStudents.length} คน`;
      document.getElementById('masterImportPreviewBody').innerHTML = parsedMasterStudents
        .slice(0, 60)
        .map(s => `
          <tr>
            <td class="px-3 py-1.5">${escapeHtml(s.classroom)}</td>
            <td class="px-3 py-1.5 text-slate-500">${escapeHtml(s.no || '-')}</td>
            <td class="px-3 py-1.5 font-mono text-slate-600 dark:text-slate-300">${escapeHtml(s.student_code || '-')}</td>
            <td class="px-3 py-1.5 text-slate-500">${escapeHtml(s.prefix || '-')}</td>
            <td class="px-3 py-1.5 font-medium">${escapeHtml(s.full_name)}</td>
            <td class="px-3 py-1.5">${escapeHtml(s.nickname || '-')}</td>
            <td class="px-3 py-1.5 font-mono text-emerald-600">${escapeHtml(s.default_pin)}</td>
          </tr>
        `).join('');
      document.getElementById('masterImportPreviewBox').classList.remove('hidden');
    } catch (err) {
      showToast('อ่านไฟล์คลังกลางไม่สำเร็จ: ' + err.message, true);
    }
  };
  reader.readAsArrayBuffer(file);
}

async function confirmImportMasterRoster() {
  if (!canManageMasterRoster()) {
    return showToast('เฉพาะผู้ดูแลระบบประจำหรือผู้ดูแลระบบสูงสุดเท่านั้นที่นำเข้าคลังกลางได้', true);
  }
  if (!parsedMasterStudents.length) return showToast('กรุณาเลือกไฟล์ก่อน', true);

  const mode = document.getElementById('masterImportMode')?.value || 'upsert';
  const btn = document.getElementById('confirmMasterImportBtn');
  if (mode === 'replace' && !confirm('ยืนยันล้างรายชื่อในคลังกลางเดิมทั้งหมดแล้วนำเข้าใหม่?')) return;

  try {
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'กำลังบันทึกเข้าคลังกลาง...';
    }

    if (mode === 'replace') {
      const { error: delErr } = await db.from('school_students').delete().neq('id', 0);
      if (delErr) throw delErr;
    }

    const uniqMap = new Map();
    parsedMasterStudents.forEach(s => {
      uniqMap.set(`${s.classroom}__${s.full_name}`, { ...s, updated_at: new Date().toISOString() });
    });
    const dedupRows = Array.from(uniqMap.values());

    const { error: upErr } = await db
      .from('school_students')
      .upsert(dedupRows, { onConflict: 'classroom,full_name' });
    if (upErr) throw upErr;

    parsedMasterStudents = [];
    const inp = document.getElementById('masterFileInput');
    if (inp) inp.value = '';
    document.getElementById('masterImportPreviewBox')?.classList.add('hidden');
    showToast(`นำเข้ารายชื่อลงคลังกลางเรียบร้อย (${dedupRows.length} คน)`);
    await loadMasterRoster();
  } catch (err) {
    showToast('นำเข้าคลังกลางไม่สำเร็จ: ' + err.message, true);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'ยืนยันนำเข้ารายชื่อลงคลังกลาง';
    }
  }
}

async function addSingleMasterStudent() {
  if (!canManageMasterRoster()) {
    return showToast('เฉพาะผู้ดูแลระบบประจำหรือผู้ดูแลระบบสูงสุดเท่านั้นที่เพิ่มรายชื่อในคลังกลางได้', true);
  }
  const classroom = (document.getElementById('masterAddClass')?.value || 'ม.1/1').trim() || 'ทั่วไป';
  let no = (document.getElementById('masterAddNo')?.value || '').trim();
  const student_code = (document.getElementById('masterAddCode')?.value || '').trim();
  let prefix = (document.getElementById('masterAddPrefix')?.value || '').trim();
  const rawName = (document.getElementById('masterAddName')?.value || '').trim();
  const nickname = (document.getElementById('masterAddNick')?.value || '').trim();
  const default_pin = (document.getElementById('masterAddPin')?.value || '').trim() || String(Math.floor(100000 + Math.random() * 900000));

  if (!rawName) return showToast('กรุณากรอกชื่อ-นามสกุล', true);
  const split = splitPrefixFromName(rawName);
  if (!prefix && split.prefix) prefix = split.prefix;
  const full_name = split.full_name;

  if (!no) {
    const sameRoom = masterRosterCache.filter(s => (s.classroom || 'ทั่วไป') === classroom);
    const maxNo = sameRoom.reduce((m, s) => Math.max(m, parseInt(s.no, 10) || 0), 0);
    no = String(maxNo + 1);
  }

  const { error } = await db.from('school_students').insert([{
    classroom, no, student_code, prefix, full_name, nickname, default_pin
  }]);
  if (error) return showToast('เพิ่มลงคลังกลางไม่สำเร็จ: ' + error.message, true);

  ['masterAddNo', 'masterAddCode', 'masterAddPrefix', 'masterAddName', 'masterAddNick', 'masterAddPin'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  showToast('เพิ่มรายชื่อลงคลังกลางเรียบร้อยแล้ว');
  await loadMasterRoster();
}

async function updateMasterStudentField(id, field, value) {
  const cleanVal = String(value || '').trim();
  if (field === 'full_name' && !cleanVal) {
    showToast('ชื่อ-นามสกุลห้ามเว้นว่าง', true);
    renderMasterRosterTable();
    return;
  }
  const finalVal = (field === 'classroom' && !cleanVal) ? 'ทั่วไป' : cleanVal;
  const { error } = await db
    .from('school_students')
    .update({ [field]: finalVal, updated_at: new Date().toISOString() })
    .eq('id', id);
  if (error) {
    showToast('แก้ไขข้อมูลในคลังกลางไม่สำเร็จ: ' + error.message, true);
    renderMasterRosterTable();
    return;
  }
  const cached = masterRosterCache.find(s => s.id === id);
  if (cached) cached[field] = finalVal;
  renderMasterPullOptions();
  showToast('บันทึกข้อมูลในคลังกลางแล้ว');
}

async function deleteMasterStudent(id) {
  if (!canManageMasterRoster()) return;
  if (!confirm('ยืนยันลบรายชื่อนี้ออกจากคลังกลาง?')) return;
  const { error } = await db.from('school_students').delete().eq('id', id);
  if (error) return showToast('ลบไม่สำเร็จ: ' + error.message, true);
  showToast('ลบรายชื่อออกจากคลังกลางแล้ว');
  await loadMasterRoster();
}

async function clearMasterRosterAll() {
  if (!canManageMasterRoster()) return;
  if (!confirm('ยืนยันล้างรายชื่อทั้งหมดในคลังกลางของโรงเรียน? (รายชื่อที่ดึงไปอยู่ในแต่ละรอบแล้วจะยังคงอยู่)')) return;
  const { error } = await db.from('school_students').delete().neq('id', 0);
  if (error) return showToast('ล้างคลังกลางไม่สำเร็จ: ' + error.message, true);
  logAdminAudit('clear_master_roster', 'ล้างคลังรายชื่อกลางของโรงเรียนทั้งหมด', null);
    showToast('ล้างคลังรายชื่อกลางเรียบร้อยแล้ว');
  await loadMasterRoster();
}

function setMasterRoomFilter(room) {
  activeMasterRoomFilter = room;
  renderMasterRosterTable();
}

function renderMasterRosterTable() {
  const tbody = document.getElementById('masterRosterBody');
  const countEl = document.getElementById('masterTotalCount');
  const pillsWrap = document.getElementById('masterRoomPillsWrap');
  if (!tbody) return;

  const roomCounts = {};
  masterRosterCache.forEach(s => {
    const r = (s.classroom || 'ทั่วไป').trim();
    roomCounts[r] = (roomCounts[r] || 0) + 1;
  });
  const rooms = Object.keys(roomCounts).sort(compareClassrooms);

  if (pillsWrap) {
    const pillBtn = (val, label) => {
      const active = activeMasterRoomFilter === val;
      return `<button type="button" onclick="setMasterRoomFilter('${escapeJs(val)}')"
        class="text-[11px] font-semibold px-2.5 py-1 rounded-full border transition ${active ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-600 hover:bg-slate-100'}">${escapeHtml(label)}</button>`;
    };
    pillsWrap.innerHTML = pillBtn('ALL', `ทั้งหมด (${masterRosterCache.length})`) +
      rooms.map(r => pillBtn(r, `${r} (${roomCounts[r]})`)).join('');
  }

  const kw = (document.getElementById('masterSearchInput')?.value || '').trim().toLowerCase();
  const filtered = masterRosterCache
    .filter(s => activeMasterRoomFilter === 'ALL' || (s.classroom || 'ทั่วไป').trim() === activeMasterRoomFilter)
    .filter(s => !kw || `${s.classroom || ''} ${s.no || ''} ${s.student_code || ''} ${s.prefix || ''} ${s.full_name || ''} ${s.nickname || ''}`.toLowerCase().includes(kw))
    .sort((a, b) => {
      const rA = a.classroom || 'ทั่วไป';
      const rB = b.classroom || 'ทั่วไป';
      if (rA !== rB) return compareClassrooms(rA, rB);
      return (parseInt(a.no, 10) || 9999) - (parseInt(b.no, 10) || 9999);
    });

  if (countEl) countEl.textContent = filtered.length;

  if (!filtered.length) {
    tbody.innerHTML = '<tr><td colspan="9" class="px-4 py-6 text-center text-slate-400">ยังไม่มีรายชื่อในคลังกลาง</td></tr>';
    return;
  }

  const pagedMaster = typeof paginateArrayAndRenderBar === 'function'
    ? paginateArrayAndRenderBar(filtered, 'master', 'masterPaginationBar', () => renderMasterRosterTable())
    : filtered;
  tbody.innerHTML = pagedMaster.map(s => `
    <tr class="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
      <td class="px-3 py-2 text-center">
        <button type="button" onclick="${s.avatar_url ? `openAvatarPreviewModal('${escapeJs(s.avatar_url)}', '${escapeJs(formatFullName(s))}', ${s.id}, 'master')` : `triggerAdminMasterAvatarUpload(${s.id})`}" title="${s.avatar_url ? 'คลิกเพื่อดูรูปขนาดใหญ่ / เปลี่ยนรูป' : 'คลิกเพื่ออัปโหลดรูปโปรไฟล์'}"
          class="relative w-8 h-8 rounded-full border border-slate-300 dark:border-slate-600 bg-slate-100 dark:bg-slate-800 overflow-hidden inline-flex items-center justify-center hover:ring-2 hover:ring-emerald-500 transition shrink-0 cursor-pointer">
          ${s.avatar_url
            ? `<img src="${escapeHtml(s.avatar_url)}" alt="${escapeHtml(s.full_name || '')}" class="w-full h-full object-cover" />`
            : `<span class="text-[11px] font-bold text-slate-500 dark:text-slate-400">${escapeHtml((s.nickname || s.full_name || '?').trim().charAt(0))}</span>`}
        </button>
      </td>
      <td class="px-3 py-2">
        <input type="text" value="${escapeHtml(s.classroom || '')}" onchange="updateMasterStudentField(${s.id}, 'classroom', this.value)"
          class="w-20 rounded border border-slate-300 dark:border-slate-600 px-1.5 py-1 text-xs bg-white dark:bg-slate-800" />
      </td>
      <td class="px-3 py-2">
        <input type="text" value="${escapeHtml(s.no || '')}" onchange="updateMasterStudentField(${s.id}, 'no', this.value)"
          class="w-14 text-center rounded border border-slate-300 dark:border-slate-600 px-1.5 py-1 text-xs bg-white dark:bg-slate-800" />
      </td>
      <td class="px-3 py-2">
        <input type="text" value="${escapeHtml(s.student_code || '')}" onchange="updateMasterStudentField(${s.id}, 'student_code', this.value)"
          class="w-24 font-mono rounded border border-slate-300 dark:border-slate-600 px-1.5 py-1 text-xs bg-white dark:bg-slate-800" />
      </td>
      <td class="px-3 py-2">
        <input type="text" value="${escapeHtml(s.prefix || '')}" onchange="updateMasterStudentField(${s.id}, 'prefix', this.value)"
          class="w-16 rounded border border-slate-300 dark:border-slate-600 px-1.5 py-1 text-xs bg-white dark:bg-slate-800" />
      </td>
      <td class="px-3 py-2">
        <input type="text" value="${escapeHtml(s.full_name || '')}" onchange="updateMasterStudentField(${s.id}, 'full_name', this.value)"
          class="w-40 font-medium rounded border border-slate-300 dark:border-slate-600 px-1.5 py-1 text-xs bg-white dark:bg-slate-800" />
      </td>
      <td class="px-3 py-2">
        <input type="text" value="${escapeHtml(s.nickname || '')}" onchange="updateMasterStudentField(${s.id}, 'nickname', this.value)"
          class="w-24 rounded border border-slate-300 dark:border-slate-600 px-1.5 py-1 text-xs bg-white dark:bg-slate-800" />
      </td>
      <td class="px-3 py-2">
        <input type="text" value="${escapeHtml(s.default_pin || '')}" onchange="updateMasterStudentField(${s.id}, 'default_pin', this.value)"
          class="w-20 font-mono text-center rounded border border-slate-300 dark:border-slate-600 px-1.5 py-1 text-xs bg-white dark:bg-slate-800" />
      </td>
      <td class="px-3 py-2 text-right">
        <button type="button" onclick="deleteMasterStudent(${s.id})" class="text-rose-600 hover:underline text-xs">ลบ</button>
      </td>
    </tr>
  `).join('');
}

function exportMasterRosterExcel() {
  if (!masterRosterCache.length) return showToast('ยังไม่มีข้อมูลในคลังกลาง', true);
  const headers = ['ชั้น/ทับ', 'เลขที่', 'รหัสนักเรียน', 'คำนำหน้า', 'ชื่อ-นามสกุล', 'ชื่อเล่น', 'รหัส PIN'];
  const rows = masterRosterCache.map(s => [
    s.classroom || '', s.no || '', s.student_code || '', s.prefix || '', s.full_name || '', s.nickname || '', s.default_pin || ''
  ]);
  const ws = XLSX.utils.aoa_to_sheet([headers].concat(rows));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'คลังรายชื่อกลาง');
  XLSX.writeFile(wb, 'คลังรายชื่อกลางโรงเรียน_ใครเอ่ย.xlsx');
  showToast('ส่งออกไฟล์คลังรายชื่อกลางเรียบร้อยแล้ว');
}


// ================= กล่องข้อความติดต่อผู้พัฒนา (v61) =================
let devMessagesCache = [];
let devMsgCurrentFilter = 'all';

function openContactDevModal() {
  const contactEl = document.getElementById('devMsgContact');
  if (currentAdminUser?.email && contactEl && !contactEl.value) {
    contactEl.value = currentAdminUser.email;
  }
  document.getElementById('contactDevModal')?.classList.remove('hidden');
}

function closeContactDevModal() {
  document.getElementById('contactDevModal')?.classList.add('hidden');
}

async function submitContactDevMessage(pageSource = 'admin') {
  const role = document.getElementById('devMsgRole')?.value || 'ครู';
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
    showToast('ส่งข้อความถึงผู้พัฒนาเรียบร้อยแล้ว!');
    if (currentAdminRole === 'super_admin') loadDevMessages();
  } catch (err) {
    showToast('ส่งข้อความไม่สำเร็จ: ' + (err.message || err), true);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'ส่งข้อความถึงผู้พัฒนา'; }
  }
}

async function loadDevMessages() {
  if (currentAdminRole !== 'super_admin') return;
  try {
    const { data, error } = await db
      .from('developer_messages')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200);
    if (error) {
      const box = document.getElementById('devMsgsList');
      if (box) box.innerHTML = '<div class="text-center text-xs text-amber-600 py-6">ยังไม่ได้สร้างตาราง developer_messages ใน Supabase (กรุณารัน SQL อัปเดตก่อนใช้งาน)</div>';
      return;
    }
    devMessagesCache = data || [];
    updateDevMsgsBadge();
    renderDevMessages();
  } catch (_) {}
}

function updateDevMsgsBadge() {
  const badge = document.getElementById('devMsgsUnreadBadge');
  if (!badge) return;
  const unread = devMessagesCache.filter(m => (m.status || 'unread') === 'unread').length;
  if (unread > 0) {
    badge.textContent = unread > 99 ? '99+' : String(unread);
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }
}

function setDevMsgFilter(filter) {
  devMsgCurrentFilter = filter;
  ['all', 'unread', 'read', 'resolved'].forEach(f => {
    const btn = document.getElementById('devMsgFilter_' + f);
    if (!btn) return;
    btn.className = f === filter
      ? 'px-3 py-1.5 rounded-full bg-indigo-600 text-white font-semibold'
      : 'px-3 py-1.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-semibold';
  });
  renderDevMessages();
}

function renderDevMessages() {
  const box = document.getElementById('devMsgsList');
  if (!box) return;
  const list = devMsgCurrentFilter === 'all'
    ? devMessagesCache
    : devMessagesCache.filter(m => (m.status || 'unread') === devMsgCurrentFilter);

  if (!list.length) {
    box.innerHTML = '<div class="text-center text-xs text-slate-400 py-8">ไม่มีข้อความในหมวดหมู่นี้</div>';
    return;
  }

  const statusMeta = {
    unread: { label: 'ยังไม่อ่าน', cls: 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300' },
    read: { label: 'อ่านแล้ว', cls: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300' },
    resolved: { label: 'แก้ไขแล้ว', cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300' }
  };

  box.innerHTML = list.map(m => {
    const st = statusMeta[m.status || 'unread'] || statusMeta.unread;
    const dt = m.created_at ? new Date(m.created_at).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' }) : '';
    const isUnread = (m.status || 'unread') === 'unread';
    return `
      <div class="p-3.5 rounded-xl border ${isUnread ? 'border-rose-300 dark:border-rose-700 bg-rose-50/40 dark:bg-rose-900/10' : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/40'} space-y-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-1.5 text-xs">
            <span class="px-2 py-0.5 rounded-full font-bold ${st.cls}">${st.label}</span>
            <span class="px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300 font-semibold">${escapeHtml(m.sender_role || 'นักเรียน')}</span>
            <span class="font-bold text-slate-800 dark:text-slate-100">${escapeHtml(m.sender_name || '-')}</span>
            ${m.classroom ? `<span class="text-slate-500">(${escapeHtml(m.classroom)})</span>` : ''}
          </div>
          <span class="text-[11px] text-slate-400">${escapeHtml(dt)}</span>
        </div>
        <div class="text-xs font-semibold text-amber-700 dark:text-amber-300">หัวข้อ: ${escapeHtml(m.topic || '-')}</div>
        <div class="text-xs text-slate-700 dark:text-slate-200 whitespace-pre-wrap bg-slate-50 dark:bg-slate-800/60 rounded-lg p-2.5 border border-slate-200/70 dark:border-slate-700/70">${escapeHtml(m.message || '')}</div>
        ${m.contact_info ? `<div class="text-[11px] text-slate-500">📞 ช่องทางติดต่อกลับ: <span class="font-semibold text-slate-700 dark:text-slate-200">${escapeHtml(m.contact_info)}</span></div>` : ''}
        <div class="flex flex-wrap items-center justify-end gap-1.5 pt-1">
          ${m.status !== 'read' ? `<button type="button" onclick="updateDevMsgStatus(${m.id}, 'read')" class="px-2.5 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-800 text-[11px] font-semibold">✓ ทำเครื่องหมายว่าอ่านแล้ว</button>` : ''}
          ${m.status !== 'resolved' ? `<button type="button" onclick="updateDevMsgStatus(${m.id}, 'resolved')" class="px-2.5 py-1 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-800 text-[11px] font-semibold">✅ แก้ไขเรียบร้อย</button>` : ''}
          <button type="button" onclick="deleteDevMessage(${m.id})" class="px-2.5 py-1 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-700 text-[11px] font-semibold">🗑️ ลบ</button>
        </div>
      </div>
    `;
  }).join('');
}

async function updateDevMsgStatus(id, status) {
  try {
    const { error } = await db.from('developer_messages').update({ status }).eq('id', id);
    if (error) throw error;
    const item = devMessagesCache.find(m => m.id === id);
    if (item) item.status = status;
    updateDevMsgsBadge();
    renderDevMessages();
    showToast('อัปเดตสถานะข้อความแล้ว');
  } catch (err) {
    showToast('อัปเดตไม่สำเร็จ: ' + err.message, true);
  }
}

async function deleteDevMessage(id) {
  if (!confirm('ยืนยันลบข้อความนี้?')) return;
  try {
    const { error } = await db.from('developer_messages').delete().eq('id', id);
    if (error) throw error;
    devMessagesCache = devMessagesCache.filter(m => m.id !== id);
    updateDevMsgsBadge();
    renderDevMessages();
    showToast('ลบข้อความเรียบร้อยแล้ว');
  } catch (err) {
    showToast('ลบไม่สำเร็จ: ' + err.message, true);
  }
}


// ================= โหมดแบบประเมินความพึงพอใจ & แบบทดสอบออนไลน์ (v62) =================
const DEFAULT_SATISFACTION_QUESTIONS = [
  { sort_order: 1, title: '1. ด้านเนื้อหาและความรู้ที่ได้รับมีความเหมาะสมและเป็นประโยชน์', question_type: 'rating', is_active: true },
  { sort_order: 2, title: '2. ด้านการถ่ายทอดและการจัดกิจกรรมมีความน่าสนใจเข้าใจง่าย', question_type: 'rating', is_active: true },
  { sort_order: 3, title: '3. ด้านสื่อ อุปกรณ์ และสิ่งอำนวยความสะดวกมีความพร้อมเหมาะสม', question_type: 'rating', is_active: true },
  { sort_order: 4, title: '4. ด้านระยะเวลาในการจัดกิจกรรมมีความเหมาะสม', question_type: 'rating', is_active: true },
  { sort_order: 5, title: '5. ความพึงพอใจในภาพรวมของกิจกรรม/การเรียนการสอนครั้งนี้', question_type: 'rating', is_active: true },
  { sort_order: 6, title: '6. ข้อเสนอแนะเพิ่มเติมเพื่อการพัฒนาปรับปรุง', question_type: 'comment', is_active: true }
];

const DEFAULT_QUIZ_QUESTIONS = [
  { sort_order: 1, title: '1. ข้อใดคือตัวอย่างของอุปกรณ์รับข้อมูล (Input Unit) ของคอมพิวเตอร์', question_type: 'choice', options_json: ['จอภาพ (Monitor)', 'แป้นพิมพ์ (Keyboard)', 'เครื่องพิมพ์ (Printer)', 'ลำโพง (Speaker)'], correct_answer: 'ข', points: 1, is_active: true },
  { sort_order: 2, title: '2. หน่วยความจำใดทำหน้าที่เก็บข้อมูลชั่วคราวขณะเปิดใช้งานโปรแกรม', question_type: 'choice', options_json: ['RAM', 'ROM', 'Hard Disk', 'Flash Drive'], correct_answer: 'ก', points: 1, is_active: true }
];

function getActiveSessionType() {
  return dashboardCache?.settings?.session_type || 'who_is_it';
}

function onNewSessionTypeChange(val) {
  const titleEl = document.getElementById('newSessTitle');
  const subEl = document.getElementById('newSessSubtitle');
  const copyQEl = document.getElementById('newSessCopyQuestions');
  const curType = getActiveSessionType();
  if (copyQEl) copyQEl.checked = (val === curType);

  if (val === 'satisfaction') {
    if (titleEl && !titleEl.value) titleEl.placeholder = 'เช่น แบบประเมินความพึงพอใจกิจกรรม / รายวิชา';
    if (subEl) subEl.value = 'กรุณาเลือกระดับความพึงพอใจตามความเป็นจริง (5 = มากที่สุด, 1 = น้อยที่สุด)';
  } else if (val === 'quiz') {
    if (titleEl && !titleEl.value) titleEl.placeholder = 'เช่น แบบทดสอบก่อนเรียน / หลังเรียน หน่วยที่ 1';
    if (subEl) subEl.value = 'เลือกคำตอบที่ถูกต้องที่สุดเพียงข้อเดียว';
  } else {
    if (titleEl && !titleEl.value) titleEl.placeholder = 'เช่น แบบสอบถามใครเอ่ย ภาคเรียนที่ 2/2569';
    if (subEl) subEl.value = 'เลือกชื่อเพื่อนตามความรู้สึกจริง';
  }
}

function syncQuestionFormByMode() {
  const sType = getActiveSessionType();
  const badge = document.getElementById('addQModeBadge');
  const fWho = document.getElementById('addQForm_who_is_it');
  const fSat = document.getElementById('addQForm_satisfaction');
  const fQuiz = document.getElementById('addQForm_quiz');

  fWho?.classList.toggle('hidden', sType !== 'who_is_it');
  fSat?.classList.toggle('hidden', sType !== 'satisfaction');
  fQuiz?.classList.toggle('hidden', sType !== 'quiz');

  if (badge) {
    if (sType === 'satisfaction') {
      badge.textContent = 'โหมด: ⭐ ประเมินความพึงพอใจ (1–5)';
      badge.className = 'text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300';
    } else if (sType === 'quiz') {
      badge.textContent = 'โหมด: 📝 แบบทดสอบออนไลน์ (ก ข ค ง)';
      badge.className = 'text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300';
    } else {
      badge.textContent = 'โหมด: 👥 ใครเอ่ย';
      badge.className = 'text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300';
    }
  }
}

async function updateQuizOptionField(qId, optIdx, newVal) {
  const q = (dashboardCache?.questions || []).find(item => item.id === qId);
  if (!q) return;
  const opts = Array.isArray(q.options_json) ? [...q.options_json] : ['', '', '', ''];
  while (opts.length < 4) opts.push('');
  opts[optIdx] = newVal;
  q.options_json = opts;
  const { error } = await db.from('questions').update({ options_json: opts }).eq('id', qId);
  if (error) return showToast('บันทึกตัวเลือกไม่สำเร็จ: ' + error.message, true);
  showToast('บันทึกตัวเลือกแล้ว');
}

function renderSpecialModeSummary(sType, activeQuestions, students, responses) {
  const specialBox = document.getElementById('specialModeSummaryContainer');
  const whoBox = document.getElementById('whoIsItSummaryContainer');
  if (!specialBox || !whoBox) return;

  if (sType === 'who_is_it') {
    specialBox.classList.add('hidden');
    whoBox.classList.remove('hidden');
    return;
  }

  whoBox.classList.add('hidden');
  specialBox.classList.remove('hidden');

  if (sType === 'satisfaction') {
    const ratingQs = activeQuestions.filter(q => (q.questionType || q.question_type) !== 'comment');
    const commentQs = activeQuestions.filter(q => (q.questionType || q.question_type) === 'comment');

    let totalSum = 0;
    let totalCount = 0;

    const rowsHtml = activeQuestions.map((qObj, qIdx) => {
      if ((qObj.questionType || qObj.question_type) === 'comment') return '';
      const dist = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
      let qSum = 0, qCnt = 0;
      responses.forEach(r => {
        const ans = Array.isArray(r.answers) ? r.answers[qIdx] : '';
        const num = Number(ans);
        if (num >= 1 && num <= 5) {
          dist[num] = (dist[num] || 0) + 1;
          qSum += num;
          qCnt++;
          totalSum += num;
          totalCount++;
        }
      });
      const avg = qCnt > 0 ? (qSum / qCnt) : 0;
      const level = avg >= 4.5 ? 'มากที่สุด' : avg >= 3.5 ? 'มาก' : avg >= 2.5 ? 'ปานกลาง' : avg >= 1.5 ? 'น้อย' : avg > 0 ? 'น้อยที่สุด' : '-';
      return `
        <tr>
          <td class="px-3 py-2 font-medium">${escapeHtml(qObj.title)}</td>
          <td class="px-2 py-2 text-center">${dist[5]}</td>
          <td class="px-2 py-2 text-center">${dist[4]}</td>
          <td class="px-2 py-2 text-center">${dist[3]}</td>
          <td class="px-2 py-2 text-center">${dist[2]}</td>
          <td class="px-2 py-2 text-center">${dist[1]}</td>
          <td class="px-3 py-2 text-right font-bold text-indigo-600 dark:text-indigo-400">${avg > 0 ? avg.toFixed(2) : '-'}</td>
          <td class="px-3 py-2 text-center"><span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-700">${level}</span></td>
        </tr>
      `;
    }).filter(Boolean).join('');

    const overallAvg = totalCount > 0 ? (totalSum / totalCount) : 0;
    const overallLevel = overallAvg >= 4.5 ? 'ระดับมากที่สุด' : overallAvg >= 3.5 ? 'ระดับมาก' : overallAvg >= 2.5 ? 'ระดับปานกลาง' : overallAvg >= 1.5 ? 'ระดับน้อย' : overallAvg > 0 ? 'ระดับน้อยที่สุด' : 'ยังไม่มีข้อมูล';

    const commentsHtml = [];
    activeQuestions.forEach((qObj, qIdx) => {
      if ((qObj.questionType || qObj.question_type) !== 'comment') return;
      responses.forEach(r => {
        const txt = Array.isArray(r.answers) ? String(r.answers[qIdx] || '').trim() : '';
        if (txt && txt !== '-') {
          commentsHtml.push(`
            <div class="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs">
              <div class="font-semibold text-slate-600 dark:text-slate-300 mb-0.5">${escapeHtml(formatFullName(r))} ${r.classroom ? `(${escapeHtml(r.classroom)})` : ''}</div>
              <div class="text-slate-800 dark:text-slate-100">${escapeHtml(txt)}</div>
            </div>
          `);
        }
      });
    });

    specialBox.innerHTML = `
      <div class="card-surface border rounded-2xl shadow-sm p-4 bg-gradient-to-r from-amber-50/70 to-indigo-50/70 dark:from-slate-800 dark:to-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div class="text-xs font-semibold text-slate-500">⭐ คะแนนความพึงพอใจเฉลี่ยรวม (เต็ม 5.00)</div>
          <div class="text-3xl font-extrabold text-indigo-700 dark:text-indigo-300 mt-0.5">${overallAvg > 0 ? overallAvg.toFixed(2) : '0.00'} <span class="text-sm font-bold text-emerald-600">(${overallLevel})</span></div>
        </div>
        <div class="text-xs text-slate-500">จำนวนหัวข้อประเมิน ${ratingQs.length} ด้าน • ผู้ประเมิน ${responses.length} คน</div>
      </div>

      <div class="card-surface border rounded-2xl shadow-sm p-4 space-y-3">
        <h4 class="font-bold text-sm">📊 สรุปผลความพึงพอใจรายข้อ</h4>
        <div class="overflow-x-auto border dark:border-slate-700 rounded-xl">
          <table class="w-full text-left text-xs">
            <thead class="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
              <tr>
                <th class="px-3 py-2">รายการประเมิน</th>
                <th class="px-2 py-2 text-center">5</th>
                <th class="px-2 py-2 text-center">4</th>
                <th class="px-2 py-2 text-center">3</th>
                <th class="px-2 py-2 text-center">2</th>
                <th class="px-2 py-2 text-center">1</th>
                <th class="px-3 py-2 text-right">เฉลี่ย</th>
                <th class="px-3 py-2 text-center">แปลผล</th>
              </tr>
            </thead>
            <tbody class="divide-y dark:divide-slate-700">${rowsHtml || '<tr><td colspan="8" class="px-3 py-6 text-center text-slate-400">ยังไม่มีรายการประเมิน</td></tr>'}</tbody>
          </table>
        </div>
      </div>

      ${commentQs.length > 0 ? `
      <div class="card-surface border rounded-2xl shadow-sm p-4 space-y-2.5">
        <h4 class="font-bold text-sm">💬 ข้อเสนอแนะเพิ่มเติม (${commentsHtml.length} รายการ)</h4>
        <div class="space-y-2 max-h-64 overflow-y-auto">${commentsHtml.join('') || '<div class="text-xs text-slate-400">ยังไม่มีข้อเสนอแนะเพิ่มเติม</div>'}</div>
      </div>` : ''}
    `;
    return;
  }

  if (sType === 'quiz') {
    const maxTotal = activeQuestions.reduce((s, q) => s + (Number(q.points) || 1), 0);
    const scoredList = responses.map(r => {
      let sc = 0;
      activeQuestions.forEach((qObj, idx) => {
        const ans = Array.isArray(r.answers) ? String(r.answers[idx] || '').trim() : '';
        const corr = String(qObj.correct_answer || '').trim();
        if (corr && ans === corr) sc += (Number(qObj.points) || 1);
      });
      return { ...r, calcScore: sc, maxScore: maxTotal };
    }).sort((a, b) => b.calcScore - a.calcScore);

    const avgScore = scoredList.length > 0 ? (scoredList.reduce((s, r) => s + r.calcScore, 0) / scoredList.length) : 0;
    const maxGot = scoredList.length > 0 ? Math.max(...scoredList.map(r => r.calcScore)) : 0;
    const minGot = scoredList.length > 0 ? Math.min(...scoredList.map(r => r.calcScore)) : 0;
    const passCount = scoredList.filter(r => maxTotal > 0 && (r.calcScore / maxTotal) >= 0.5).length;

    const formatDurationTh = (sec) => {
      const s = Number(sec) || 0;
      if (s <= 0) return '-';
      const m = Math.floor(s / 60);
      const r = s % 60;
      return m > 0 ? `${m} น. ${r} วิ` : `${r} วิ`;
    };

    const studentRows = scoredList.map((r, i) => {
      const pct = maxTotal > 0 ? Math.round((r.calcScore / maxTotal) * 100) : 0;
      const passed = pct >= 50;
      const tabs = Number(r.tab_switch_count) || 0;
      const tabBadge = tabs > 0
        ? `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">⚠️ ${tabs} ครั้ง</span>`
        : '<span class="text-[11px] text-slate-400">0</span>';
      return `
        <tr>
          <td class="px-3 py-2 text-slate-500">${i + 1}</td>
          <td class="px-3 py-2">${escapeHtml(r.classroom || '-')}</td>
          <td class="px-3 py-2">${escapeHtml(r.no || '-')}</td>
          <td class="px-3 py-2 font-semibold">${escapeHtml(formatFullName(r))}</td>
          <td class="px-3 py-2 text-right font-bold text-indigo-600 dark:text-indigo-400">${r.calcScore} / ${maxTotal}</td>
          <td class="px-3 py-2 text-center"><span class="px-2 py-0.5 rounded-full text-[11px] font-semibold ${passed ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'}">${pct}% (${passed ? 'ผ่าน' : 'ไม่ผ่าน'})</span></td>
          <td class="px-3 py-2 text-center text-slate-500">${formatDurationTh(r.time_spent_seconds)}</td>
          <td class="px-3 py-2 text-center">${tabBadge}</td>
        </tr>
      `;
    }).join('');

    const itemStatsRows = activeQuestions.map((qObj, idx) => {
      const corr = String(qObj.correct_answer || '').trim();
      const choiceCounts = { 'ก': 0, 'ข': 0, 'ค': 0, 'ง': 0 };
      let rightCnt = 0;
      let blankCnt = 0;
      responses.forEach(r => {
        const ans = Array.isArray(r.answers) ? String(r.answers[idx] || '').trim() : '';
        if (corr && ans === corr) rightCnt++;
        if (choiceCounts[ans] !== undefined) choiceCounts[ans]++;
        else blankCnt++;
      });
      const total = responses.length;
      const pVal = total > 0 ? (rightCnt / total) : 0;
      const pct = Math.round(pVal * 100);
      const diffBadge = total === 0
        ? '<span class="px-2 py-0.5 rounded-full text-[10px] bg-slate-100 text-slate-500">ยังไม่มีข้อมูล</span>'
        : pVal >= 0.8
          ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-sky-100 text-sky-700">ง่ายมาก (p=' + pVal.toFixed(2) + ')</span>'
          : pVal >= 0.2
            ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 text-emerald-700">เหมาะสม (p=' + pVal.toFixed(2) + ')</span>'
            : '<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-100 text-rose-700">ยากมาก (p=' + pVal.toFixed(2) + ')</span>';

      let topDistractor = '';
      let topDistractorCnt = 0;
      ['ก', 'ข', 'ค', 'ง'].forEach(k => {
        if (k !== corr && choiceCounts[k] > topDistractorCnt) {
          topDistractorCnt = choiceCounts[k];
          topDistractor = k;
        }
      });

      const distPills = ['ก', 'ข', 'ค', 'ง'].map(k => {
        const c = choiceCounts[k];
        const cp = total > 0 ? Math.round((c / total) * 100) : 0;
        const isCorr = k === corr;
        const isTopWrong = !isCorr && k === topDistractor && c > 0;
        const cls = isCorr
          ? 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-700 font-bold'
          : isTopWrong
            ? 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-700 font-semibold'
            : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700';
        return `<span class="px-2 py-0.5 rounded-md border text-[11px] ${cls}">${k}: ${c} (${cp}%)${isCorr ? ' ✓' : isTopWrong ? ' ⚠️ตัวลวงเด่น' : ''}</span>`;
      }).join(' ');

      return `
        <div class="bg-slate-50 dark:bg-slate-800/80 px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs space-y-1.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="font-semibold">${escapeHtml(qObj.title)} <span class="text-emerald-600 dark:text-emerald-400 font-bold">(เฉลย: ${escapeHtml(corr || '-')})</span></span>
            <div class="flex items-center gap-1.5 shrink-0">
              ${diffBadge}
              <span class="font-bold ${pct >= 50 ? 'text-emerald-600' : 'text-amber-600'}">ถูก ${rightCnt}/${total} (${pct}%)</span>
            </div>
          </div>
          <div class="flex flex-wrap gap-1.5">${distPills}${blankCnt > 0 ? `<span class="px-2 py-0.5 rounded-md border text-[11px] bg-slate-100 dark:bg-slate-900 text-slate-400 border-slate-200 dark:border-slate-700">ไม่ตอบ: ${blankCnt}</span>` : ''}</div>
        </div>
      `;
    }).join('');

    specialBox.innerHTML = `
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div class="card-surface border rounded-2xl p-3 text-center">
          <div class="text-[11px] text-slate-500">คะแนนเฉลี่ย</div>
          <div class="text-xl font-extrabold text-indigo-600 mt-0.5">${avgScore.toFixed(2)} <span class="text-xs font-normal">/ ${maxTotal}</span></div>
        </div>
        <div class="card-surface border rounded-2xl p-3 text-center">
          <div class="text-[11px] text-slate-500">คะแนนสูงสุด</div>
          <div class="text-xl font-extrabold text-emerald-600 mt-0.5">${maxGot}</div>
        </div>
        <div class="card-surface border rounded-2xl p-3 text-center">
          <div class="text-[11px] text-slate-500">คะแนนต่ำสุด</div>
          <div class="text-xl font-extrabold text-amber-600 mt-0.5">${minGot}</div>
        </div>
        <div class="card-surface border rounded-2xl p-3 text-center">
          <div class="text-[11px] text-slate-500">ผ่านเกณฑ์ (≥50%)</div>
          <div class="text-xl font-extrabold text-teal-600 mt-0.5">${passCount} / ${scoredList.length} คน</div>
        </div>
      </div>

      <div class="card-surface border rounded-2xl shadow-sm p-4 space-y-3">
        <h4 class="font-bold text-sm">🏆 ตารางคะแนนสอบรายบุคคล</h4>
        <div class="overflow-x-auto border dark:border-slate-700 rounded-xl">
          <table class="w-full text-left text-xs">
            <thead class="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
              <tr>
                <th class="px-3 py-2">อันดับ</th>
                <th class="px-3 py-2">ชั้น</th>
                <th class="px-3 py-2">เลขที่</th>
                <th class="px-3 py-2">ชื่อ-นามสกุล</th>
                <th class="px-3 py-2 text-right">คะแนนที่ได้</th>
                <th class="px-3 py-2 text-center">ผลประเมิน</th>
                <th class="px-3 py-2 text-center">เวลาที่ใช้</th>
                <th class="px-3 py-2 text-center">สลับหน้าจอ</th>
              </tr>
            </thead>
            <tbody class="divide-y dark:divide-slate-700">${studentRows || '<tr><td colspan="6" class="px-3 py-6 text-center text-slate-400">ยังไม่มีผู้ส่งข้อสอบ</td></tr>'}</tbody>
          </table>
        </div>
      </div>

      <div class="card-surface border rounded-2xl shadow-sm p-4 space-y-2">
        <h4 class="font-bold text-sm">📌 วิเคราะห์รายข้อ (เปอร์เซ็นต์ตอบถูก)</h4>
        ${itemStatsRows}
      </div>
    `;
  }
}

function syncAdminTabsByMode() {
  const sType = getActiveSessionType();
  const certBtn = document.getElementById('tabBtn_certs');
  const omrBtn = document.getElementById('tabBtn_omr');
  const certNotice = document.getElementById('certsModeNotice');
  const omrNotice = document.getElementById('omrModeNotice');

  if (certBtn) {
    certBtn.innerHTML = sType === 'quiz'
      ? '🏅 ใบประกาศผลสอบ'
      : sType === 'satisfaction'
        ? '🏅 ใบขอบคุณผู้ประเมิน'
        : '🏆 เกียรติบัตรดีเด่น';
  }
  if (omrBtn) {
    omrBtn.innerHTML = sType === 'who_is_it'
      ? '📷 สแกนใบฝน (OMR)'
      : '📷 ใบฝน / สแกน';
  }

  if (certNotice) {
    if (sType === 'who_is_it') {
      certNotice.classList.add('hidden');
    } else {
      certNotice.classList.remove('hidden');
      certNotice.textContent = sType === 'quiz'
        ? 'ℹ️ รอบนี้เป็นโหมด "แบบทดสอบออนไลน์" — ปรับชื่อหน่วยงานและผู้ลงนามเพื่อพิมพ์ใบประกาศ/เกียรติบัตรผู้เข้าสอบได้เลย'
        : 'ℹ️ รอบนี้เป็นโหมด "แบบประเมินความพึงพอใจ" — ปรับชื่อหน่วยงานและผู้ลงนามเพื่อพิมพ์ใบเกียรติบัตร/ใบขอบคุณได้เลย';
    }
  }

  if (omrNotice) {
    if (sType === 'who_is_it') {
      omrNotice.classList.add('hidden');
    } else {
      omrNotice.classList.remove('hidden');
      omrNotice.textContent = sType === 'quiz'
        ? '📝 โหมดแบบทดสอบ (OMR): ใบฝนจะสร้างตัวเลือก ก / ข / ค / ง และตรวจคะแนนให้อัตโนมัติเมื่อสแกน'
        : '⭐ โหมดแบบประเมินความพึงพอใจ (OMR): ใบฝนจะสร้างระดับคะแนน 5–1 แบบไม่ระบุชื่อ และสแกนเก็บผลเข้าระบบได้ทันที';
    }
  }
  const modeLabel = sType === 'quiz'
    ? 'แบบทดสอบออนไลน์'
    : sType === 'satisfaction'
      ? 'แบบประเมินความพึงพอใจ'
      : 'แบบสอบถามใครเอ่ย';
  const curTitle = (dashboardCache?.settings?.title || '').trim();
  document.title = curTitle
    ? `ระบบจัดการครู Pro - ${modeLabel} (${curTitle})`
    : `ระบบจัดการครู Pro - ${modeLabel}`;

  if (typeof refreshOmrTab === 'function') refreshOmrTab();
}

const selectedResponseIds = new Set();

function toggleSelectResponse(id, checked) {
  const numId = Number(id);
  if (checked) selectedResponseIds.add(numId);
  else selectedResponseIds.delete(numId);
  updateSelectedResponsesUI();
}

function toggleSelectAllResponses(checked) {
  document.querySelectorAll('.resp-row-check').forEach(cb => {
    cb.checked = checked;
    const numId = Number(cb.value);
    if (checked) selectedResponseIds.add(numId);
    else selectedResponseIds.delete(numId);
  });
  updateSelectedResponsesUI();
}

function updateSelectedResponsesUI() {
  const btn = document.getElementById('deleteSelectedResponsesBtn');
  const allCb = document.getElementById('respSelectAllCheck');
  const cnt = selectedResponseIds.size;
  if (btn) {
    btn.classList.toggle('hidden', cnt === 0);
    btn.textContent = `🗑️ ลบที่เลือก (${cnt})`;
  }
  if (allCb) {
    const rowCbs = Array.from(document.querySelectorAll('.resp-row-check'));
    allCb.checked = rowCbs.length > 0 && rowCbs.every(cb => cb.checked);
  }
}

async function deleteSelectedResponses() {
  const ids = Array.from(selectedResponseIds);
  if (ids.length === 0) return showToast('กรุณาเลือกรายการคำตอบที่ต้องการลบก่อน', true);
  if (!confirm(`⚠️ ยืนยันการลบคำตอบที่เลือกจำนวน ${ids.length} รายการ ใช่หรือไม่?\n(ข้อมูลที่ลบแล้วจะไม่สามารถกู้คืนได้)`)) return;

  const btn = document.getElementById('deleteSelectedResponsesBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'กำลังลบ...'; }

  try {
    const { error } = await db.from('responses').delete().in('id', ids);
    if (error) throw error;
    selectedResponseIds.clear();
    showToast(`ลบคำตอบที่เลือกจำนวน ${ids.length} รายการเรียบร้อยแล้ว`);
    await loadDashboard();
  } catch (err) {
    showToast('ลบไม่สำเร็จ: ' + (err.message || err), true);
  } finally {
    if (btn) { btn.disabled = false; updateSelectedResponsesUI(); }
  }
}

function toggleSatCouponBox() {
  const chk = document.getElementById('set_satRequireCoupon');
  const box = document.getElementById('satCouponManagerBox');
  if (box) box.classList.toggle('hidden', !chk?.checked);
  if (chk?.checked && typeof renderSatCouponStatus === 'function') {
    renderSatCouponStatus();
  }
}

function getUsedSatCouponSet() {
  const usedSet = new Set();
  const resps = dashboardCache?.responses || [];
  resps.forEach(r => {
    const raw = String(r.used_token || '').trim();
    if (!raw) return;
    raw.split('|').forEach(part => {
      const seg = part.trim();
      if (seg.toLowerCase().startsWith('coupon:')) {
        const code = seg.slice(7).trim().toUpperCase();
        if (code) usedSet.add(code);
      }
    });
  });
  return usedSet;
}

function renderSatCouponStatus() {
  const panel = document.getElementById('satCouponStatusPanel');
  if (!panel) return;

  const allCodes = parseSatCouponsFromTextarea();
  const usedSet = getUsedSatCouponSet();

  const usedCodes = allCodes.filter(c => usedSet.has(c));
  const extraUsedCodes = Array.from(usedSet).filter(c => !allCodes.includes(c));
  const combinedUsed = [...usedCodes, ...extraUsedCodes];
  const remainingCodes = allCodes.filter(c => !usedSet.has(c));

  const usedChips = combinedUsed.length
    ? combinedUsed.map(c => `<span class="inline-block px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-200 border border-rose-300 dark:border-rose-800">${escapeHtml(c)}</span>`).join(' ')
    : '<span class="text-[11px] text-slate-400">ยังไม่มีรหัสที่ถูกใช้งาน</span>';

  const remChips = remainingCodes.length
    ? remainingCodes.map(c => `<span class="inline-block px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-800">${escapeHtml(c)}</span>`).join(' ')
    : '<span class="text-[11px] text-slate-400">ไม่มีรหัสคงเหลือ</span>';

  panel.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-2 text-[11px]">
      <div class="flex flex-wrap items-center gap-2">
        <span class="font-bold text-slate-700 dark:text-slate-200">รวมทั้งหมด: ${allCodes.length} รหัส</span>
        <span class="px-2 py-0.5 rounded-full font-semibold bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300">ใช้แล้ว: ${combinedUsed.length}</span>
        <span class="px-2 py-0.5 rounded-full font-semibold bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">เหลืออยู่: ${remainingCodes.length}</span>
      </div>
      <button type="button" onclick="copyRemainingSatCoupons()" class="px-2.5 py-1 rounded-lg bg-slate-700 hover:bg-slate-800 text-white text-[11px] font-semibold">
        📋 คัดลอกเฉพาะรหัสที่เหลือ
      </button>
    </div>
    <div class="space-y-1">
      <div class="text-[11px] font-semibold text-rose-700 dark:text-rose-300">❌ รหัสที่ถูกใช้งานไปแล้ว (${combinedUsed.length})</div>
      <div class="flex flex-wrap gap-1.5">${usedChips}</div>
    </div>
    <div class="space-y-1">
      <div class="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">✅ รหัสที่ยังเหลืออยู่ (${remainingCodes.length})</div>
      <div class="flex flex-wrap gap-1.5">${remChips}</div>
    </div>
  `;
}

function copyRemainingSatCoupons() {
  const allCodes = parseSatCouponsFromTextarea();
  const usedSet = getUsedSatCouponSet();
  const remainingCodes = allCodes.filter(c => !usedSet.has(c));
  if (!remainingCodes.length) {
    return showToast('ไม่มีรหัสที่เหลืออยู่ให้คัดลอก', true);
  }
  const text = remainingCodes.map((c, i) => `${i + 1}. ${c}`).join('\n');
  navigator.clipboard.writeText(text)
    .then(() => showToast(`คัดลอกรหัสที่เหลืออยู่ ${remainingCodes.length} รหัสเรียบร้อยแล้ว`))
    .catch(() => showToast('ไม่สามารถคัดลอกอัตโนมัติได้', true));
}

function parseSatCouponsFromTextarea() {
  const raw = (document.getElementById('set_satCouponsTextarea')?.value || '').trim();
  if (!raw) return [];
  return Array.from(new Set(
    raw.split(/[\s,;]+/).map(s => s.trim().toUpperCase()).filter(Boolean)
  ));
}

function generateSatCoupons() {
  const cnt = Math.max(1, Math.min(500, Number(document.getElementById('satCouponGenCount')?.value) || 30));
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const set = new Set();
  while (set.size < cnt) {
    let code = '';
    for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
    set.add(code);
  }
  const list = Array.from(set);
  const ta = document.getElementById('set_satCouponsTextarea');
  if (ta) ta.value = list.join(', ');
  showToast(`สุ่มรหัสใช้ครั้งเดียวจำนวน ${list.length} รหัสเรียบร้อย (อย่าลืมกดบันทึกการตั้งค่า)`);
}

function copySatCoupons() {
  const list = parseSatCouponsFromTextarea();
  if (!list.length) return showToast('ยังไม่มีรหัสให้คัดลอก กรุณากดสุ่มรหัสก่อน', true);
  const text = list.map((c, i) => `${i + 1}. ${c}`).join('\n');
  navigator.clipboard.writeText(text)
    .then(() => showToast(`คัดลอกรหัสทั้ง ${list.length} รหัสเรียบร้อยแล้ว`))
    .catch(() => showToast('ไม่สามารถคัดลอกอัตโนมัติได้ กรุณาคัดลอกในช่องข้อความ', true));
}


// ==============================================================================
// ระบบบันทึกประวัติการใช้งาน (Audit Log) & แจ้งเตือน Webhook (v102)
// ==============================================================================
let auditLogsCache = [];

async function logAdminAudit(action, detail = '', sessionId = null) {
  try {
    if (!currentAdminUser?.id) return;
    await db.from('audit_logs').insert([{
      session_id: sessionId || null,
      actor_id: currentAdminUser.id,
      actor_email: currentAdminUser.email || '',
      actor_role: currentAdminRole || 'teacher',
      action: String(action || 'unknown'),
      detail: String(detail || '')
    }]);
  } catch (_) {}
}

async function loadAuditLogs() {
  if (!canManageMasterRoster()) return;
  const tbody = document.getElementById('auditLogsTableBody');
  if (tbody) {
    tbody.innerHTML = '<tr><td colspan="5" class="px-3 py-6 text-center text-slate-400">กำลังโหลดประวัติการใช้งาน...</td></tr>';
  }
  try {
    const { data, error } = await db
      .from('audit_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(150);
    if (error) throw error;
    auditLogsCache = data || [];
    renderAuditLogs();
  } catch (err) {
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="5" class="px-3 py-6 text-center text-amber-600">ไม่สามารถโหลดประวัติการใช้งานได้ (กรุณารัน SQL อัปเดต v102 ก่อน): ${escapeHtml(err.message || '')}</td></tr>`;
    }
  }
}

function renderAuditLogs() {
  const tbody = document.getElementById('auditLogsTableBody');
  if (!tbody) return;
  const q = (document.getElementById('auditLogSearchInput')?.value || '').trim().toLowerCase();
  const rows = auditLogsCache.filter(r => {
    if (!q) return true;
    const hay = `${r.actor_email || ''} ${r.actor_role || ''} ${r.action || ''} ${r.detail || ''}`.toLowerCase();
    return hay.includes(q);
  });

  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="px-3 py-6 text-center text-slate-400">ยังไม่มีประวัติการใช้งาน</td></tr>';
    return;
  }

  const actionLabels = {
    create_session: '➕ สร้างรอบใหม่',
    delete_session: '🗑️ ลบรอบ',
    save_settings: '⚙️ บันทึกการตั้งค่า',
    create_user: '👤 เพิ่มบัญชีผู้ใช้',
    change_role: '🔑 เปลี่ยนระดับสิทธิ์',
    toggle_user_active: '🚫 เปิด/ระงับบัญชี',
    delete_user: '❌ ลบบัญชีผู้ใช้',
    clear_master_roster: '🧹 ล้างคลังรายชื่อกลาง',
    send_webhook_summary: '🔔 ส่งสรุปผลเข้า Webhook'
  };

  tbody.innerHTML = rows.map(r => {
    const dt = r.created_at ? new Date(r.created_at).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'medium' }) : '-';
    const rMeta = getRoleMeta(r.actor_role || 'teacher');
    const actTxt = actionLabels[r.action] || r.action || '-';
    return `
      <tr>
        <td class="px-3 py-2 text-slate-500 whitespace-nowrap">${escapeHtml(dt)}</td>
        <td class="px-3 py-2 font-medium">${escapeHtml(r.actor_email || '-')}</td>
        <td class="px-3 py-2 whitespace-nowrap"><span class="${rMeta.pillCls}">${rMeta.label}</span></td>
        <td class="px-3 py-2 font-semibold whitespace-nowrap">${escapeHtml(actTxt)}</td>
        <td class="px-3 py-2 text-slate-600 dark:text-slate-300">${escapeHtml(r.detail || '-')}</td>
      </tr>
    `;
  }).join('');
}

async function sendWebhookNotification(webhookUrl, textMsg) {
  const url = String(webhookUrl || '').trim();
  if (!url) throw new Error('ยังไม่ได้ระบุ Webhook URL');
  let bodyPayload = { content: textMsg, text: textMsg, message: textMsg };
  if (url.includes('discord.com/api/webhooks') || url.includes('discordapp.com/api/webhooks')) {
    bodyPayload = { content: textMsg };
  } else if (url.includes('api.telegram.org/bot')) {
    bodyPayload = { text: textMsg };
  }
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(bodyPayload)
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return true;
}

async function testSessionWebhook() {
  const url = (document.getElementById('set_webhookUrl')?.value || '').trim();
  if (!url) return showToast('กรุณาวาง Webhook URL ก่อนทดสอบ', true);
  try {
    const title = document.getElementById('set_siteTitle')?.value?.trim() || `รอบที่ #${activeAdminSessionId}`;
    await sendWebhookNotification(url, `🧪 ทดสอบการแจ้งเตือนจากระบบจัดการครู Pro
📌 รอบ: ${title}
✅ เชื่อมต่อ Webhook สำเร็จ!`);
    showToast('ส่งข้อความทดสอบเข้า Webhook เรียบร้อยแล้ว');
  } catch (err) {
    showToast('ส่งทดสอบไม่สำเร็จ (ตรวจสอบ URL หรือ CORS): ' + err.message, true);
  }
}

async function sendSummaryToWebhook() {
  const url = (document.getElementById('set_webhookUrl')?.value || '').trim();
  if (!url) return showToast('กรุณาวาง Webhook URL ก่อนส่งสรุปผล', true);
  try {
    const title = document.getElementById('set_siteTitle')?.value?.trim() || `รอบที่ #${activeAdminSessionId}`;
    const totalSt = dashboardCache?.allStudents?.length || 0;
    const totalResp = dashboardCache?.responses?.length || 0;
    const mode = dashboardCache?.settings?.session_type || 'who_is_it';
    let extra = '';
    if (mode === 'quiz' && totalResp > 0) {
      const qs = (dashboardCache?.questions || []).filter(q => q.is_active);
      const maxTotal = qs.reduce((s, q) => s + (Number(q.points) || 1), 0);
      let sumSc = 0;
      (dashboardCache?.responses || []).forEach(r => {
        let sc = 0;
        qs.forEach((qObj, idx) => {
          const ans = Array.isArray(r.answers) ? String(r.answers[idx] || '').trim() : '';
          const corr = String(qObj.correct_answer || '').trim();
          if (corr && ans === corr) sc += (Number(qObj.points) || 1);
        });
        sumSc += sc;
      });
      const avg = (sumSc / totalResp).toFixed(2);
      extra = `
📝 คะแนนเฉลี่ย: ${avg} / ${maxTotal}`;
    }
    const msg = `📊 สรุปผลรอบ: ${title}
✅ ส่งคำตอบแล้ว: ${totalResp} รายการ${totalSt > 0 ? ` (จากนักเรียน ${totalSt} คน)` : ''}${extra}
🕒 อัปเดตเมื่อ: ${new Date().toLocaleString('th-TH')}`;
    await sendWebhookNotification(url, msg);
    logAdminAudit('send_webhook_summary', `ส่งสรุปผลรอบ #${activeAdminSessionId} เข้า Webhook`, activeAdminSessionId);
    showToast('ส่งสรุปผลเข้าแชทเรียบร้อยแล้ว!');
  } catch (err) {
    showToast('ส่งสรุปผลไม่สำเร็จ: ' + err.message, true);
  }
}


// ==============================================================================
// ระบบดูรูปโปรไฟล์ขนาดใหญ่ (Lightbox) & อัปโหลดรูปในคลังรายชื่อกลาง (v106)
// ==============================================================================
let avatarPreviewState = { id: null, mode: 'student' };
let pendingMasterAvatarId = null;

function openAvatarPreviewModal(url, fullName, recordId, mode = 'student') {
  const modal = document.getElementById('avatarPreviewModal');
  const img = document.getElementById('avatarPreviewImg');
  const nameEl = document.getElementById('avatarPreviewName');
  const changeBtn = document.getElementById('avatarPreviewChangeBtn');
  const delBtn = document.getElementById('avatarPreviewDeleteBtn');
  if (!modal || !img) return;

  avatarPreviewState = { id: recordId, mode };
  img.src = url || '';
  if (nameEl) nameEl.textContent = fullName || 'รูปโปรไฟล์นักเรียน';

  const canEdit = mode === 'master' ? canManageMasterRoster() : canEditContent();
  if (changeBtn) changeBtn.classList.toggle('hidden', !canEdit);
  if (delBtn) delBtn.classList.toggle('hidden', !canEdit);

  modal.classList.remove('hidden');
}

function closeAvatarPreviewModal() {
  document.getElementById('avatarPreviewModal')?.classList.add('hidden');
}

function triggerAvatarChangeFromPreview() {
  const { id, mode } = avatarPreviewState;
  closeAvatarPreviewModal();
  if (!id) return;
  if (mode === 'master') triggerAdminMasterAvatarUpload(id);
  else triggerAdminStudentAvatarUpload(id);
}

async function triggerAvatarDeleteFromPreview() {
  const { id, mode } = avatarPreviewState;
  closeAvatarPreviewModal();
  if (!id) return;
  if (mode === 'master') await removeAdminMasterAvatar(id);
  else await removeAdminStudentAvatar(id);
}

function triggerAdminMasterAvatarUpload(masterId) {
  if (!canManageMasterRoster()) return showToast('ไม่มีสิทธิ์แก้ไขรูปในคลังกลาง', true);
  pendingMasterAvatarId = masterId;
  const input = document.getElementById('adminMasterAvatarFileInput');
  if (input) {
    input.value = '';
    input.click();
  }
}

async function handleAdminMasterAvatarFile(inputEl) {
  const file = inputEl?.files?.[0];
  if (!file || !pendingMasterAvatarId) return;
  const targetId = pendingMasterAvatarId;
  pendingMasterAvatarId = null;

  try {
    const dataUrl = typeof uploadAvatarToStorageOrDataUrl === 'function'
      ? await uploadAvatarToStorageOrDataUrl(file, 'master', targetId, 320, 0.82)
      : await compressAvatarImageFile(file, 320, 0.82);

    const { error } = await db.from('school_students').update({ avatar_url: dataUrl, updated_at: new Date().toISOString() }).eq('id', targetId);
    if (error) throw error;
    const item = masterRosterCache.find(m => m.id === targetId);
    if (item) item.avatar_url = dataUrl;
    renderMasterRosterTable();
    showToast('อัปเดตรูปโปรไฟล์ในคลังกลางเรียบร้อยแล้ว');
  } catch (err) {
    showToast('อัปโหลดรูปไม่สำเร็จ: ' + err.message, true);
  }
}

async function removeAdminMasterAvatar(masterId) {
  if (!canManageMasterRoster()) return;
  if (!confirm('ยืนยันลบรูปโปรไฟล์นี้ออกจากคลังกลาง?')) return;
  try {
    const { error } = await db.from('school_students').update({ avatar_url: '', updated_at: new Date().toISOString() }).eq('id', masterId);
    if (error) throw error;
    const item = masterRosterCache.find(m => m.id === masterId);
    if (item) item.avatar_url = '';
    renderMasterRosterTable();
    showToast('ลบรูปโปรไฟล์ออกจากคลังกลางแล้ว');
  } catch (err) {
    showToast('ลบรูปไม่สำเร็จ: ' + err.message, true);
  }
}


function syncSupervisorPickerOptions() {
  const sel = document.getElementById('newTeacherSupervisor');
  const roleSel = document.getElementById('newTeacherRole');
  if (!sel) return;
  const chosenRole = roleSel?.value || 'viewer';
  const prevVal = sel.value;

  const candidates = (allTeachersCache || []).filter(t => {
    if (chosenRole === 'viewer') return ['teacher', 'staff_admin', 'super_admin'].includes(t.role);
    if (chosenRole === 'teacher') return ['staff_admin', 'super_admin'].includes(t.role);
    if (chosenRole === 'staff_admin') return t.role === 'super_admin';
    return false;
  });

  const defaultLabel = chosenRole === 'viewer'
    ? '-- เลือกครูหรือผู้ดูแลที่คุมผู้ช่วยคนนี้ --'
    : chosenRole === 'teacher'
      ? '-- ผู้ดูแลระบบประจำ / ผู้ดูแลระบบสูงสุด --'
      : '-- ผู้ดูแลระบบสูงสุด --';

  sel.innerHTML = `<option value="">${defaultLabel}</option>` +
    candidates.map(c => `<option value="${escapeJs(c.user_id)}">${escapeHtml(c.full_name || c.email)} (${escapeHtml(getRoleMeta(c.role).label)})</option>`).join('');

  if (prevVal && candidates.some(c => c.user_id === prevVal)) {
    sel.value = prevVal;
  } else if (chosenRole === 'viewer' && candidates.some(c => c.role === 'teacher')) {
    const firstTeacher = candidates.find(c => c.role === 'teacher');
    if (firstTeacher) sel.value = firstTeacher.user_id;
  } else if (currentAdminUser?.id && candidates.some(c => c.user_id === currentAdminUser.id)) {
    sel.value = currentAdminUser.id;
  }
}

async function changeTeacherSupervisor(userId, supUserId) {
  if (!canManageTeamHierarchy()) return;
  const targetUser = allTeachersCache.find(t => t.user_id === userId);
  if (!targetUser) return;
  if (currentAdminRole === 'staff_admin' && !['viewer', 'teacher'].includes(targetUser.role)) {
    renderTeachersTable();
    return showToast('ผู้ดูแลระบบประจำกำหนดผู้ดูแลได้เฉพาะบัญชีผู้ช่วยดูแลและครู', true);
  }

  const supMember = allTeachersCache.find(t => t.user_id === supUserId) || null;
  const supEmail = supMember ? String(supMember.email || '').trim().toLowerCase() : '';

  try {
    const { error } = await db
      .from('user_roles')
      .update({
        supervised_by_user_id: supUserId || null,
        supervised_by_email: supEmail
      })
      .eq('user_id', userId);
    if (error) throw error;

    targetUser.supervised_by_user_id = supUserId || null;
    targetUser.supervised_by_email = supEmail;
    const supName = supMember ? (supMember.full_name || supMember.email) : 'ไม่ระบุ';
    logAdminAudit('assign_supervisor', `กำหนดให้ ${targetUser.full_name || targetUser.email} อยู่ใต้การดูแลของ ${supName}`, null);
    showToast(`กำหนดให้ "${targetUser.full_name || targetUser.email}" ช่วยดูแล "${supName}" เรียบร้อยแล้ว`);
  } catch (err) {
    renderTeachersTable();
    showToast('บันทึกผู้ดูแลหลักไม่สำเร็จ: ' + err.message, true);
  }
}


// ==============================================================================
// ระบบเพิ่มชื่อผู้ตรวจ/ลายเซ็นในหน้าคำตอบรายคน (ซ่อนช่องชื่อ/ลายเซ็นเมื่อไม่ระบุ) (v112)
// ==============================================================================
const IND_SIG_STORAGE_KEY = 'who_is_it_ind_sheet_signer_v112';
let indSigDrawing = false;
let indSigLastPt = null;

function getIndSignatureState() {
  try {
    const raw = localStorage.getItem(IND_SIG_STORAGE_KEY);
    if (!raw) return { name: '', signatureData: '' };
    const parsed = JSON.parse(raw);
    return {
      name: String(parsed?.name || ''),
      signatureData: String(parsed?.signatureData || '')
    };
  } catch (_) {
    return { name: '', signatureData: '' };
  }
}

function setIndSignatureState(nextState) {
  try {
    localStorage.setItem(IND_SIG_STORAGE_KEY, JSON.stringify({
      name: String(nextState?.name || ''),
      signatureData: String(nextState?.signatureData || '')
    }));
  } catch (_) {}
  syncIndSignatureControlsUI();
}

function syncIndSignatureControlsUI() {
  const st = getIndSignatureState();
  const nameInp = document.getElementById('indSignerNameInput');
  const delBtn = document.getElementById('indClearSigBtn');
  const badge = document.getElementById('indSigStatusBadge');

  if (nameInp && nameInp.value !== st.name) {
    nameInp.value = st.name;
  }
  const hasName = Boolean(st.name && st.name.trim());
  const hasSig = Boolean(st.signatureData && st.signatureData.trim());
  if (delBtn) delBtn.classList.toggle('hidden', !hasSig);
  if (badge) {
    if (hasName || hasSig) {
      badge.textContent = hasSig && hasName
        ? 'แสดงชื่อและลายเซ็นบนกระดาษแล้ว'
        : hasSig
          ? 'แสดงลายเซ็นบนกระดาษแล้ว'
          : 'แสดงชื่อผู้ตรวจบนกระดาษแล้ว';
      badge.className = 'text-[11px] text-emerald-700 font-semibold';
    } else {
      badge.textContent = 'ไม่แสดงช่องชื่อ/ลายเซ็นบนกระดาษ';
      badge.className = 'text-[11px] text-slate-500';
    }
  }
}

function saveAndRenderIndSignature() {
  const cur = getIndSignatureState();
  const nameVal = String(document.getElementById('indSignerNameInput')?.value || '');
  setIndSignatureState({ name: nameVal, signatureData: cur.signatureData });
  renderIndividualSheetsPreview();
}

function handleIndSignerFile(e) {
  const file = e?.target?.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const maxW = 360;
      const maxH = 120;
      const scale = Math.min(1, maxW / Math.max(1, img.width), maxH / Math.max(1, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d').drawImage(img, 0, 0, w, h);
      const dataUrl = canvas.toDataURL('image/png');
      const cur = getIndSignatureState();
      setIndSignatureState({ name: cur.name, signatureData: dataUrl });
      renderIndividualSheetsPreview();
      showToast('เพิ่มลายเซ็นเรียบร้อยแล้ว');
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
  e.target.value = '';
}

function clearIndSignature() {
  const cur = getIndSignatureState();
  setIndSignatureState({ name: cur.name, signatureData: '' });
  renderIndividualSheetsPreview();
  showToast('ลบลายเซ็นเรียบร้อยแล้ว');
}

function getIndCanvasPoint(canvas, evt) {
  const rect = canvas.getBoundingClientRect();
  const clientX = evt.touches?.[0]?.clientX ?? evt.clientX;
  const clientY = evt.touches?.[0]?.clientY ?? evt.clientY;
  const scaleX = canvas.width / Math.max(1, rect.width);
  const scaleY = canvas.height / Math.max(1, rect.height);
  return {
    x: (clientX - rect.left) * scaleX,
    y: (clientY - rect.top) * scaleY
  };
}

function bindIndSignatureCanvasEvents() {
  const canvas = document.getElementById('indSignatureCanvas');
  if (!canvas || canvas.dataset.bound === '1') return;
  canvas.dataset.bound = '1';

  const startDraw = (e) => {
    e.preventDefault();
    indSigDrawing = true;
    indSigLastPt = getIndCanvasPoint(canvas, e);
  };
  const moveDraw = (e) => {
    if (!indSigDrawing) return;
    e.preventDefault();
    const pt = getIndCanvasPoint(canvas, e);
    const ctx = canvas.getContext('2d');
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(indSigLastPt.x, indSigLastPt.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    indSigLastPt = pt;
  };
  const endDraw = () => {
    indSigDrawing = false;
    indSigLastPt = null;
  };

  canvas.addEventListener('mousedown', startDraw);
  canvas.addEventListener('mousemove', moveDraw);
  window.addEventListener('mouseup', endDraw);
  canvas.addEventListener('touchstart', startDraw, { passive: false });
  canvas.addEventListener('touchmove', moveDraw, { passive: false });
  window.addEventListener('touchend', endDraw);
}

function openIndSignaturePad() {
  bindIndSignatureCanvasEvents();
  clearIndSignatureCanvas();
  document.getElementById('indSignaturePadModal')?.classList.remove('hidden');
}

function closeIndSignaturePad() {
  indSigDrawing = false;
  document.getElementById('indSignaturePadModal')?.classList.add('hidden');
}

function clearIndSignatureCanvas() {
  const canvas = document.getElementById('indSignatureCanvas');
  if (!canvas) return;
  canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
}

function applyIndSignatureCanvas() {
  const canvas = document.getElementById('indSignatureCanvas');
  if (!canvas) return;
  const dataUrl = canvas.toDataURL('image/png');
  const cur = getIndSignatureState();
  setIndSignatureState({ name: cur.name, signatureData: dataUrl });
  closeIndSignaturePad();
  renderIndividualSheetsPreview();
  showToast('บันทึกลายเซ็นจากหน้าจอเรียบร้อยแล้ว');
}
