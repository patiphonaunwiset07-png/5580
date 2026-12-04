const db = window.supabaseClient;
const QUESTIONS = window.APP_CONFIG.QUESTIONS;
const DRAFT_KEY = 'who_is_it_draft_v2';

let appData = { students: [], nicknames: [], submittedNames: [], config: {} };
let selectedStudent = null;
let userNickname = '';
let answers = QUESTIONS.map(() => []);

window.onload = async () => {
  document.getElementById('siteTitle').textContent = window.APP_CONFIG.SITE_TITLE;
  document.getElementById('siteSubtitle').textContent = window.APP_CONFIG.SITE_SUBTITLE;

  try {
    const [stRes, respRes, setRes] = await Promise.all([
      db.from('students').select('*').order('id', { ascending: true }),
      db.from('responses').select('full_name'),
      db.from('survey_settings').select('*').eq('id', 1).single()
    ]);

    if (stRes.error) throw stRes.error;
    if (respRes.error) throw respRes.error;

    const settings = setRes.data || { is_open: true, max_select: 3, allow_self_vote: false, allow_duplicate_submit: false };
    const students = (stRes.data || []).map(s => ({
      id: s.id,
      no: s.no || '',
      fullName: s.full_name,
      nickname: s.nickname || ''
    })).sort((a, b) => (parseInt(a.no) || 9999) - (parseInt(b.no) || 9999));

    const submittedNames = (respRes.data || []).map(r => r.full_name);
    const nicknameSet = new Set();
    students.forEach(s => { if (s.nickname) nicknameSet.add(s.nickname); });

    appData = {
      students,
      nicknames: Array.from(nicknameSet),
      submittedNames,
      config: {
        isOpen: settings.is_open,
        maxSelect: settings.max_select,
        allowSelfVote: settings.allow_self_vote,
        allowDuplicateSubmit: settings.allow_duplicate_submit
      }
    };

    initApp();
  } catch (err) {
    document.getElementById('loadingBox').innerHTML = `
      <p class="text-rose-600 text-sm font-medium">เชื่อมต่อฐานข้อมูลไม่สำเร็จ</p>
      <p class="text-xs text-slate-500 mt-1">${err.message}</p>
    `;
  }
};

function initApp() {
  document.getElementById('loadingBox').classList.add('hidden');
  if (!appData.config.isOpen) {
    document.getElementById('closedBox').classList.remove('hidden');
    return;
  }

  const select = document.getElementById('studentSelect');
  select.innerHTML = '<option value="">-- กรุณาเลือกชื่อของคุณ --</option>';
  appData.students.forEach((s, idx) => {
    const isDone = appData.submittedNames.includes(s.fullName);
    const opt = document.createElement('option');
    opt.value = idx;
    opt.textContent = `${s.no ? 'เลขที่ ' + s.no + ' - ' : ''}${s.fullName}${isDone ? ' (ส่งแล้ว)' : ''}`;
    if (isDone && !appData.config.allowDuplicateSubmit) opt.disabled = true;
    select.appendChild(opt);
  });

  restoreDraft();
  document.getElementById('step1').classList.remove('hidden');
}

function saveDraft() {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({
      fullName: selectedStudent ? selectedStudent.fullName : '',
      nickname: userNickname,
      answers
    }));
  } catch (e) {}
}

function restoreDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return;
    const draft = JSON.parse(raw);
    const idx = appData.students.findIndex(s => s.fullName === draft.fullName);
    if (idx !== -1 && (!appData.submittedNames.includes(draft.fullName) || appData.config.allowDuplicateSubmit)) {
      document.getElementById('studentSelect').value = idx;
      selectedStudent = appData.students[idx];
      document.getElementById('nicknameInput').value = draft.nickname || selectedStudent.nickname || '';
      if (Array.isArray(draft.answers) && draft.answers.length === QUESTIONS.length) {
        answers = draft.answers;
      }
    }
  } catch (e) {}
}

function onSelectStudent() {
  const idx = document.getElementById('studentSelect').value;
  if (idx === '') {
    selectedStudent = null;
    document.getElementById('nicknameInput').value = '';
    return;
  }
  selectedStudent = appData.students[Number(idx)];
  document.getElementById('nicknameInput').value = selectedStudent.nickname || '';
}

