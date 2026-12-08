// ==============================================================================
// admin-pro-v113.js — โมดูลเสริมประสิทธิภาพและความปลอดภัยระดับโรงเรียน (v113)
// 1. Supabase Storage Avatar Uploader (fallback Base64 อัตโนมัติ)
// 2. โปรไฟล์แอดมิน (เปลี่ยนชื่อ & เปลี่ยนรหัสผ่าน 6 หลัก) + บังคับเปลี่ยนรหัสครั้งแรก
// 3. แบ่งหน้าตาราง (Pagination 50 / 100 / ทั้งหมด)
// 4. ระบบปีการศึกษา & เลื่อนชั้นทั้งโรงเรียน
// 5. Dashboard ภาพรวมทั้งโรงเรียน (School-Wide Overview)
// ==============================================================================

// ---------------- 1. Supabase Storage Avatar Uploader ----------------
async function uploadAvatarToStorageOrDataUrl(file, folder = 'students', recordId = 'x', maxSide = 280, quality = 0.82) {
  const { blob, dataUrl } = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxSide / Math.max(1, img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
        const dUrl = canvas.toDataURL('image/jpeg', quality);
        canvas.toBlob((b) => resolve({ blob: b, dataUrl: dUrl }), 'image/jpeg', quality);
      };
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

  try {
    if (blob && db?.storage) {
      const path = `${folder}/${recordId}_${Date.now()}.jpg`;
      const { error: upErr } = await db.storage
        .from('avatars')
        .upload(path, blob, { contentType: 'image/jpeg', upsert: true });
      if (!upErr) {
        const { data: pubData } = db.storage.from('avatars').getPublicUrl(path);
        if (pubData?.publicUrl) return pubData.publicUrl;
      }
    }
  } catch (e) {
    console.warn('Storage upload fallback to Base64:', e?.message || e);
  }
  return dataUrl;
}

// ---------------- 2. โปรไฟล์แอดมิน (เปลี่ยนชื่อ + เปลี่ยนรหัส 6 หลัก) ----------------
function updateAdminHeaderNameDisplay(user, roleRow) {
  const labelEl = document.getElementById('adminEmailLabel');
  if (!labelEl) return;
  const fullName = String(roleRow?.full_name || user?.user_metadata?.full_name || '').trim();
  const email = String(user?.email || roleRow?.email || '').trim();
  labelEl.textContent = fullName && fullName !== email ? `${fullName} (${email})` : email;
}

function openAdminProfileModal() {
  const roleRow = window.currentAdminRoleRow || null;
  const curName = String(roleRow?.full_name || currentAdminUser?.user_metadata?.full_name || '').trim();
  const nameInp = document.getElementById('profileDisplayNameInput');
  const p1 = document.getElementById('profileNewPw1');
  const p2 = document.getElementById('profileNewPw2');
  if (nameInp) nameInp.value = curName;
  if (p1) p1.value = '';
  if (p2) p2.value = '';
  document.getElementById('adminProfileModal')?.classList.remove('hidden');
}

function closeAdminProfileModal() {
  document.getElementById('adminProfileModal')?.classList.add('hidden');
}

async function saveAdminDisplayName() {
  const newName = String(document.getElementById('profileDisplayNameInput')?.value || '').trim();
  if (!newName) return showToast('กรุณากรอกชื่อที่ต้องการแสดง', true);
  const btn = document.getElementById('saveProfileNameBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'กำลังบันทึก...'; }
  try {
    const rpcRes = await db.rpc('update_my_profile', { p_full_name: newName, p_clear_must_change: false });
    if (rpcRes.error) {
      await db.from('user_roles').update({ full_name: newName }).eq('user_id', currentAdminUser?.id);
    }
    await db.auth.updateUser({ data: { full_name: newName } }).catch(() => {});
    if (window.currentAdminRoleRow) window.currentAdminRoleRow.full_name = newName;
    if (currentAdminUser) {
      currentAdminUser.user_metadata = { ...(currentAdminUser.user_metadata || {}), full_name: newName };
    }
    updateAdminHeaderNameDisplay(currentAdminUser, window.currentAdminRoleRow);
    if (canManageTeamHierarchy()) await loadTeachersList().catch(() => {});
    renderSessionDropdown();
    showToast(`เปลี่ยนชื่อเป็น "${newName}" เรียบร้อยแล้ว`);
  } catch (err) {
    showToast('เปลี่ยนชื่อไม่สำเร็จ: ' + err.message, true);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '💾 บันทึกชื่อใหม่'; }
  }
}

