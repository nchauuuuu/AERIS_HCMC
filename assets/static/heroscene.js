/* Ảnh TP.HCM chọn theo khung giờ Asia/Ho_Chi_Minh.
   Không phải camera thời gian thực; thay ảnh theo thời gian địa phương. */
(function () {
  'use strict';
  const groups = {morning:'Buổi sáng',noon:'Buổi trưa',afternoon:'Buổi chiều',night:'Buổi tối'};
  const layerA = document.getElementById('hsA');
  const layerB = document.getElementById('hsB');
  if (!layerA || !layerB) return;
  const layers = [layerA,layerB];
  const failed = new Set();
  const photoCDN = id => `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?auto=compress&cs=tinysrgb&w=1920`;
  let photos = [];
  let period = document.documentElement.dataset.daypart || 'noon';
  let active = 0;
  let requestId = 0;
  const dateInVietnam = () => new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  function candidates() {
    const found = photos.filter(p => p.daypart === period && !failed.has(p.src));
    if (!found.length) return [];
    // Chọn một ảnh ổn định trong ngày, không đảo liên tục như trình chiếu.
    const date = dateInVietnam().replace(/\D/g,'');
    const i = Number(date.slice(-5)) % found.length;
    return found.slice(i).concat(found.slice(0,i));
  }
  function setPeriodLabel() {
    const label = document.getElementById('scenePeriodLabel');
    if (label) label.textContent = `${groups[period] || 'TP. Hồ Chí Minh'} · Ảnh thay theo giờ Việt Nam`;
  }
  function nextPhoto() {
    setPeriodLabel();
    const id = ++requestId;
    const list = candidates();
    if (!list.length) {
      // Offline use the calm gradient; never replace a photograph with fake city art.
      layers.forEach(el => el.replaceChildren());
      return;
    }
    function attempt(i) {
      if (id !== requestId || i >= list.length) return;
      const ph = list[i];
      const img = new Image();
      img.alt = ph.title || 'Quang cảnh TP. Hồ Chí Minh';
      img.decoding = 'async';
      img.onload = () => {
        if (id !== requestId) return;
        const incoming = 1 - active;
        layers[incoming].replaceChildren(img);
        layers[incoming].classList.add('is-on');
        layers[active].classList.remove('is-on');
        active = incoming;
      };
      img.onerror = () => {
        if (!img.dataset.cdnTried && /^\/photo\/(\d+)\.jpg$/.test(ph.src)) {
          img.dataset.cdnTried = '1';
          const m=ph.src.match(/^\/photo\/(\d+)\.jpg$/);
          img.src=photoCDN(m[1]);
          return;
        }
        failed.add(ph.src);attempt(i+1);
      };
      img.src = ph.src;
    }
    attempt(0);
  }
  async function refreshPhotos() {
    try {
      const response = await fetch('/api/photos',{cache:'no-store'});
      if (!response.ok) return;
      const json = await response.json();
      if (!Array.isArray(json.photos)) return;
      photos = json.photos.filter(p => typeof p.src === 'string' && /^\/photo\/[0-9]+\.jpg$/.test(p.src));
      failed.clear();
      nextPhoto();
    } catch (_) {
      // Giữ màu nền dự phòng, không hiển thị ảnh minh họa nhân tạo.
    }
  }
  document.addEventListener('aeris:daypart',e => {
    if (!e.detail || !groups[e.detail.name] || period === e.detail.name) return;
    period=e.detail.name;
    nextPhoto();
  });
  // Thử lại ảnh nếu mạng được nối sau khi khởi động ứng dụng.
  window.addEventListener('online',refreshPhotos);
  document.addEventListener('visibilitychange', () => {if (!document.hidden) refreshPhotos();});
  setPeriodLabel();
  refreshPhotos();
  window.AERIS_PHOTO_TEST = Object.freeze({getPeriod:()=>period,getCount:()=>photos.length});
})();
