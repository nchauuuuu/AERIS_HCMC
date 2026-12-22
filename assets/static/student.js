/* Thông tin tác giả đọc từ tệp cấu hình nằm cạnh AERIS.exe. */
(async function () {
  try {
    const response = await fetch('/api/student', {cache:'no-store'});
    if (!response.ok) return;
    const d = await response.json();
    const set = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
    if (typeof d.student_name === 'string' && d.student_name.trim()) set('studentName', d.student_name.trim());
    if (typeof d.student_id === 'string' && d.student_id.trim()) { set('studentId', d.student_id.trim()); document.getElementById('studentIdRow').hidden = false; }
    if (typeof d.supervisor_name === 'string' && d.supervisor_name.trim()) set('supervisorName', d.supervisor_name.trim());
    if (typeof d.student_class === 'string' && d.student_class.trim()) { set('studentClass', d.student_class.trim()); document.getElementById('studentClassRow').hidden = false; }
    if (Number.isInteger(d.graduation_year)) set('copyrightYear', d.graduation_year);
  } catch (_) { /* no external config: use embedded display name */ }
})();
