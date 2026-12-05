function showToast(msg, isError = false) {
  const el = document.getElementById('toastBox');
  if (!el) return alert(msg);
  el.textContent = msg;
  el.classList.toggle('error', Boolean(isError));
  el.classList.add('show');
  clearTimeout(window.__resetToastTimer);
  window.__resetToastTimer = setTimeout(() => {
    el.classList.remove('show');
  }, 3400);
}

const db = window.supabaseClient;
let recoveryReady = false;

window.addEventListener('DOMContentLoaded', async () => {
  try {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const tokenHash = params.get('token_hash');
    const type = params.get('type');

    if (code && typeof db.auth.exchangeCodeForSession === 'function') {
      const { data, error } = await db.auth.exchangeCodeForSession(code);
      if (!error && data?.session) recoveryReady = true;
    } else if (tokenHash && type === 'recovery' && typeof db.auth.verifyOtp === 'function') {
      const { data, error } = await db.auth.verifyOtp({ token_hash: tokenHash, type: 'recovery' });
      if (!error && data?.session) recoveryReady = true;
    }

    const { data: { session } } = await db.auth.getSession();
    if (session) recoveryReady = true;

    db.auth.onAuthStateChange((event, sess) => {
      if (event === 'PASSWORD_RECOVERY' || sess) {
        recoveryReady = true;
      }
    });
  } catch (e) {}
});

async function updateNewPassword() {
  const p1 = document.getElementById('newPassword').value;
  const p2 = document.getElementById('confirmPassword').value;

  if (p1.length < 6) return showToast('รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร', true);
  if (p1 !== p2) return showToast('รหัสผ่านทั้ง 2 ช่องไม่ตรงกัน', true);

  const btn = document.getElementById('resetBtn');
  btn.disabled = true;
  btn.textContent = 'กำลังบันทึก...';

  const { data: { session } } = await db.auth.getSession();
  if (!session && !recoveryReady) {
    btn.disabled = false;
    btn.textContent = 'บันทึกรหัสผ่านใหม่';
    return showToast('ลิงก์รีเซ็ตรหัสผ่านหมดอายุหรือเปิดผิดวิธี กรุณากดลืมรหัสผ่านในหน้าแอดมินเพื่อส่งลิงก์ใหม่', true);
  }

  const { error } = await db.auth.updateUser({ password: p1 });
  btn.disabled = false;
  btn.textContent = 'บันทึกรหัสผ่านใหม่';

  if (error) {
    const msg = error.message.includes('Auth session missing')
      ? 'ไม่พบเซสชันรีเซ็ตรหัสผ่าน กรุณากดลิงก์จากอีเมลล่าสุดหรือส่งลิงก์ใหม่จากหน้าแอดมิน'
      : error.message;
    return showToast('เปลี่ยนรหัสผ่านไม่สำเร็จ: ' + msg, true);
  }

  showToast('เปลี่ยนรหัสผ่านเรียบร้อย! กำลังพาไปหน้าเข้าสู่ระบบ...');
  setTimeout(() => { window.location.href = 'admin.html'; }, 1800);
}
