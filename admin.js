const db = window.supabaseClient;
const QUESTIONS = window.APP_CONFIG.QUESTIONS;

let dashboardCache = null;
let votesChartInstance = null;
let parsedImportStudents = [];

window.onload = async () => {
  const { data: { session } } = await db.auth.getSession();
  if (session) {
    showDashboardUI(session.user.email);
  }
};

async function loginAdmin() {
  const email = document.getElementById('loginEmail').value.trim();
  const password = document.getElementById('loginPassword').value;
  if (!email || !password) return showToast('กรุณากรอกอีเมลและรหัสผ่าน');

  const btn = document.getElementById('loginBtn');
  btn.disabled = true;
  btn.textContent = 'กำลังเข้าสู่ระบบ...';

  const { data, error } = await db.auth.signInWithPassword({ email, password });
  btn.disabled = false;
  btn.textContent = 'เข้าสู่ระบบ';

  if (error) return showToast('เข้าสู่ระบบไม่สำเร็จ: ' + error.message);
  showDashboardUI(data.user.email);
}

async function logoutAdmin() {
  await db.auth.signOut();
  location.reload();
}

async function sendResetEmail() {
  const email = document.getElementById('loginEmail').value.trim();
  if (!email) return showToast('กรุณากรอกอีเมลในช่องด้านบนก่อนกดลืมรหัสผ่าน');

  const redirectTo = window.location.href.replace('admin.html', 'reset-password.html');
  const { error } = await db.auth.resetPasswordForEmail(email, { redirectTo });
  if (error) return showToast('ส่งลิงก์ไม่สำเร็จ: ' + error.message);
  showToast('ส่งลิงก์ตั้งรหัสผ่านใหม่ไปที่อีเมลแล้ว');
}

function showDashboardUI(email) {
  document.getElementById('adminEmailLabel').textContent = email;
  document.getElementById('loginBox').classList.add('hidden');
  document.getElementById('dashboardBox').classList.remove('hidden');
  document.getElementById('logoutBtn').classList.remove('hidden');
  loadDashboard();
}

function switchTab(tab) {
  ['summary', 'import', 'settings'].forEach(t => {
    document.getElementById('tab_' + t).classList.toggle('hidden', t !== tab);
    document.getElementById('tabBtn_' + t).classList.toggle('tab-active', t === tab);
  });
}