async function saveAdminSelfPassword() {
  const p1 = String(document.getElementById('profileNewPw1')?.value || '').trim();
  const p2 = String(document.getElementById('profileNewPw2')?.value || '').trim();
  if (!/^[0-9]{6}$/.test(p1)) return showToast('รหัสผ่านใหม่ต้องเป็นตัวเลข 6 หลักเท่านั้น', true);
  if (p1 !== p2) return showToast('รหัสผ่าน 6 หลักทั้งสองช่องไม่ตรงกัน', true);
  const btn = document.getElementById('saveProfilePwBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'กำลังบันทึก...'; }
  try {
    const { error } = await db.auth.updateUser({ password: p1 });
    if (error) throw error;
    await db.rpc('update_my_profile', { p_full_name: null, p_clear_must_change: true }).catch(() => {});
    if (window.currentAdminRoleRow) window.currentAdminRoleRow.must_change_password = false;
    document.getElementById('profileNewPw1').value = '';
    document.getElementById('profileNewPw2').value = '';
    closeAdminProfileModal();
    showToast('เปลี่ยนรหัสผ่าน 6 หลักเรียบร้อยแล้ว');
  } catch (err) {
    showToast('เปลี่ยนรหัสผ่านไม่สำเร็จ: ' + err.message, true);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '🔐 บันทึกรหัสผ่าน 6 หลักใหม่'; }
  }
}

function openForceAdminPasswordModal(roleRow) {
  const nameInp = document.getElementById('forceProfileNameInput');
  const p1 = document.getElementById('forceNewPw1');
  const p2 = document.getElementById('forceNewPw2');
  const errEl = document.getElementById('forcePwErrorText');
  if (nameInp) nameInp.value = String(roleRow?.full_name || currentAdminUser?.user_metadata?.full_name || '').trim();
  if (p1) p1.value = '';
  if (p2) p2.value = '';
  if (errEl) { errEl.textContent = ''; errEl.classList.add('hidden'); }
  document.getElementById('forcePasswordChangeModal')?.classList.remove('hidden');
}

async function submitForceAdminPasswordChange() {
  const newName = String(document.getElementById('forceProfileNameInput')?.value || '').trim();
  const p1 = String(document.getElementById('forceNewPw1')?.value || '').trim();
  const p2 = String(document.getElementById('forceNewPw2')?.value || '').trim();
  const errEl = document.getElementById('forcePwErrorText');
  const btn = document.getElementById('forcePwSubmitBtn');

  const showErr = (m) => {
    if (errEl) { errEl.textContent = m; errEl.classList.remove('hidden'); }
    else showToast(m, true);
  };

  if (!/^[0-9]{6}$/.test(p1)) return showErr('กรุณากรอกรหัสผ่านใหม่เป็นตัวเลข 6 หลักเท่านั้น');
  if (p1 !== p2) return showErr('รหัสผ่าน 6 หลักทั้งสองช่องไม่ตรงกัน');

  if (btn) { btn.disabled = true; btn.textContent = 'กำลังบันทึก...'; }
  try {
    const { error } = await db.auth.updateUser({
      password: p1,
      data: newName ? { full_name: newName } : undefined
    });
    if (error) throw error;
    const rpcRes = await db.rpc('update_my_profile', {
      p_full_name: newName || null,
      p_clear_must_change: true
    });
    if (rpcRes.error && currentAdminUser?.id) {
      await db.from('user_roles').update({
        ...(newName ? { full_name: newName } : {}),
        must_change_password: false
      }).eq('user_id', currentAdminUser.id);
    }
    if (window.currentAdminRoleRow) {
      if (newName) window.currentAdminRoleRow.full_name = newName;
      window.currentAdminRoleRow.must_change_password = false;
    }
    updateAdminHeaderNameDisplay(currentAdminUser, window.currentAdminRoleRow);
    document.getElementById('forcePasswordChangeModal')?.classList.add('hidden');
    logAdminAudit('first_login_password_change', 'เปลี่ยนรหัสผ่าน 6 หลักครั้งแรกเรียบร้อย', null);
    showToast('ตั้งรหัสผ่าน 6 หลักใหม่เรียบร้อยแล้ว ยินดีต้อนรับเข้าสู่ระบบ!');
  } catch (err) {
    showErr('บันทึกรหัสผ่านไม่สำเร็จ: ' + err.message);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '🔐 บันทึกรหัส 6 หลัก & เข้าใช้งาน'; }
  }
}

