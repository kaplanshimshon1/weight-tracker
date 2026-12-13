'use strict';
/* ===== הפעלה (נטען אחרון, אחרי כל הקבצים) ===== */
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
migrateLegacyActivity();
$('#setup-form').startDate.value = todayStr();
renderAll();
if (isLocked()) setTimeout(() => $('#lock-form').pin.focus(), 50);
