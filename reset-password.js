const db = window.supabaseClient;

async function updateNewPassword() {
  const p1 = document.getElementById('newPassword').value;
  const p2 = document.getElementById('confirmPassword').value;

  if (p1.length < 6) return showToast('รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร', true);
  if (p1 !== p2) return showToast('รหัสผ่านทั้ง 2 ช่องไม่ตรงกัน', true);

  const btn = document.getElementById('resetBtn');
  btn.disabled = true;
  btn.textContent = 'กำลังบันทึก...';

  const { error } = await db.auth.updateUser({ password: p1 });
  btn.disabled = false;
  btn.textContent = 'บันทึกรหัสผ่านใหม่';

  if (error) return showToast('เปลี่ยนรหัสผ่านไม่สำเร็จ: ' + error.message, true);

  showToast('เปลี่ยนรหัสผ่านเรียบร้อย! กำลังพาไปหน้าเข้าสู่ระบบ...');
  setTimeout(() => { window.location.href = 'admin.html'; }, 1800);
}