// ---------------- 3. ระบบแบ่งหน้าตาราง (Pagination) ----------------
const paginationState = {
  students: { page: 1, pageSize: 50 },
  master: { page: 1, pageSize: 50 }
};

function paginateArrayAndRenderBar(items, key, barId, onChangeCb) {
  const total = items.length;
  const st = paginationState[key] || { page: 1, pageSize: 50 };
  const bar = document.getElementById(barId);
  if (total === 0) {
    if (bar) bar.innerHTML = '';
    return items;
  }
  const size = st.pageSize <= 0 ? total : st.pageSize;
  const totalPages = Math.max(1, Math.ceil(total / size));
  if (st.page > totalPages) st.page = totalPages;
  if (st.page < 1) st.page = 1;
  const start = (st.page - 1) * size;
  const end = Math.min(total, start + size);
  const sliced = items.slice(start, end);

  if (bar) {
    bar.innerHTML = `
      <div class="flex items-center gap-2">
        <span>แสดง <b>${start + 1}–${end}</b> จาก <b>${total}</b> คน</span>
        <select onchange="changeTablePageSize('${key}', this.value)" class="rounded-lg border border-slate-300 dark:border-slate-600 px-2 py-1 text-xs bg-white dark:bg-slate-800">
          <option value="50" ${st.pageSize === 50 ? 'selected' : ''}>50 / หน้า</option>
          <option value="100" ${st.pageSize === 100 ? 'selected' : ''}>100 / หน้า</option>
          <option value="0" ${st.pageSize === 0 ? 'selected' : ''}>แสดงทั้งหมด</option>
        </select>
      </div>
      <div class="flex items-center gap-1.5">
        <button type="button" onclick="changeTablePage('${key}', ${st.page - 1})" ${st.page <= 1 ? 'disabled' : ''} class="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-600 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-800">◀ ก่อนหน้า</button>
        <span class="px-2 font-semibold">หน้า ${st.page} / ${totalPages}</span>
        <button type="button" onclick="changeTablePage('${key}', ${st.page + 1})" ${st.page >= totalPages ? 'disabled' : ''} class="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-600 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-800">ถัดไป ▶</button>
      </div>
    `;
  }
  window._paginationCallbacks = window._paginationCallbacks || {};
  window._paginationCallbacks[key] = onChangeCb;
  return sliced;
}

function changeTablePage(key, nextPage) {
  if (!paginationState[key]) return;
  paginationState[key].page = Math.max(1, Number(nextPage) || 1);
  window._paginationCallbacks?.[key]?.();
}

function changeTablePageSize(key, nextSize) {
  if (!paginationState[key]) return;
  paginationState[key].pageSize = Number(nextSize) || 0;
  paginationState[key].page = 1;
  window._paginationCallbacks?.[key]?.();
}

// ---------------- 4. ระบบปีการศึกษา & เลื่อนชั้นทั้งโรงเรียน ----------------
function syncAcademicYearFilterDropdown(sessions) {
  const sel = document.getElementById('adminYearFilterSelect');
  if (!sel) return;
  const prev = sel.value || 'ALL';
  const years = Array.from(new Set((sessions || []).map(s => String(s.academic_year || '2569').trim()).filter(Boolean))).sort().reverse();
  if (!years.includes('2569')) years.unshift('2569');
  sel.innerHTML = '<option value="ALL">ทุกปีการศึกษา</option>' +
    years.map(y => `<option value="${escapeHtml(y)}">ปี ${escapeHtml(y)}</option>`).join('');
  sel.value = Array.from(sel.options).some(o => o.value === prev) ? prev : 'ALL';
}

function onAcademicYearFilterChange() {
  renderSessionDropdown();
  const sel = document.getElementById('adminSessionSelect');
  if (sel && sel.value && Number(sel.value) !== activeAdminSessionId) {
    switchAdminSession(sel.value);
  }
}