function startSurvey() {
  if (!selectedStudent) return showToast('กรุณาเลือกชื่อของคุณก่อน');
  userNickname = document.getElementById('nicknameInput').value.trim();
  if (!userNickname) return showToast('กรุณากรอกชื่อเล่นของคุณ');

  saveDraft();
  document.getElementById('respondentLabel').textContent =
    `${selectedStudent.no ? 'เลขที่ ' + selectedStudent.no + ' ' : ''}${selectedStudent.fullName} (${userNickname})`;
  document.getElementById('ruleHint').textContent =
    `เลือกได้สูงสุด ${appData.config.maxSelect} คนต่อข้อ` +
    (appData.config.allowSelfVote ? '' : ' • ไม่สามารถเลือกตัวเองได้');

  renderQuestions();
  document.getElementById('step1').classList.add('hidden');
  document.getElementById('step2').classList.remove('hidden');
  document.getElementById('progressContainer').classList.remove('hidden');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function backToStep1() {
  document.getElementById('step2').classList.add('hidden');
  document.getElementById('progressContainer').classList.add('hidden');
  document.getElementById('step1').classList.remove('hidden');
}

function renderQuestions() {
  const container = document.getElementById('questionsList');
  container.innerHTML = '';

  QUESTIONS.forEach((qText, qIdx) => {
    const card = document.createElement('div');
    card.id = `qCard_${qIdx}`;
    card.className = 'bg-white rounded-2xl shadow-sm p-4 border border-slate-200 transition';

    let chipsHtml = '';
    appData.nicknames.forEach(nick => {
      const isSelf = !appData.config.allowSelfVote && nick === userNickname;
      const isSelected = answers[qIdx].includes(nick);
      const cls = isSelf ? 'chip-disabled bg-slate-100 text-slate-400 border-slate-200'
        : isSelected ? 'chip-active' : 'bg-slate-50 hover:bg-indigo-50 text-slate-700 border-slate-200';
      chipsHtml += `<button type="button" ${isSelf ? 'disabled' : `onclick="togglePick(${qIdx}, '${escapeJs(nick)}')"`}
        class="chip text-xs font-medium px-3 py-1.5 rounded-full border ${cls}">${nick}</button>`;
    });

    const noneActive = answers[qIdx].includes('ไม่มี');
    chipsHtml += `<button type="button" onclick="toggleNone(${qIdx})"
      class="chip text-xs font-medium px-3 py-1.5 rounded-full border ${noneActive ? 'chip-none-active' : 'bg-white hover:bg-slate-100 text-slate-500 border-slate-300'}">ไม่มี</button>`;

    card.innerHTML = `
      <div class="flex items-start justify-between gap-2 mb-3">
        <h3 class="text-sm font-semibold text-slate-800">${qText}</h3>
        <span class="shrink-0 text-[11px] px-2 py-0.5 rounded-full ${answers[qIdx].length ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'}">
          ${answers[qIdx].length ? (noneActive ? 'ไม่มี' : answers[qIdx].length + '/' + appData.config.maxSelect) : 'ยังไม่เลือก'}
        </span>
      </div>
      <div class="flex flex-wrap gap-2">${chipsHtml}</div>
    `;
    container.appendChild(card);
  });
  updateProgress();
}

function togglePick(qIdx, nick) {
  let arr = answers[qIdx].filter(x => x !== 'ไม่มี');
  if (arr.includes(nick)) {
    arr = arr.filter(x => x !== nick);
  } else {
    if (arr.length >= appData.config.maxSelect) {
      showToast(`ข้อนี้เลือกได้สูงสุด ${appData.config.maxSelect} คน`);
      return;
    }
    arr.push(nick);
  }
  answers[qIdx] = arr;
  saveDraft();
  renderQuestions();
}

function toggleNone(qIdx) {
  answers[qIdx] = answers[qIdx].includes('ไม่มี') ? [] : ['ไม่มี'];
  saveDraft();
  renderQuestions();
}

function updateProgress() {
  const done = answers.filter(a => a.length > 0).length;
  document.getElementById('answeredCount').textContent = `${done} / ${QUESTIONS.length}`;
  document.getElementById('progressBar').style.width = `${(done / QUESTIONS.length) * 100}%`;
}

async function submitForm() {
  const missingIdx = answers.findIndex(a => a.length === 0);
  if (missingIdx !== -1) {
    const el = document.getElementById(`qCard_${missingIdx}`);
    el.classList.add('ring-2', 'ring-rose-500');
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    showToast(`กรุณาตอบข้อที่ ${missingIdx + 1} ให้ครบก่อนส่ง`);
    return;
  }

  const btn = document.getElementById('submitBtn');
  btn.disabled = true;
  btn.textContent = 'กำลังบันทึกข้อมูล...';

  try {
    if (!appData.config.allowDuplicateSubmit) {
      const { data: exist } = await db.from('responses').select('id').eq('full_name', selectedStudent.fullName).limit(1);
      if (exist && exist.length > 0) {
        showToast('รายชื่อนี้ได้ส่งแบบสอบถามไปแล้ว');
        btn.disabled = false;
        btn.textContent = 'ส่งแบบสอบถาม ✓';
        return;
      }
    }

    if (!selectedStudent.nickname && userNickname) {
      await db.from('students').update({ nickname: userNickname }).eq('id', selectedStudent.id);
    }

    const { error } = await db.from('responses').insert([{
      no: selectedStudent.no,
      full_name: selectedStudent.fullName,
      nickname: userNickname,
      answers
    }]);

    if (error) throw error;

    localStorage.removeItem(DRAFT_KEY);
    document.getElementById('step2').classList.add('hidden');
    document.getElementById('progressContainer').classList.add('hidden');
    document.getElementById('step3').classList.remove('hidden');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (err) {
    showToast('ส่งไม่สำเร็จ: ' + err.message);
    btn.disabled = false;
    btn.textContent = 'ส่งแบบสอบถาม ✓';
  }
}

function escapeJs(str) {
  return String(str).replace(/'/g, "\\'");
}
