window.APP_CONFIG = {
  SUPABASE_URL: 'https://xylqvxweqzecylzmvvlt.supabase.co',
  SUPABASE_KEY: 'sb_publishable_8Ll5YjY3-9Ctw7N47J9evQ_WLqTOWg3'
};

window.supabaseClient = window.supabase.createClient(
  window.APP_CONFIG.SUPABASE_URL,
  window.APP_CONFIG.SUPABASE_KEY
);

// Theme Manager (Dark / Light Mode)
window.initTheme = function () {
  const saved = localStorage.getItem('who_is_it_theme');
  if (saved === 'dark') {
    document.documentElement.classList.add('dark');
  }
};

window.toggleTheme = function () {
  const isDark = document.documentElement.classList.toggle('dark');
  localStorage.setItem('who_is_it_theme', isDark ? 'dark' : 'light');
  window.dispatchEvent(new Event('themechange'));
};

window.initTheme();

// แปลข้อความ Error ทางเทคนิคให้เป็นภาษาไทยที่เข้าใจง่าย
window.humanizeErrorMessage = function (rawMsg) {
  const s = String(rawMsg || '').trim();
  if (!s) return 'เกิดข้อผิดพลาดที่ไม่ทราบสาเหตุ กรุณาลองใหม่อีกครั้ง';
  const low = s.toLowerCase();

  if (low.includes('row-level security') || low.includes('rls') || low.includes('permission denied')) {
    if (low.includes('survey_sessions')) {
      return 'คุณไม่มีสิทธิ์สร้างหรือแก้ไขรอบนี้ (กรุณาติดต่อผู้ดูแลระบบสูงสุด หรือรัน SQL อัปเดตสิทธิ์ล่าสุด)';
    }
    if (low.includes('students')) {
      return 'คุณไม่มีสิทธิ์เพิ่มหรือแก้ไขรายชื่อนักเรียนในรอบนี้ (กรุณาติดต่อผู้ดูแลระบบสูงสุด)';
    }
    if (low.includes('school_students')) {
      return 'คุณไม่มีสิทธิ์แก้ไขคลังรายชื่อกลางของโรงเรียน (เฉพาะผู้ดูแลระบบประจำและผู้ดูแลระบบสูงสุด)';
    }
    if (low.includes('questions')) {
      return 'คุณไม่มีสิทธิ์เพิ่มหรือแก้ไขคำถามในรอบนี้';
    }
    if (low.includes('responses')) {
      return 'คุณไม่มีสิทธิ์แก้ไขหรือลบคำตอบในรอบนี้';
    }
    return 'คุณไม่มีสิทธิ์ทำรายการนี้ในเมนูหรือรอบนี้ (กรุณาติดต่อผู้ดูแลระบบสูงสุด)';
  }
  if (low.includes('duplicate key') || low.includes('unique constraint') || low.includes('already exists')) {
    return 'มีข้อมูลชื่อหรือรหัสนี้อยู่ในระบบแล้ว ไม่สามารถเพิ่มซ้ำได้';
  }
  if (low.includes('jwt expired') || low.includes('invalid jwt') || low.includes('refresh_token') || low.includes('not authenticated')) {
    return 'หมดเวลาเข้าสู่ระบบ กรุณากดออกจากระบบแล้วเข้าสู่ระบบใหม่อีกครั้ง';
  }
  if (low.includes('invalid login credentials')) {
    return 'อีเมลหรือรหัสผ่านไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง';
  }
  if (low.includes('failed to fetch') || low.includes('networkerror') || low.includes('network request failed') || low.includes('load failed')) {
    return 'ไม่สามารถเชื่อมต่ออินเทอร์เน็ตหรือฐานข้อมูลได้ กรุณาตรวจสอบสัญญาณแล้วลองใหม่';
  }
  if (low.includes('foreign key constraint')) {
    return 'ไม่สามารถลบหรือแก้ไขข้อมูลนี้ได้ เนื่องจากยังมีข้อมูลอื่นที่เชื่อมโยงอยู่';
  }
  if (low.includes('check constraint')) {
    return 'ข้อมูลที่กรอกไม่ตรงตามเงื่อนไขที่ระบบกำหนด กรุณาตรวจสอบค่าที่กรอกอีกครั้ง';
  }
  if (low.includes('column') && (low.includes('does not exist') || low.includes('schema cache'))) {
    return 'ฐานข้อมูลยังไม่ได้อัปเดตคอลัมน์ใหม่ กรุณารันคำสั่ง SQL ล่าสุดใน Supabase ก่อนใช้งาน';
  }
  if (low.includes('timeout') || low.includes('timed out')) {
    return 'การเชื่อมต่อใช้เวลานานเกินไป กรุณาลองใหม่อีกครั้ง';
  }
  return s;
};

// Toast Alert
window.showToast = function (msg, isError = false) {
  let t = document.getElementById('toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'toast';
    t.className = 'toast-box hidden';
    document.body.appendChild(t);
  }
  const finalMsg = isError ? window.humanizeErrorMessage(msg) : String(msg || '');
  t.textContent = finalMsg;
  t.style.background = isError ? '#DC2626' : '#0F172A';
  t.classList.remove('hidden');
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => t.classList.add('hidden'), isError ? 4600 : 3400);
};

// Register Service Worker for PWA
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