function computePromotedClassroom(room) {
  const raw = String(room || '').trim();
  const m = raw.match(/^(อ\.?|ป\.?|ม\.?|ปวช\.?|ปวส\.?)\s*(\d+)(\s*\/\s*\d+)?(.*)$/i);
  if (!m) return raw;
  const prefix = m[1];
  const grade = parseInt(m[2], 10);
  const section = m[3] || '';
  const tail = m[4] || '';
  const pClean = prefix.replace(/\.$/, '');
  const maxMap = { 'อ': 3, 'ป': 6, 'ม': 6, 'ปวช': 3, 'ปวส': 2 };
  const maxGrade = maxMap[pClean] || 6;
  if (grade >= maxGrade) {
    return `จบการศึกษา (${raw})`;
  }
  return `${prefix}${grade + 1}${section}${tail}`;
}

function openPromoteClassesModal() {
  if (!canManageMasterRoster()) return showToast('เฉพาะผู้ดูแลระบบประจำหรือผู้ดูแลระบบสูงสุดเท่านั้น', true);
  const previewEl = document.getElementById('promoteClassesPreviewList');
  const rooms = Array.from(new Set((masterRosterCache || []).map(s => String(s.classroom || 'ทั่วไป').trim()))).sort(compareClassrooms);
  if (!rooms.length) return showToast('ยังไม่มีรายชื่อในคลังกลางสำหรับเลื่อนชั้น', true);
  if (previewEl) {
    previewEl.innerHTML = rooms.map(r => {
      const next = computePromotedClassroom(r);
      const count = masterRosterCache.filter(s => String(s.classroom || 'ทั่วไป').trim() === r).length;
      const isGrad = next.startsWith('จบการศึกษา');
      return `<div class="flex items-center justify-between py-1 border-b dark:border-slate-700/60 last:border-0">
        <span class="font-semibold">${escapeHtml(r)} <span class="text-slate-400">(${count} คน)</span></span>
        <span class="font-bold ${isGrad ? 'text-amber-600' : 'text-emerald-600'}">→ ${escapeHtml(next)}</span>
      </div>`;
    }).join('');
  }
  document.getElementById('promoteClassesModal')?.classList.remove('hidden');
}

function closePromoteClassesModal() {
  document.getElementById('promoteClassesModal')?.classList.add('hidden');
}

async function executePromoteAllClasses() {
  if (!canManageMasterRoster()) return;
  if (!confirm('ยืนยันเลื่อนระดับชั้นนักเรียนทุกคนในคลังรายชื่อกลาง? (แนะนำให้ส่งออกไฟล์ Excel สำรองไว้ก่อน)')) return;
  const btn = document.getElementById('confirmPromoteClassesBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'กำลังเลื่อนชั้น...'; }
  try {
    const rooms = Array.from(new Set((masterRosterCache || []).map(s => String(s.classroom || 'ทั่วไป').trim())))
      .sort(compareClassrooms)
      .reverse(); // เลื่อนจากชั้นสูงสุดลงมาเพื่อไม่ให้ชนชื่อห้องซ้ำ!
    for (const r of rooms) {
      const nextRoom = computePromotedClassroom(r);
      if (nextRoom === r) continue;
      const { error } = await db
        .from('school_students')
        .update({ classroom: nextRoom, updated_at: new Date().toISOString() })
        .eq('classroom', r);
      if (error) throw error;
    }
    logAdminAudit('promote_classes', `เลื่อนระดับชั้นทั้งโรงเรียน (${rooms.length} ห้องเรียน)`, null);
    closePromoteClassesModal();
    await loadMasterRoster();
    showToast('เลื่อนระดับชั้นนักเรียนในคลังกลางเรียบร้อยแล้ว!');
  } catch (err) {
    showToast('เลื่อนชั้นไม่สำเร็จ: ' + err.message, true);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '✅ ยืนยันเลื่อนชั้นทั้งหมด'; }
  }
}

