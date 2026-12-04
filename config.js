window.APP_CONFIG = {
  SUPABASE_URL: 'https://xylqvxweqzecylzmvvlt.supabase.co',
  SUPABASE_KEY: 'sb_publishable_8Ll5YjY3-9Ctw7N47J9evQ_WLqTOWg3',
  SITE_TITLE: 'แบบสอบถาม "ใครเอ่ย"',
  SITE_SUBTITLE: 'เลือกชื่อเพื่อนตามความรู้สึกจริง',
  QUESTIONS: [
    '1. ใครเอ่ยชอบช่วยเหลือเพื่อน',
    '2. ใครเอ่ยชอบทำงานกับเพื่อน',
    '3. ใครเอ่ยชอบช่วยเหลือครู',
    '4. ใครเอ่ยตรงต่อเวลา',
    '5. ใครเอ่ยแต่งกายเรียบร้อย',
    '6. ใครเอ่ยมีความรับผิดชอบ',
    '7. ใครเอ่ยมีความกล้าหาญ',
    '8. ใครเอ่ยพูดจาสุภาพ',
    '9. ใครเอ่ยพูดจามีเหตุผล',
    '10. ใครเอ่ยกล้าแสดงออก',
    '11. ใครเอ่ยชอบแสดงความคิดเห็น',
    '12. ใครเอ่ยเป็นคนอารมณ์เย็น',
    '13. ใครเอ่ยไม่ล้อเลียนเพื่อน',
    '14. ใครเอ่ยมีอารมณ์ขัน',
    '15. ใครเอ่ยชอบแบ่งปันของให้เพื่อน'
  ]
};

window.supabaseClient = window.supabase.createClient(
  window.APP_CONFIG.SUPABASE_URL,
  window.APP_CONFIG.SUPABASE_KEY
);

window.showToast = function (msg) {
  let t = document.getElementById('toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'toast';
    t.className = 'toast-box hidden';
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => t.classList.add('hidden'), 3000);
};
