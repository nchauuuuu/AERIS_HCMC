/* Local clock is always interpreted in Asia/Ho_Chi_Minh, independent of device timezone. */
(function () {
  'use strict';
  const TZ = 'Asia/Ho_Chi_Minh';
  const periods = {
    morning: {hello:'Chào buổi sáng!',icon:'☀'},
    noon: {hello:'Chào buổi trưa!',icon:'◉'},
    afternoon: {hello:'Chào buổi chiều!',icon:'◕'},
    night: {hello:'Chào buổi tối!',icon:'☾'}
  };
  let displayed = null;
  function sceneForMinutes(hour, minute) {
    const t = hour * 60 + minute;
    if (t >= 300 && t < 660) return 'morning';
    if (t >= 660 && t < 900) return 'noon';
    if (t >= 900 && t < 1080) return 'afternoon';
    return 'night';
  }
  function vietnamClock(date = new Date()) {
    const parts = new Intl.DateTimeFormat('en-GB', {timeZone:TZ,hourCycle:'h23',hour:'2-digit',minute:'2-digit'}).formatToParts(date);
    const value = key => Number(parts.find(p => p.type === key).value);
    const hour = value('hour'), minute = value('minute');
    return {hour,minute,formatted:`${String(hour).padStart(2,'0')}:${String(minute).padStart(2,'0')}`};
  }
  function updateClock() {
    const clock = vietnamClock();
    const intended = sceneForMinutes(clock.hour, clock.minute);
    document.getElementById('sceneClock').textContent = clock.formatted;
    document.getElementById('sceneModeLabel').textContent = 'Tự động theo giờ Việt Nam';
    if (intended === displayed) return;
    displayed = intended;
    const scene = periods[intended];
    document.documentElement.dataset.daypart = intended;
    document.getElementById('sceneGreeting').textContent = scene.hello;
    document.getElementById('sceneSymbol').textContent = scene.icon;
    document.querySelector('meta[name="theme-color"]').setAttribute('content','#ffffff');
    document.dispatchEvent(new CustomEvent('aeris:daypart',{detail:{name:intended}}));
  }
  function init() {
    updateClock();
    // Check every 15 seconds to update the displayed clock and daypart boundary.
    setInterval(updateClock, 15000);
    document.addEventListener('visibilitychange', () => {if (!document.hidden) updateClock();});
    window.addEventListener('focus', updateClock);
    window.addEventListener('pageshow', updateClock);
  }
  window.AERIS_THEME_TEST = Object.freeze({sceneForMinutes,vietnamClock,getDisplayed:()=>displayed,getChoice:()=>'auto'});
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',init); else init();
})();