// ---------------- 5. Dashboard ภาพรวมทั้งโรงเรียน ----------------
async function loadSchoolOverviewDashboard() {
  if (!canManageMasterRoster()) return;
  const kpiEl = document.getElementById('schoolOverviewKpiGrid');
  const tbody = document.getElementById('schoolOverviewTableBody');
  if (tbody) tbody.innerHTML = '<tr><td colspan="7" class="px-3 py-6 text-center text-slate-400">กำลังโหลดข้อมูลภาพรวมทั้งโรงเรียน...</td></tr>';

  try {
    const [sessRes, stRes, respRes] = await Promise.all([
      db.from('survey_sessions').select('*').order('id', { ascending: false }),
      db.from('students').select('session_id'),
      db.from('responses').select('session_id')
    ]);
    const sessions = sessRes.data || [];
    const stCounts = {};
    (stRes.data || []).forEach(r => { stCounts[r.session_id] = (stCounts[r.session_id] || 0) + 1; });
    const respCounts = {};
    (respRes.data || []).forEach(r => { respCounts[r.session_id] = (respCounts[r.session_id] || 0) + 1; });

    const totalSessions = sessions.length;
    const openSessions = sessions.filter(s => s.is_open !== false).length;
    const totalStudents = (stRes.data || []).length;
    const totalResponses = (respRes.data || []).length;

    if (kpiEl) {
      kpiEl.innerHTML = `
        <div class="p-3 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-900">
          <div class="text-[11px] text-slate-500">รอบทั้งหมด</div>
          <div class="text-xl font-bold text-indigo-700 dark:text-indigo-300">${totalSessions}</div>
        </div>
        <div class="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900">
          <div class="text-[11px] text-slate-500">เปิดรับคำตอบอยู่</div>
          <div class="text-xl font-bold text-emerald-700 dark:text-emerald-300">${openSessions}</div>
        </div>
        <div class="p-3 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-900">
          <div class="text-[11px] text-slate-500">รายชื่อในทุกรอบรวม</div>
          <div class="text-xl font-bold text-sky-700 dark:text-sky-300">${totalStudents.toLocaleString()}</div>
        </div>
        <div class="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900">
          <div class="text-[11px] text-slate-500">คำตอบที่ส่งแล้วทั้งหมด</div>
          <div class="text-xl font-bold text-amber-700 dark:text-amber-300">${totalResponses.toLocaleString()}</div>
        </div>
      `;
    }

    if (tbody) {
      if (!sessions.length) {
        tbody.innerHTML = '<tr><td colspan="7" class="px-3 py-6 text-center text-slate-400">ยังไม่มีรอบในระบบ</td></tr>';
        return;
      }
      tbody.innerHTML = sessions.map(s => {
        const stC = stCounts[s.id] || 0;
        const rC = respCounts[s.id] || 0;
        const pct = stC > 0 ? Math.min(100, Math.round((rC / stC) * 100)) : 0;
        const modeLabel = s.session_type === 'quiz' ? '📝 ข้อสอบ' : s.session_type === 'satisfaction' ? '⭐ ประเมิน' : '👥 ใครเอ่ย';
        const statusHtml = s.is_open !== false
          ? '<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-700">เปิดรับอยู่</span>'
          : '<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-200 text-slate-600">ปิดแล้ว</span>';
        const ownerName = getTeacherDisplayNameForSession(s) || s.owner_email || '-';
        return `
          <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50">
            <td class="px-3 py-2 font-mono">${escapeHtml(s.academic_year || '2569')}</td>
            <td class="px-3 py-2 font-semibold">${escapeHtml(s.title || `#${s.id}`)}</td>
            <td class="px-3 py-2">${modeLabel}</td>
            <td class="px-3 py-2">${escapeHtml(ownerName)}</td>
            <td class="px-3 py-2 text-center">${statusHtml}</td>
            <td class="px-3 py-2 text-center font-semibold">${rC} / ${stC} <span class="text-[10px] text-slate-400">(${pct}%)</span></td>
            <td class="px-3 py-2 text-right">
              <button type="button" onclick="jumpToSessionFromOverview(${s.id})" class="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-semibold">เปิดรอบนี้</button>
            </td>
          </tr>
        `;
      }).join('');
    }
  } catch (err) {
    showToast('โหลดภาพรวมไม่สำเร็จ: ' + err.message, true);
  }
}

async function jumpToSessionFromOverview(sessionId) {
  const yearSel = document.getElementById('adminYearFilterSelect');
  if (yearSel) yearSel.value = 'ALL';
  renderSessionDropdown();
  await switchAdminSession(sessionId);
  switchTab('summary');
}