async function loadDashboard() {
  try {
    const [stRes, respRes, setRes] = await Promise.all([
      db.from('students').select('*'),
      db.from('responses').select('*'),
      db.from('survey_settings').select('*').eq('id', 1).single()
    ]);

    const students = (stRes.data || []).sort((a, b) => (parseInt(a.no) || 9999) - (parseInt(b.no) || 9999));
    const responses = respRes.data || [];
    const settings = setRes.data || { is_open: true, max_select: 3, allow_self_vote: false, allow_duplicate_submit: false };

    const submittedSet = new Set(responses.map(r => r.full_name));
    const notSubmitted = students.filter(s => !submittedSet.has(s.full_name));

    const counts = {};
    const initNick = (nick) => {
      if (!nick || nick === 'ไม่มี') return;
      if (!counts[nick]) counts[nick] = new Array(QUESTIONS.length).fill(0);
    };
    students.forEach(s => initNick((s.nickname || '').trim()));

    responses.forEach(r => {
      const ansArr = Array.isArray(r.answers) ? r.answers : [];
      ansArr.forEach((picks, qIdx) => {
        if (!Array.isArray(picks)) return;
        picks.forEach(nick => {
          if (!nick || nick === 'ไม่มี') return;
          initNick(nick);
          counts[nick][qIdx] += 1;
        });
      });
    });

    const leaderboard = Object.keys(counts).map(nick => ({
      nickname: nick,
      scores: counts[nick],
      total: counts[nick].reduce((a, b) => a + b, 0)
    })).sort((a, b) => b.total - a.total);

    const topByQuestion = QUESTIONS.map((qTitle, qIdx) => {
      let maxScore = 0;
      let winners = [];
      leaderboard.forEach(row => {
        const sc = row.scores[qIdx];
        if (sc > maxScore) { maxScore = sc; winners = [row.nickname]; }
        else if (sc === maxScore && sc > 0) { winners.push(row.nickname); }
      });
      return { question: qTitle, winners: maxScore > 0 ? winners.join(', ') : '-', score: maxScore };
    });

    dashboardCache = { leaderboard, topByQuestion };

    document.getElementById('statSubmitted').textContent = `${submittedSet.size} / ${students.length}`;
    document.getElementById('statPending').textContent = notSubmitted.length;

    if (notSubmitted.length > 0) {
      document.getElementById('pendingBox').classList.remove('hidden');
      document.getElementById('pendingList').textContent =
        notSubmitted.map(s => `${s.no ? s.no + '.' : ''}${s.full_name}${s.nickname ? ' (' + s.nickname + ')' : ''}`).join(', ');
    } else {
      document.getElementById('pendingBox').classList.add('hidden');
    }

    document.getElementById('topQuestionsList').innerHTML = topByQuestion.map(item => `
      <div class="flex items-center justify-between bg-slate-50 px-3 py-2 rounded-lg border border-slate-100">
        <span class="text-slate-700">${item.question}</span>
        <span class="font-semibold text-indigo-700 shrink-0 ml-2">${item.winners} (${item.score})</span>
      </div>
    `).join('');

    document.getElementById('leaderboardBody').innerHTML = leaderboard.map((row, i) => `
      <tr>
        <td class="px-3 py-2 text-slate-500">${i + 1}</td>
        <td class="px-3 py-2 font-medium text-slate-800">${row.nickname}</td>
        <td class="px-3 py-2 text-right font-bold text-indigo-600">${row.total}</td>
      </tr>
    `).join('');

    renderChart(leaderboard.slice(0, 10));

    document.getElementById('set_isOpen').checked = settings.is_open;
    document.getElementById('set_maxSelect').value = settings.max_select;
    document.getElementById('set_allowSelfVote').checked = settings.allow_self_vote;
    document.getElementById('set_allowDuplicateSubmit').checked = settings.allow_duplicate_submit;
  } catch (err) {
    showToast('โหลดข้อมูลไม่สำเร็จ: ' + err.message);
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

function exportSummaryExcel() {
  if (!dashboardCache) return;
  const headers = ['อันดับ', 'ชื่อเล่น'].concat(QUESTIONS.map((_, i) => 'ข้อ ' + (i + 1))).concat(['รวมโหวตทั้งหมด']);
  const rows = dashboardCache.leaderboard.map((r, i) => [i + 1, r.nickname].concat(r.scores).concat([r.total]));
  const ws = XLSX.utils.aoa_to_sheet([headers].concat(rows));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'สรุปผลคะแนน');
  XLSX.writeFile(wb, 'สรุปผลแบบสอบถามใครเอ่ย.xlsx');
}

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
      if (rows.length > 0 && (rows[0].join(' ').includes('ชื่อ') || rows[0].join(' ').includes('เลขที่'))) {
        startIdx = 1;
      }

      parsedImportStudents = [];
      for (let i = startIdx; i < rows.length; i++) {
        const r = rows[i];
        if (!r || r.length === 0) continue;
        const no = String(r[0] || '').trim();
        const full_name = String(r[1] || '').trim();
        const nickname = String(r[2] || '').trim();
        if (full_name) parsedImportStudents.push({ no, full_name, nickname });
      }

      if (parsedImportStudents.length === 0) {
        showToast('ไม่พบรายชื่อในไฟล์ กรุณาตรวจสอบรูปแบบคอลัมน์');
        return;
      }

      document.getElementById('importCountText').textContent = `พบรายชื่อทั้งหมด ${parsedImportStudents.length} คน`;
      document.getElementById('importPreviewBody').innerHTML = parsedImportStudents
        .slice(0, 50)
        .map(s => `
          <tr>
            <td class="px-3 py-1.5 text-slate-500">${s.no || '-'}</td>
            <td class="px-3 py-1.5 font-medium">${s.full_name}</td>
            <td class="px-3 py-1.5 text-slate-600">${s.nickname || '-'}</td>
          </tr>
        `).join('');
      document.getElementById('importPreviewBox').classList.remove('hidden');
    } catch (err) {
      showToast('อ่านไฟล์ไม่สำเร็จ: ' + err.message);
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
      const { error: delErr } = await db.from('students').delete().neq('id', 0);
      if (delErr) throw delErr;
    }

    const { error: upErr } = await db
      .from('students')
      .upsert(parsedImportStudents, { onConflict: 'full_name', ignoreDuplicates: mode === 'append' });

    if (upErr) throw upErr;

    showToast(`นำเข้ารายชื่อเรียบร้อย (${parsedImportStudents.length} รายการ)`);
    document.getElementById('studentFileInput').value = '';
    document.getElementById('importPreviewBox').classList.add('hidden');
    parsedImportStudents = [];
    loadDashboard();
  } catch (err) {
    showToast('ผิดพลาด: ' + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'ยืนยันนำเข้ารายชื่อลง Supabase';
  }
}

function downloadTemplate() {
  const csvContent = '\uFEFFเลขที่,ชื่อ-นามสกุล,ชื่อเล่น\n1,นายสมชาย ใจดี,ชาย\n2,นางสาวสมหญิง รักเรียน,หญิง\n';
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'ตัวอย่างรายชื่อนักเรียน.csv';
  a.click();
  URL.revokeObjectURL(url);
}

async function saveAdminSettings() {
  const btn = document.getElementById('saveSettingsBtn');
  btn.disabled = true;
  btn.textContent = 'กำลังบันทึก...';

  try {
    const { error } = await db.from('survey_settings').upsert({
      id: 1,
      is_open: document.getElementById('set_isOpen').checked,
      max_select: Math.max(1, Math.min(10, Number(document.getElementById('set_maxSelect').value) || 3)),
      allow_self_vote: document.getElementById('set_allowSelfVote').checked,
      allow_duplicate_submit: document.getElementById('set_allowDuplicateSubmit').checked
    });
    if (error) throw error;
    showToast('บันทึกการตั้งค่าเรียบร้อยแล้ว');
  } catch (err) {
    showToast('ผิดพลาด: ' + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = '💾 บันทึกการตั้งค่า';
  }
}

async function handleResetResponses() {
  if (!confirm('ยืนยันการล้างคำตอบทั้งหมด? ข้อมูลคำตอบเดิมจะหายถาวร')) return;
  try {
    const { error } = await db.from('responses').delete().neq('id', 0);
    if (error) throw error;
    showToast('ล้างคำตอบทั้งหมดเรียบร้อยแล้ว');
    loadDashboard();
  } catch (err) {
    showToast('ผิดพลาด: ' + err.message);
  }
}
