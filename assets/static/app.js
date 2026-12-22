/* AERIS HCMC. Mọi giá trị và biểu đồ lấy từ API cục bộ và các mô hình
 * đã huấn luyện. Không có số liệu "hiện tại" giả lập.
 */
'use strict';

const state = {
  overview: null,
  live: null,
  liveFailure: null,
  forecast: null,
  dataset: null,
  xai: null,
  diagnostics: null,
  page: 'overview',
  period: '90',
  hMetric: 'rmse',
};
const $ = (id) => document.getElementById(id);
const f2 = (x) => Number(x).toLocaleString('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const f1 = (x) => Number(x).toLocaleString('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const f0 = (x) => Number(x).toLocaleString('vi-VN', { maximumFractionDigits: 0 });
const fmtInt = (x) => Number(x).toLocaleString('vi-VN');
const pct = (x, d = 0) => `${(x * 100).toLocaleString('vi-VN', { minimumFractionDigits: d, maximumFractionDigits: d })}%`;
const escapeHTML = (s) => String(s).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

/* daypart.js đổi PALETTE.mint / PALETTE.navy theo buổi trong ngày. */
const PALETTE = {
  ink: '#13283d', muted: '#5b6878', navy: '#2d618e',
  mint: '#1bad91', mint2: '#70d9b9', grid: '#e9eef3', axis: '#5b6878'
};

/* Màu mô hình mang ý nghĩa: xanh lục = đối chứng, xanh dương = mô hình được chọn,
 * xám = các mô hình học sâu còn lại, nét đứt = mức tham chiếu. */
const MODEL_STYLE = {
  CatBoost:    { color: '#0d8a71', role: 'Đối chứng', width: 3 },
  TCN:         { color: '#2f5bd3', role: 'Học sâu, được chọn', width: 3 },
  Transformer: { color: '#6f7d8c', role: 'Học sâu', width: 1.8 },
  LSTM:        { color: '#98a3af', role: 'Học sâu', width: 1.8 },
  BiLSTM:      { color: '#bcc4cd', role: 'Học sâu', width: 1.8 },
  Persistence: { color: '#3d4753', role: 'Tham chiếu', width: 1.6, dash: 'dash' },
};
const MODEL_NAME = { Persistence: 'Giữ nguyên giá trị' };

/* Khoảng nồng độ PM2.5 theo thang VN_AQI (trung bình 24 giờ), dùng làm mức tham chiếu. */
const BANDS = [
  { min: 0,   max: 25,  label: 'Tốt',        color: '#2f9e5b' },
  { min: 25,  max: 50,  label: 'Trung bình', color: '#d6a419' },
  { min: 50,  max: 80,  label: 'Kém',        color: '#e2711d' },
  { min: 80,  max: 150, label: 'Xấu',        color: '#cc3a30' },
  { min: 150, max: 250, label: 'Rất xấu',    color: '#7b4aa0' },
  { min: 250, max: Infinity, label: 'Nguy hại', color: '#6a2233' },
];
const bandOf = (v) => BANDS.find((b) => v < b.max) || BANDS[BANDS.length - 1];
const bandRange = (b) => (b.max === Infinity ? `trên ${b.min}` : `${b.min}–${b.max}`);

const GROUPS = {
  'PM2.5':      { label: 'Lịch sử PM2.5', color: '#3b4fa8' },
  Meteorology:  { label: 'Khí tượng',     color: '#2a9d8f' },
  Time:         { label: 'Thời gian',     color: '#d08c2b' },
};
const FEATURE_LABELS = {
  pm25_avg: 'PM2.5 lịch sử', temperature_2m: 'Nhiệt độ',
  relative_humidity_2m: 'Độ ẩm tương đối', precipitation: 'Lượng mưa',
  wind_speed_10m: 'Tốc độ gió', surface_pressure: 'Áp suất bề mặt',
  boundary_layer_height: 'Độ cao lớp biên', wind_u: 'Gió Đông–Tây',
  wind_v: 'Gió Bắc–Nam', is_weekend: 'Ngày cuối tuần',
  month_sin: 'Chu kỳ tháng (1)', month_cos: 'Chu kỳ tháng (2)',
  hour_sin: 'Chu kỳ giờ (1)', hour_cos: 'Chu kỳ giờ (2)'
};

function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast.timeout);
  toast.timeout = setTimeout(() => el.classList.remove('show'), 3900);
}

function showError(msg) {
  const el = $('globalError');
  el.textContent = msg;
  el.hidden = false;
  toast(msg);
}

async function api(path, opts = {}) {
  $('loadingBar').classList.add('on');
  try {
    const response = await fetch(path, opts);
    let payload;
    try { payload = await response.json(); }
    catch { throw new Error('Máy chủ không trả về dữ liệu JSON hợp lệ.'); }
    if (!response.ok) {
      throw new Error(typeof payload.detail === 'string' ? payload.detail : `Lỗi máy chủ ${response.status}`);
    }
    $('globalError').hidden = true;
    return payload;
  } finally {
    $('loadingBar').classList.remove('on');
  }
}

/* ---------- Plotly helpers ---------- */
const narrow = () => window.innerWidth < 640;
const FONT = '"IBM Plex Sans", "Segoe UI", system-ui, sans-serif';
function axis(extra = {}) {
  return { showline: false, zeroline: false, gridcolor: PALETTE.grid, tickfont: { size: 15, color: PALETTE.axis },
    title: { font: { size: 15, color: PALETTE.axis } }, automargin: true, ...extra };
}
function plot(id, data, overrides = {}, config = {}) {
  if (!window.Plotly || !$(id)) return;
  const { xaxis, yaxis, ...rest } = overrides;
  const layout = {
    paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: 'rgba(0,0,0,0)',
    margin: { t: 12, b: 44, l: 52, r: 14 },
    font: { family: FONT, size: 15, color: PALETTE.axis },
    showlegend: false,
    hovermode: 'closest',
    hoverlabel: { font: { family: FONT, size: 16 }, bgcolor: '#13283d', bordercolor: '#13283d' },
    xaxis: axis(xaxis), yaxis: axis(yaxis),
    ...rest,
  };
  const args = { responsive: true, displayModeBar: false, scrollZoom: false, ...config };
  return Plotly.react(id, data, layout, args);
}
function axisTitle(text) { return { text, font: { size: 15, color: PALETTE.axis } }; }

/* Nền màu theo khoảng nồng độ, vẽ dưới dữ liệu. */
function bandShapes(ymax, xref = 'paper') {
  return BANDS.filter((b) => b.min < ymax).map((b) => ({
    type: 'rect', xref, yref: 'y', x0: 0, x1: 1, y0: b.min, y1: Math.min(b.max, ymax),
    fillcolor: b.color, opacity: 0.075, line: { width: 0 }, layer: 'below',
  }));
}

function bandChipHTML(v, withRange = true) {
  const b = bandOf(v);
  return `<i style="background:${b.color}"></i>Mức ${b.label.toLowerCase()}${withRange ? ` <span>(${bandRange(b)} µg/m³)</span>` : ''}`;
}
function setBandChip(id, v, withRange = true) { const el = $(id); if (el) el.innerHTML = bandChipHTML(v, withRange); }

function renderBandLegend(id) {
  const el = $(id);
  if (!el) return;
  el.innerHTML = BANDS.slice(0, 5).map((b) => `
    <div class="band-legend-item"><i style="background:${b.color}"></i><strong>${b.label}</strong><span>${bandRange(b)} µg/m³</span></div>`).join('');
}

/* ---------- Dữ liệu mô hình ---------- */
function modelRows() {
  const m = state.overview.metrics;
  const ref = state.overview.reference;
  const rows = Object.values(m).map((x) => ({ ...x, key: x.model }));
  rows.sort((a, b) => a.rmse - b.rmse);
  return { rows, ref: ref ? { ...ref, key: 'Persistence' } : null };
}
const nameOf = (r) => MODEL_NAME[r.key] || r.model;

function scaleFor(values) {
  const lo = Math.floor(Math.min(...values)) - 1;
  const hi = Math.ceil(Math.max(...values)) + 1;
  return { lo, hi, pos: (v) => ((v - lo) / (hi - lo)) * 100 };
}

/* ---------- Biểu đồ dự báo ---------- */
function forecastTraces(payload) {
  const history = payload.history;
  const future = payload.forecast;
  const boundary = history[history.length - 1];
  const color = (MODEL_STYLE[payload.model] || MODEL_STYLE.TCN).color;
  const range = [...history.map((r) => r.pm25), ...future.map((r) => r.pm25)];
  const hasActual = future[0].actual !== null && future[0].actual !== undefined;
  if (hasActual) range.push(...future.map((r) => r.actual));
  const ymax = Math.max(45, Math.ceil(Math.max(...range) * 1.15 / 5) * 5);
  const traces = [
    {
      x: history.map((r) => r.t), y: history.map((r) => r.pm25), type: 'scatter', mode: 'lines', name: 'Quan trắc',
      line: { color: PALETTE.navy, width: 2.4, shape: 'spline', smoothing: 0.4 },
      hovertemplate: '%{x|%H:%M %d/%m}<br><b>%{y:.1f} µg/m³</b> quan trắc<extra></extra>',
    },
    {
      x: [boundary.t, ...future.map((r) => r.t)], y: [boundary.pm25, ...future.map((r) => r.pm25)],
      type: 'scatter', mode: 'lines+markers', name: 'Dự báo',
      line: { color, width: 3, shape: 'spline', smoothing: 0.3 },
      marker: { color: ['rgba(0,0,0,0)', ...future.map((r) => bandOf(r.pm25).color)], size: [0, 9, 9, 9, 9, 9, 9], line: { color: color, width: 1.5 } },
      hovertemplate: '%{x|%H:%M %d/%m}<br><b>%{y:.1f} µg/m³</b> dự báo<extra></extra>',
    },
  ];
  if (hasActual) {
    traces.push({
      x: [boundary.t, ...future.map((r) => r.t)],
      y: [boundary.pm25, ...future.map((r) => r.actual)],
      type: 'scatter', mode: 'lines+markers', name: 'Thực tế',
      line: { color: '#3d4753', width: 1.8, dash: 'dot' }, marker: { color: '#3d4753', size: 5 },
      hovertemplate: '%{x|%H:%M %d/%m}<br><b>%{y:.1f} µg/m³</b> thực tế<extra></extra>',
    });
  }
  return { traces, boundary, future, ymax, hasActual };
}

function forecastPlot(plotId, payload, compact = false) {
  if (!payload) return;
  const { traces, boundary, future, ymax } = forecastTraces(payload);
  return plot(plotId, traces, {
    margin: { t: compact ? 10 : (narrow() ? 24 : 34), b: !compact && narrow() ? 70 : 40, l: 50, r: 14 },
    xaxis: { type: 'date', tickformat: '%H:%M\n%d/%m', dtick: 12 * 3600000, showgrid: false },
    yaxis: { title: axisTitle(compact ? '' : 'PM2.5 (µg/m³)'), range: [0, ymax], dtick: ymax > 100 ? 25 : 10 },
    shapes: [
      ...bandShapes(ymax),
      { type: 'rect', xref: 'x', yref: 'paper', x0: boundary.t, x1: future[future.length - 1].t, y0: 0, y1: 1, fillcolor: '#ffffff', opacity: 0.45, line: { width: 0 }, layer: 'below' },
      { type: 'line', xref: 'x', yref: 'paper', x0: boundary.t, x1: boundary.t, y0: 0, y1: 1, line: { color: '#3d4753', width: 1.2, dash: 'dot' } },
    ],
    annotations: compact ? [] : [{ x: boundary.t, y: 1, xref: 'x', yref: 'paper', text: 'Bắt đầu dự báo', font: { size: 13, color: '#3d4753' }, showarrow: false, xanchor: 'right', yanchor: 'bottom', xshift: -6 }],
    showlegend: !compact,
    legend: narrow() ? { orientation: 'h', x: 0, y: -0.2, font: { size: 14, color: PALETTE.ink } } : { orientation: 'h', x: 0, y: 1.12, font: { size: 14, color: PALETTE.ink } },
    hovermode: 'x unified',
  });
}

/* ---------- Tổng quan ---------- */
function renderRanking() {
  const { rows, ref } = modelRows();
  const vals = rows.map((r) => r.rmse).concat(ref ? [ref.rmse] : []);
  const sc = scaleFor(vals);
  const refPos = ref ? sc.pos(ref.rmse) : null;
  const line = (r, isRef = false) => {
    const st = MODEL_STYLE[r.key] || MODEL_STYLE.Transformer;
    return `<div class="dot-row ${isRef ? 'is-ref' : ''} ${r.key === 'TCN' || r.key === 'CatBoost' ? 'is-key' : ''}">
      <span class="dot-name">${escapeHTML(nameOf(r))}</span>
      <span class="dot-track">${refPos !== null ? `<i class="dot-refline" style="left:${refPos}%"></i>` : ''}<i class="dot-fill" style="width:${sc.pos(r.rmse)}%;background:${st.color}"></i><b class="dot" style="left:${sc.pos(r.rmse)}%;background:${st.color}"></b></span>
      <span class="dot-value num">${f2(r.rmse)}</span></div>`;
  };
  $('overviewModelBars').innerHTML = rows.map((r) => line(r)).join('') + (ref ? line(ref, true) : '') +
    `<div class="dot-axis"><span>${sc.lo}</span><span>${sc.hi} µg/m³</span></div>`;
}

function deltaText(delta) {
  if (Math.abs(delta) < 0.05) return 'gần như không đổi';
  return `${delta > 0 ? 'tăng' : 'giảm'} ${f1(Math.abs(delta))}`;
}

function liveOverviewPlot(live, modelForecast) {
  const history = live.history || [];
  const external = live.external_forecast || [];
  const modeled = modelForecast && modelForecast.forecast ? modelForecast.forecast : [];
  const predicted = modeled.length ? modeled : external;
  const title = modeled.length ? 'Dự báo AERIS · TCN' : 'Dự báo khí quyển · CAMS';
  const traces = [
    {x: history.map(p=>p.t),y:history.map(p=>p.pm25),name:'CAMS — các giờ gần đây',type:'scatter',mode:'lines',line:{color:'#225a8b',width:3,shape:'spline',smoothing:.25}},
    {x: [history[history.length-1]?.t,...predicted.map(p=>p.t)], y:[history[history.length-1]?.pm25,...predicted.map(p=>p.pm25)], name:title,type:'scatter',mode:'lines+markers',line:{color:'#159a82',width:3,shape:'spline',smoothing:.25},marker:{size:7,color:'#159a82'}}
  ];
  if (predicted.length && history.length && window.Plotly) {
    // Remove the offline placeholder before Plotly mounts the live chart.
    const chartHost=$('overviewForecastChart');
    if (chartHost.querySelector('.live-pending')) chartHost.replaceChildren();
    const values=[...history,...predicted].map(p=>p.pm25);
    const ymax=Math.max(35,Math.ceil(Math.max(...values)*1.18/10)*10);
    plot('overviewForecastChart',traces,{
      xaxis:{type:'date',tickformat:'%H:%M\n%d/%m',showgrid:false},
      yaxis:{title:axisTitle('PM2.5 (µg/m³)'),range:[0,ymax]},
      shapes: bandShapes(ymax),
      showlegend:true,
      legend:{orientation:'h',x:0,y:1.19,font:{size:15}},
      margin:{t:45,b:55,l:64,r:15},hovermode:'x unified'
    });
    $('overviewChartDetails').textContent=modeled.length
      ? 'Dữ liệu nền CAMS · Dự báo 6 giờ do TCN đã huấn luyện của AERIS suy luận từ 48 giờ đầu vào mới.'
      : 'PM2.5 ước tính và dự báo của CAMS. Chưa đủ 48 giờ khí tượng đồng bộ để chạy TCN.';
    $('overviewChartLegend').textContent='Dữ liệu mới từ CAMS / Open-Meteo · Giờ Việt Nam (UTC+7)';
  } else {
    $('overviewChartDetails').textContent='Dữ liệu mới đã có, chưa đủ điểm cho đồ thị dự báo 6 giờ.';
  }
}

// Chỉ số AQI Mỹ và các nồng độ CAMS giữ nguyên đơn vị của API.
// Không quy đổi PM2.5 một giờ thành AQI, cũng không dùng AQI+ của IQAir.
function renderAirQuality(live) {
  const air = live?.current_air || {};
  const weather = live?.current_weather || {};
  const usable = v => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  const set = (id, value, decimals = 1) => {
    if (!$(id)) return;
    $(id).textContent = usable(value) ? Number(value).toLocaleString('vi-VN', {minimumFractionDigits: decimals,maximumFractionDigits: decimals}) : '—';
  };
  set('aqiValue',air.us_aqi,0);
  set('aqPM25',air.pm2_5);
  set('aqPM10',air.pm10);
  set('aqOzone',air.ozone);
  set('aqNO2',air.nitrogen_dioxide);
  set('aqSO2',air.sulphur_dioxide);
  set('aqCO',air.carbon_monoxide);
  set('aqTemp',weather.temperature_c);
  set('aqHumidity',weather.humidity_percent,0);
  set('aqWind',weather.wind_kmh);
  set('aqUV',air.uv_index);
  $('aqDataTime').textContent = live?.origin_local
    ? `Cập nhật theo nguồn: ${live.origin_local} (UTC+7)`
    : (state.liveFailure ? 'Chưa kết nối được nguồn dữ liệu' : 'Đang đồng bộ theo giờ Việt Nam…');
  const aqi = air.us_aqi;
  const segments = [
    {max:50,name:'Tốt',code:'good'},
    {max:100,name:'Trung bình',code:'moderate'},
    {max:150,name:'Kém cho nhóm nhạy cảm',code:'sensitive'},
    {max:200,name:'Xấu',code:'unhealthy'},
    {max:300,name:'Rất xấu',code:'very-unhealthy'},
    {max:Infinity,name:'Nguy hại',code:'hazardous'},
  ];
  const category=usable(aqi)?segments.find(r=>aqi<=r.max):null;
  const status=$('aqiStatus');
  status.textContent = category ? category.name : (state.liveFailure ? 'Chưa có dữ liệu' : 'Đang cập nhật');
  status.dataset.level = category?.code || 'pending';
  const bar=document.querySelector('.aq-spectrum > span');
  if (bar) bar.style.left=category?`${Math.max(1,Math.min(99,aqi/300*100))}%`:'0%';
}

function renderOverview() {
  if (!state.overview) return;
  const {metrics}=state.overview;
  const ref=state.overview.reference;
  $('kpiRMSE').textContent=f2(metrics.TCN.rmse);
  if(ref) $('kpiRMSEFoot').textContent=`Trên tập kiểm tra lịch sử · Thấp hơn ${pct(1-metrics.TCN.rmse/ref.rmse)} so với dự báo giữ nguyên`;
  renderRanking();
  const live=state.live;
  renderAirQuality(live);
  if (!live) {
    $('heroTimestamp').textContent='Đang chờ dữ liệu';
    $('heroPM').textContent='—';
    $('heroBand').textContent='';
    $('liveSourceNote').textContent=state.liveFailure?'Chưa kết nối được nguồn PM2.5 mới.':'Đang tải dữ liệu từ nguồn CAMS / Open-Meteo…';
    $('overviewSubheading').textContent=state.liveFailure?'Không kết nối được nguồn dữ liệu mới. Các trang nghiên cứu vẫn có thể sử dụng.':'Đang đồng bộ PM2.5 mới nhất theo giờ Việt Nam.';
    ['kpiObserved','kpiNext','kpiPeak'].forEach(id=>$(id).textContent='—');
    ['kpiObservedBand','kpiNextBand','kpiPeakBand'].forEach(id=>$(id).textContent='');
    $('kpiObservedFoot').textContent=state.liveFailure?'Cần Internet để cập nhật':'Đang cập nhật';
    $('kpiNextFoot').textContent=state.liveFailure?'Chưa có dữ liệu dự báo':'Đang cập nhật';
    $('kpiPeakFoot').textContent=state.liveFailure?'Chưa có dữ liệu dự báo':'Đang cập nhật';
    $('overviewChartDetails').textContent=state.liveFailure?'Không có dữ liệu trực tuyến. Vui lòng kiểm tra Internet và nhấn tải lại.':'Đang kết nối dữ liệu trực tuyến…';
    $('overviewChartLegend').textContent='';
    $('overviewForecastChart').innerHTML='<div class="live-pending">Chưa có dữ liệu PM2.5 mới để hiển thị.</div>';
    return;
  }
  const model=live.model_forecast || null;
  const future=model?.forecast?.length?model.forecast:(live.external_forecast||[]);
  const now=live.latest;
  $('heroTimestamp').textContent=live.origin_local;
  $('heroPM').textContent=f1(now);
  setBandChip('heroBand',now,false);
  $('liveSourceNote').textContent='PM2.5 ước tính từ CAMS / Open-Meteo · không phải số đo trạm.';
  $('overviewSubheading').textContent='Dữ liệu ước tính từ mô hình khí quyển, cập nhật tự động theo nguồn CAMS. Dự báo AERIS được tính khi đủ đầu vào.';
  $('kpiObserved').textContent=f1(now);
  setBandChip('kpiObservedBand',now,false);
  $('kpiObservedFoot').textContent=`Mốc nguồn: ${live.origin_local}`;
  $('kpiNextLabel').textContent=model?'TCN dự báo sau 1 giờ':'CAMS dự báo sau 1 giờ';
  $('kpiPeakLabel').textContent=model?'TCN: cao nhất trong 6 giờ':'CAMS: cao nhất trong 6 giờ';
  if(future.length){
    const f=future[0];
    $('kpiNext').textContent=f1(f.pm25);
    setBandChip('kpiNextBand',f.pm25,false);
    $('kpiNextFoot').textContent=`${f.t.slice(11,16)} · ${deltaText(f.pm25-now)} µg/m³`;
    const peak=future.reduce((a,b)=>b.pm25>a.pm25?b:a,future[0]);
    $('kpiPeak').textContent=f1(peak.pm25);
    setBandChip('kpiPeakBand',peak.pm25,false);
    $('kpiPeakFoot').textContent=`Lúc ${peak.t.slice(11,16)} · dự báo 6 giờ`;
  } else {
    ['kpiNext','kpiPeak'].forEach(id=>$(id).textContent='—');
    $('kpiNextFoot').textContent='Dữ liệu 6 giờ tiếp theo chưa sẵn sàng';
    $('kpiPeakFoot').textContent='Dữ liệu 6 giờ tiếp theo chưa sẵn sàng';
  }
  liveOverviewPlot(live,model);
}

async function loadLiveOverview() {
  try {
    const payload=await fetch('/api/live',{cache:'no-store'});
    const res=await payload.json();
    if(!payload.ok) throw new Error(res.detail||'Không thể đồng bộ dữ liệu');
    state.live=res;state.liveFailure=null;
    if ($('forecastMode').value==='live' && res.model_forecast && $('forecastModel').value==='TCN') {state.forecast=res.model_forecast;if(state.page==='forecast')renderForecast();}
  } catch(e) {
    state.live=null;state.liveFailure=e.message;
  }
  if(state.page==='overview') renderOverview();
}

/* ---------- Dự báo ---------- */
function renderForecast() {
  const p = state.forecast;
  if (!p) return;
  const last = p.history[p.history.length - 1].pm25;
  const st = MODEL_STYLE[p.model] || MODEL_STYLE.TCN;
  const hasActual = p.forecast[0].actual !== null && p.forecast[0].actual !== undefined;
  $('forecastContext').textContent = p.context === 'live_cams_model_input' ? 'Dữ liệu PM2.5 mới từ CAMS / Open-Meteo (không phải quan trắc trạm)' : p.context === 'held_out_test_replay' ? 'Mẫu từ tập kiểm tra, có giá trị thực để so sánh' :
    (p.context === 'uploaded_csv' ? 'Dự báo từ tệp CSV đã tải lên' : 'Mốc cuối của bộ dữ liệu lịch sử');
  $('forecastOrigin').textContent = p.origin_local;
  const peak = Math.max(...p.forecast.map((f) => f.pm25));
  const end = p.forecast[5].pm25;
  const move = Math.abs(end - last) < 0.05 ? 'gần như giữ nguyên ở' : (end > last ? 'tăng lên' : 'giảm còn');
  let summary = `${p.model_display}: từ ${f1(last)} µg/m³ lúc bắt đầu, PM2.5 ${move} ${f1(end)} µg/m³ sau 6 giờ; cao nhất ${f1(peak)} µg/m³ (mức ${bandOf(peak).label.toLowerCase()}).`;
  if (hasActual) summary += ` Sai số tuyệt đối trung bình của mẫu này: ${f2(p.sample_error_mae)} µg/m³.`;
  $('forecastSummary').textContent = summary;
  $('forecastChartCaption').textContent = p.is_live
    ? 'Cửa sổ 48 giờ sử dụng PM2.5 ước tính khí quyển CAMS và dữ liệu thời tiết Open-Meteo; đầu ra là dự báo của mô hình AERIS. Chưa kiểm định ngoài miền nguồn dữ liệu.'
    : hasActual
    ? 'Đường chấm là 6 giá trị quan trắc thực của mẫu kiểm tra, dùng để so với dự báo.'
    : 'Không có giá trị thực của 6 giờ sau mốc cuối, vì bộ dữ liệu kết thúc tại đây.';
  $('sideModelName').textContent = p.model_display;
  $('forecastTiles').innerHTML = p.forecast.map((f) => {
    const b = bandOf(f.pm25);
    const d = f.pm25 - last;
    const err = hasActual ? f.pm25 - f.actual : null;
    return `<div class="tile" style="--band:${b.color}">
      <div class="tile-time"><strong>+${f.horizon} giờ</strong><span>${escapeHTML(f.t.slice(11, 16))}</span></div>
      <div class="tile-value num">${f1(f.pm25)}</div>
      <div class="tile-band"><i></i>${b.label}</div>
      <div class="tile-foot">${hasActual
        ? `Thực tế <b class="num">${f1(f.actual)}</b>, lệch <b class="num">${err > 0 ? '+' : '−'}${f1(Math.abs(err))}</b>`
        : `<span class="${d >= 0 ? 'up' : 'down'}">${d >= 0 ? '▲' : '▼'} ${f1(Math.abs(d))}</span> so với hiện tại`}</div>
    </div>`;
  }).join('');
  document.querySelector('.forecast-board').style.setProperty('--model', st.color);
  forecastPlot('forecastChart', p, false);
}

async function updateForecast() {
  try {
    const model = $('forecastModel').value;
    const mode = $('forecastMode').value;
    const index = Number($('sampleIndex').value);
    state.forecast = await api(`/api/forecast?model=${encodeURIComponent(model)}&mode=${mode}&sample_index=${index}`);
    $('sideModelName').textContent = state.forecast.model_display;
    if (state.page === 'overview') renderOverview();
    if (state.page === 'forecast') renderForecast();
    toast(`Đã dự báo bằng ${model} tại ${state.forecast.origin_local}.`);
  } catch (err) { showError(err.message); }
}

function downloadText(filename, text, type = 'text/csv') {
  const blob = new Blob(['﻿', text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}

function downloadForecast() {
  if (!state.forecast) return;
  const rows = ['model,origin_utc,horizon,forecast_local,pm25_pred_ug_m3,pm25_actual_ug_m3'];
  const payload = state.forecast;
  for (const x of payload.forecast) rows.push([
    payload.model, payload.origin_utc, x.horizon, x.t, x.pm25, x.actual ?? ''
  ].join(','));
  downloadText(`PM25_HCMC_${payload.model}_6h.csv`, rows.join('\n'));
}

/* ---------- Đánh giá mô hình ---------- */
function renderVerdict(rows, ref) {
  const best = rows[0];
  const tcn = rows.find((r) => r.key === 'TCN');
  const tcnRank = rows.indexOf(tcn) + 1;
  const gains = rows.map((r) => 1 - r.rmse / ref.rmse);
  const gMin = Math.min(...gains), gMax = Math.max(...gains);
  $('modelVerdict').innerHTML = `
    <div class="verdict-item" style="--accent:${MODEL_STYLE[best.key].color}">
      <strong class="num">${f2(best.rmse)}</strong>
      <p><b>${escapeHTML(best.key)}</b> (${MODEL_STYLE[best.key].role.toLowerCase()}) có sai số thấp nhất trên tập kiểm tra.</p>
    </div>
    <div class="verdict-item" style="--accent:${MODEL_STYLE.TCN.color}">
      <strong class="num">${f2(tcn.rmse)}</strong>
      <p><b>TCN</b>, mô hình học sâu được chọn bằng tập kiểm định, đứng thứ ${tcnRank}/${rows.length} trên tập kiểm tra.</p>
    </div>
    <div class="verdict-item" style="--accent:#3d4753">
      <strong class="num">${f0(gMin * 100)}–${f0(gMax * 100)}%</strong>
      <p>Mức giảm RMSE của các mô hình so với dự báo giữ nguyên giá trị hiện tại (${f2(ref.rmse)} µg/m³).</p>
    </div>`;
}

function renderLeaderboard(rows, ref) {
  const sc = scaleFor(rows.map((r) => r.rmse).concat([ref.rmse]));
  const refPos = sc.pos(ref.rmse);
  const row = (r, rank) => {
    const st = MODEL_STYLE[r.key];
    const isRef = r.key === 'Persistence';
    const gain = 1 - r.rmse / ref.rmse;
    return `<tr class="${isRef ? 'is-ref' : ''} ${r.key === 'TCN' ? 'is-selected' : ''} ${rank === 1 ? 'is-best' : ''}">
      <td class="c-rank num">${isRef ? '' : rank}</td>
      <td><div class="lb-model"><i style="background:${st.color}"></i><div><strong>${escapeHTML(nameOf(r))}</strong><span>${st.role}</span></div></div></td>
      <td class="c-scale"><div class="lb-scale"><span class="lb-track"><i class="dot-refline" style="left:${refPos}%"></i><i class="lb-fill" style="width:${sc.pos(r.rmse)}%;background:${st.color}"></i></span><b class="num">${f2(r.rmse)}</b></div></td>
      <td class="num">${f2(r.mae)}</td>
      <td class="num">${f2(r.r2)}</td>
      <td class="num">${f2(r.val_rmse)}</td>
      <td class="num ${isRef ? 'muted' : 'gain'}">${isRef ? 'mốc so sánh' : `−${pct(gain, 1)}`}</td>
    </tr>`;
  };
  $('modelTable').innerHTML = rows.map((r, i) => row(r, i + 1)).join('') + row(ref, 0);
  const seeds = rows.filter((r) => r.key !== 'CatBoost').map((r) => r.seed);
  $('modelTableNote').textContent = `Thang thanh ngang: ${sc.lo}–${sc.hi} µg/m³; vạch xám là mức giữ nguyên. Mô hình học sâu huấn luyện một lần (khởi tạo ${[...new Set(seeds)].join(', ')}); CatBoost khởi tạo ${state.overview.metrics.CatBoost.seed}. Dự báo giữ nguyên: ŷ(t+h) = y(t), không huấn luyện, tính trên đúng ${fmtInt(ref.n_test)} mốc kiểm tra.`;
}

function horizonTraces(all, key) {
  const field = key === 'rmse' ? 'per_horizon_rmse' : 'per_horizon_mae';
  // vẽ mô hình nhạt trước, mô hình chính sau để nằm trên cùng
  const order = ['BiLSTM', 'LSTM', 'Transformer', 'Persistence', 'CatBoost', 'TCN'];
  return order.map((k) => all.find((r) => r.key === k)).filter(Boolean).map((m) => {
    const st = MODEL_STYLE[m.key];
    return {
      type: 'scatter', mode: 'lines+markers', name: nameOf(m), x: [1, 2, 3, 4, 5, 6], y: m[field],
      line: { color: st.color, width: st.width, dash: st.dash || 'solid' },
      marker: { size: st.width > 2 ? 7 : 4, color: st.color },
      hovertemplate: `<b>${escapeHTML(nameOf(m))}</b><br>sau %{x} giờ: %{y:.2f} µg/m³<extra></extra>`,
    };
  });
}

function renderModelCharts(rows, ref) {
  const all = [...rows, ref];
  plot('horizonChart', horizonTraces(all, state.hMetric), {
    xaxis: { title: axisTitle('Giờ dự báo'), tickvals: [1, 2, 3, 4, 5, 6], ticktext: ['+1', '+2', '+3', '+4', '+5', '+6'], showgrid: false },
    yaxis: { title: axisTitle(`${state.hMetric.toUpperCase()} (µg/m³)`), rangemode: 'normal' },
    margin: { t: 10, b: 48, l: 56, r: 12 },
  });
  const keyOrder = ['TCN', 'CatBoost', 'Transformer', 'LSTM', 'BiLSTM', 'Persistence'];
  $('horizonKey').innerHTML = keyOrder.map((k) => all.find((r) => r.key === k)).filter(Boolean).map((r) =>
    `<span><i class="${r.key === 'Persistence' ? 'dash' : ''}" style="--c:${MODEL_STYLE[r.key].color}"></i>${escapeHTML(nameOf(r))}</span>`).join('');

  const gains = rows.map((m) => ({ m, g: m.per_horizon_rmse.map((v, i) => (1 - v / ref.per_horizon_rmse[i]) * 100) }));
  const order = ['BiLSTM', 'LSTM', 'Transformer', 'CatBoost', 'TCN'];
  plot('gainChart', order.map((k) => gains.find((x) => x.m.key === k)).filter(Boolean).map(({ m, g }) => {
    const st = MODEL_STYLE[m.key];
    return {
      type: 'scatter', mode: 'lines+markers', name: m.model, x: [1, 2, 3, 4, 5, 6], y: g,
      line: { color: st.color, width: st.width }, marker: { size: st.width > 2 ? 7 : 4, color: st.color },
      hovertemplate: `<b>${escapeHTML(m.model)}</b><br>sau %{x} giờ: %{y:.1f}%<extra></extra>`,
    };
  }), {
    xaxis: { title: axisTitle('Giờ dự báo'), tickvals: [1, 2, 3, 4, 5, 6], ticktext: ['+1', '+2', '+3', '+4', '+5', '+6'], showgrid: false },
    yaxis: { title: axisTitle('Giảm RMSE so với giữ nguyên (%)'), ticksuffix: '%', zeroline: true, zerolinecolor: '#3d4753', zerolinewidth: 1.2 },
    margin: { t: 10, b: 48, l: 60, r: 12 },
  });
  const worseAt1 = gains.filter((x) => x.g[0] < 0).map((x) => x.m.model);
  const at6 = gains.map((x) => x.g[5]);
  let txt = `Ở giờ thứ sáu, các mô hình giảm ${f0(Math.min(...at6))}–${f0(Math.max(...at6))}% sai số so với giữ nguyên: lợi ích của mô hình tăng dần theo tầm dự báo.`;
  if (worseAt1.length) txt = `Ở giờ đầu tiên, ${worseAt1.join(', ')} có sai số cao hơn cách giữ nguyên (${f2(ref.per_horizon_rmse[0])} µg/m³), vì PM2.5 thay đổi chậm trong một giờ. ` + txt;
  $('gainInsight').textContent = txt;
}

function renderModels() {
  const { rows, ref } = modelRows();
  if (!ref) return;
  renderVerdict(rows, ref);
  renderLeaderboard(rows, ref);
  renderModelCharts(rows, ref);
}

async function loadDiagnostics() {
  try {
    const model = $('diagnosticsModel').value;
    const horizon = Number($('diagnosticsHorizon').value);
    const threshold = Number($('diagnosticsThreshold').value);
    const p = await api(`/api/diagnostics?model=${model}&horizon=${horizon}&threshold=${threshold}`);
    state.diagnostics = p;
    if (state.page === 'models') renderDiagnostics();
  } catch (err) { showError(err.message); }
}

function renderDiagnostics() {
  const d = state.diagnostics;
  if (!d) return;
  const m = [
    ['Độ chính xác', d.accuracy, 'Tỷ lệ giờ được xếp đúng nhóm'],
    ['Điểm F1', d.f1, 'Cân bằng giữa báo đúng và bỏ sót giờ vượt ngưỡng'],
    ['Hệ số MCC', d.mcc, 'Tương quan dự báo–thực tế, từ −1 đến 1'],
    ['Diện tích ROC', d.auroc, 'Khả năng xếp giờ vượt ngưỡng lên trên'],
    ['Diện tích PR', d.auprc, 'Độ chính xác trung bình khi tăng độ phủ'],
  ];
  $('classificationMetrics').innerHTML = m.map(([name, value, hint]) => `<div class="metric-pill"><span>${name}</span><strong class="num">${value === null ? '—' : f2(value)}</strong><small>${hint}</small></div>`).join('');
  const color = (MODEL_STYLE[d.model] || MODEL_STYLE.TCN).color;
  plot('rocPrChart', [
    { type: 'scatter', mode: 'lines', name: `Đường ROC (${f2(d.auroc)})`, x: d.roc.map((p) => p.x), y: d.roc.map((p) => p.y), line: { color, width: 2.6 }, hovertemplate: 'Báo nhầm %{x:.2f}, phát hiện %{y:.2f}<extra></extra>' },
    { type: 'scatter', mode: 'lines', name: `Đường chính xác – độ phủ (${f2(d.auprc)})`, x: d.pr.map((p) => p.x), y: d.pr.map((p) => p.y), line: { color: '#d08c2b', width: 2.6 }, hovertemplate: 'Độ phủ %{x:.2f}, chính xác %{y:.2f}<extra></extra>' },
    { type: 'scatter', mode: 'lines', name: 'Ngẫu nhiên', x: [0, 1], y: [0, 1], line: { color: '#bcc4cd', width: 1, dash: 'dot' }, hoverinfo: 'skip' },
  ], {
    xaxis: { title: axisTitle('Tỷ lệ báo nhầm (ROC) / Độ phủ (PR)'), range: [0, 1] },
    yaxis: { title: axisTitle('Tỷ lệ phát hiện (ROC) / Độ chính xác (PR)'), range: [0, 1.02] },
    legend: { orientation: 'v', x: 0, y: -0.24, yanchor: 'top', font: { size: 14, color: PALETTE.ink } }, showlegend: true,
    margin: { t: 10, b: 120, l: 64, r: 10 },
  });
  const [[tn, fp], [fn, tp]] = d.confusion;
  $('confusionCaption').textContent = `${d.model}, dự báo sau ${d.horizon} giờ, ngưỡng ${d.threshold_ug_m3} µg/m³. Có ${pct(d.prevalence, 1)} số giờ thực sự vượt ngưỡng.`;
  const total = tn + fp + fn + tp;
  const cell = (n, cls, label) => `<div class="cm-cell ${cls}" style="--share:${(n / total).toFixed(3)}"><strong class="num">${fmtInt(n)}</strong><small>${label}</small></div>`;
  $('confusionBox').innerHTML = `
    <div class="cm">
      <div></div><div class="cm-col">Dự báo không vượt</div><div class="cm-col">Dự báo vượt</div>
      <div class="cm-row">Thực tế không vượt</div>${cell(tn, 'ok', 'Đúng: không vượt')}${cell(fp, 'bad', 'Báo động nhầm')}
      <div class="cm-row">Thực tế vượt</div>${cell(fn, 'bad', 'Bỏ sót')}${cell(tp, 'ok', 'Đúng: vượt ngưỡng')}
    </div>
    <div class="confusion-footer">Tổng ${fmtInt(d.n)} giờ của tập kiểm tra.</div>`;
}

/* ---------- XAI ---------- */
async function loadXAI() {
  try {
    const horizon = Number($('xaiHorizon').value);
    const method = $('xaiMethod').value;
    state.xai = await api(`/api/xai?horizon=${horizon}&method=${method}`);
    if (state.page === 'xai') renderXAI();
  } catch (err) { showError(err.message); }
}

function renderXAI() {
  const x = state.xai;
  if (!x) return;
  const method = $('xaiMethod').value === 'IG' ? 'Gradient tích phân' : 'SHAP';
  const horizon = Number($('xaiHorizon').value);
  $('xaiSamples').textContent = fmtInt(x.manifest.observations_explained);
  $('xaiSpearman').textContent = f2(x.manifest.mean_feature_spearman);
  $('xaiShareTitle').textContent = `Tỷ trọng đóng góp theo nhóm biến, dự báo sau ${horizon} giờ (${method})`;

  const sums = {};
  for (const p of x.features) sums[p.group] = (sums[p.group] || 0) + p.importance;
  const total = Object.values(sums).reduce((a, b) => a + b, 0) || 1;
  $('xaiGroupShare').innerHTML = Object.keys(GROUPS).filter((g) => sums[g]).map((g) => {
    const s = sums[g] / total;
    return `<div class="share-seg" style="flex:${s};--c:${GROUPS[g].color}"><span class="share-label"><b class="num">${pct(s)}</b> ${GROUPS[g].label}</span></div>`;
  }).join('');

  const top = [...x.features].reverse();
  plot('xaiFeatureChart', [{
    type: 'bar', orientation: 'h', y: top.map((p) => `${FEATURE_LABELS[p.feature] || p.feature}  `), x: top.map((p) => p.importance),
    marker: { color: top.map((p) => (GROUPS[p.group] || GROUPS.Time).color), cornerradius: 3 },
    customdata: top.map((p) => (GROUPS[p.group] || GROUPS.Time).label),
    hovertemplate: '<b>%{y}</b> (%{customdata})<br>%{x:.4f} µg/m³<extra></extra>',
  }], {
    margin: { t: 6, b: 48, l: 150, r: 14 },
    xaxis: { title: axisTitle('Trị tuyệt đối đóng góp (µg/m³)') },
    yaxis: { showgrid: false, tickfont: { size: 14, color: PALETTE.ink } },
  });

  const hm = x.heatmap;
  const positive = hm.z.flat().filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  const saturation = positive[Math.floor(0.98 * (positive.length - 1))] || 1;
  const maxLag = Math.max(...hm.lags);
  const ticks = [maxLag, 36, 24, 12, 6, 0].filter((v, i, a) => v <= maxLag && a.indexOf(v) === i);
  plot('xaiHeatmapChart', [{
    type: 'heatmap', x: hm.lags.map((l) => -l), y: hm.features.map((f) => `${FEATURE_LABELS[f] || f}  `), z: hm.z,
    zmin: 0, zmax: saturation, xgap: 1, ygap: 1,
    colorscale: [[0, '#f3f5fa'], [0.3, '#c3cdee'], [0.65, '#6278cc'], [1, '#1d2b72']],
    colorbar: { title: { text: 'µg/m³', font: { size: 11 } }, thickness: 10, len: 0.8, tickfont: { size: 10 }, outlinewidth: 0 },
    hovertemplate: '<b>%{y}</b><br>%{customdata} giờ trước thời điểm dự báo<br>%{z:.4f} µg/m³<extra></extra>',
    customdata: hm.features.map(() => hm.lags),
  }], {
    margin: { t: 6, b: 50, l: 150, r: 6 },
    xaxis: { title: axisTitle('Giờ trước thời điểm dự báo'), tickvals: ticks.map((v) => -v), ticktext: ticks.map((v) => (v === 0 ? 'Hiện tại' : `${v}`)), showgrid: false },
    yaxis: { showgrid: false, tickfont: { size: 14, color: PALETTE.ink } },
  });

  const agreement = x.agreement;
  const lo = Math.min(0.8, Math.floor(Math.min(...agreement.map((a) => a.spearman)) * 20) / 20);
  plot('xaiAgreementChart', [{
    type: 'scatter', mode: 'lines+markers+text', x: agreement.map((a) => a.horizon), y: agreement.map((a) => a.spearman),
    text: agreement.map((a) => f2(a.spearman)), textposition: 'top center', textfont: { size: 14, color: PALETTE.ink },
    line: { color: '#3b4fa8', width: 2 }, marker: { size: 9, color: '#3b4fa8', line: { color: '#fff', width: 2 } },
    hovertemplate: 'Sau %{x} giờ: ρ = %{y:.3f}<extra></extra>',
  }], {
    xaxis: { title: axisTitle('Giờ dự báo'), tickvals: [1, 2, 3, 4, 5, 6], ticktext: ['+1', '+2', '+3', '+4', '+5', '+6'], showgrid: false },
    yaxis: { title: axisTitle('Tương quan thứ hạng'), range: [lo, 1.03], tickformat: '.2f' },
    margin: { t: 10, l: 58, r: 10, b: 48 },
  });

  const data = x.faithfulness;
  const series = [['SHAP', 'Che theo SHAP', '#3b4fa8'], ['IG', 'Che theo IG', '#2a9d8f'], ['Random', 'Che ngẫu nhiên', '#bcc4cd']];
  const val = (h, name) => {
    const s = data.find((d) => d.horizon === h && d.method === (name === 'Random' ? 'IG' : name));
    return s ? (name === 'Random' ? s.random_delta_mae : s.top10_delta_mae) : null;
  };
  plot('xaiFaithfulnessChart', series.map(([name, label, color]) => ({
    type: 'bar', name: label, x: [1, 2, 3, 4, 5, 6], y: [1, 2, 3, 4, 5, 6].map((h) => val(h, name)),
    marker: { color, cornerradius: 2 }, hovertemplate: `${label}<br>sau %{x} giờ: +%{y:.2f} µg/m³<extra></extra>`,
  })), {
    barmode: 'group', bargap: 0.28, bargroupgap: 0.08,
    xaxis: { title: axisTitle('Giờ dự báo'), tickvals: [1, 2, 3, 4, 5, 6], ticktext: ['+1', '+2', '+3', '+4', '+5', '+6'], showgrid: false },
    yaxis: { title: axisTitle('MAE tăng thêm (µg/m³)') },
    legend: { orientation: 'h', x: 0, y: 1.16, font: { size: 14, color: PALETTE.ink } }, showlegend: true,
    margin: { t: 36, l: 58, r: 10, b: 48 },
  });
  const xaiMean = [1, 2, 3, 4, 5, 6].map((h) => (val(h, 'SHAP') + val(h, 'IG')) / 2).reduce((a, b) => a + b, 0) / 6;
  const rndMean = [1, 2, 3, 4, 5, 6].map((h) => val(h, 'Random')).reduce((a, b) => a + b, 0) / 6;
  $('faithInsight').textContent = `Che 10 ô quan trọng nhất làm MAE tăng trung bình ${f2(xaiMean)} µg/m³, trong khi che 10 ô ngẫu nhiên chỉ tăng ${f2(rndMean)} µg/m³ (gấp khoảng ${f0(xaiMean / Math.max(rndMean, 1e-6))} lần). Các ô được hai phương pháp xếp hạng cao thực sự ảnh hưởng đến dự báo.`;
}

/* ---------- Dữ liệu ---------- */
async function loadDataset() {
  try {
    if (!state.dataset) state.dataset = await api('/api/dataset');
    if (state.page === 'data') renderDataset();
  } catch (err) { showError(err.message); }
}

function renderDataset() {
  if (!state.dataset) return;
  const d = state.dataset;
  const meta = state.overview.dataset;
  $('dataRows').textContent = fmtInt(meta.n_rows);
  $('dataGaps').textContent = fmtInt(meta.n_gap);
  $('dataMissing').textContent = fmtInt(meta.missing_hours);
  const daily = d.daily.slice(state.period === 'all' ? 0 : -Number(state.period));
  const ymax = Math.max(60, Math.ceil(Math.max(...daily.map((x) => x.pm25)) * 1.12 / 10) * 10);
  plot('dataTrendChart', [{
    type: 'scatter', mode: 'lines', x: daily.map((x) => x.day), y: daily.map((x) => x.pm25),
    line: { color: PALETTE.navy, width: 2, shape: 'spline', smoothing: 0.3 },
    hovertemplate: '%{x|%d/%m/%Y}<br><b>%{y:.1f} µg/m³</b><extra></extra>',
  }], {
    xaxis: { type: 'date', tickformat: '%d/%m\n%Y', showgrid: false },
    yaxis: { title: axisTitle('PM2.5 (µg/m³)'), range: [0, ymax] },
    shapes: bandShapes(ymax),
    margin: { t: 10, b: 48, l: 56, r: 12 },
  });
  plot('dataHistogramChart', [{
    type: 'bar', x: d.histogram.map((x) => (x.min + x.max) / 2), y: d.histogram.map((x) => x.count),
    width: d.histogram.map((x) => x.max - x.min - 0.5),
    marker: { color: d.histogram.map((x) => bandOf((x.min + x.max) / 2).color), line: { width: 0 } },
    hovertemplate: '%{x:.0f} µg/m³<br><b>%{y} giờ</b><extra></extra>',
  }], {
    xaxis: { title: axisTitle('PM2.5 (µg/m³)'), showgrid: false },
    yaxis: { title: axisTitle('Số giờ') },
    margin: { t: 10, b: 48, l: 56, r: 12 },
  });
  renderBandLegend('bandLegendData');
  const hourly = d.hourly;
  const hmax = Math.max(...hourly.map((r) => r.pm25));
  const peakHour = hourly.find((r) => r.pm25 === hmax);
  plot('dataHourlyChart', [{
    type: 'scatter', mode: 'lines+markers', x: hourly.map((r) => r.hour), y: hourly.map((r) => r.pm25),
    line: { color: PALETTE.navy, width: 2.6, shape: 'spline', smoothing: 0.5 },
    marker: { size: 7, color: hourly.map((r) => bandOf(r.pm25).color), line: { color: PALETTE.navy, width: 1 } },
    hovertemplate: '%{x}:00<br><b>%{y:.1f} µg/m³</b><extra></extra>',
  }], {
    xaxis: { title: axisTitle('Giờ trong ngày (giờ Việt Nam)'), tickvals: [0, 3, 6, 9, 12, 15, 18, 21], ticktext: ['0h', '3h', '6h', '9h', '12h', '15h', '18h', '21h'], showgrid: false },
    yaxis: { title: axisTitle('PM2.5 (µg/m³)'), rangemode: 'tozero' },
    annotations: peakHour ? [{ x: peakHour.hour, y: peakHour.pm25, text: `Cao nhất lúc ${peakHour.hour}h: ${f1(peakHour.pm25)}`, showarrow: true, arrowhead: 0, ax: 40, ay: -26, font: { size: 14, color: PALETTE.ink }, arrowcolor: '#9aa5b1' }] : [],
    margin: { t: 16, b: 48, l: 56, r: 12 },
  });
  plot('dataMonthlyChart', [{
    type: 'bar', x: d.monthly.map((r) => r.month), y: d.monthly.map((r) => r.pm25),
    marker: { color: d.monthly.map((r) => bandOf(r.pm25).color), cornerradius: 3 },
    text: d.monthly.map((r) => f1(r.pm25)), textposition: 'outside', textfont: { size: 12, color: PALETTE.axis },
    hovertemplate: '%{x}<br><b>%{y:.1f} µg/m³</b><extra></extra>',
  }], {
    xaxis: { title: axisTitle('Tháng'), type: 'category', tickangle: -35, showgrid: false },
    yaxis: { title: axisTitle('PM2.5 trung bình (µg/m³)'), range: [0, Math.max(...d.monthly.map((r) => r.pm25)) * 1.18] },
    margin: { t: 18, b: 64, l: 56, r: 12 },
  });
}

/* ---------- Điều hướng ---------- */
const TITLES = { overview: 'Tổng quan', forecast: 'Dự báo 6 giờ', models: 'Đánh giá mô hình', xai: 'Giải thích mô hình', data: 'Khám phá dữ liệu', method: 'Phương pháp' };
async function navigate(name) {
  if (!(name in TITLES)) return;
  state.page = name;
  document.body.dataset.page = name;
  document.querySelectorAll('.page-panel').forEach((el) => el.classList.toggle('active', el.id === `page-${name}`));
  document.querySelectorAll('[data-nav]').forEach((el) => {
    const current = el.dataset.nav === name;
    el.classList.toggle('active', current);
    if (current) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current');
  });
  if ($('breadcrumbCurrent')) $('breadcrumbCurrent').textContent = TITLES[name];
  $('sidebar').classList.remove('mobile-open');
  window.scrollTo({ top: 0, behavior: 'auto' });
  if (!state.overview) return;
  if (name === 'overview') renderOverview();
  if (name === 'forecast') renderForecast();
  if (name === 'models') { renderModels(); if (!state.diagnostics) await loadDiagnostics(); else renderDiagnostics(); }
  if (name === 'xai') { if (!state.xai) await loadXAI(); else renderXAI(); }
  if (name === 'data') { if (!state.dataset) await loadDataset(); else renderDataset(); }
}

function stopLocalServer() {
  if (!window.confirm('Tắt AERIS trên máy này?')) return;
  fetch('/api/shutdown', { method: 'POST', headers: { 'X-AERIS-Action': 'shutdown' } })
    .then(() => {
      document.body.innerHTML = '<main style="min-height:100vh;display:grid;place-items:center;background:#0b253a;color:#e4fff3;font-family:\'IBM Plex Sans\',Segoe UI,sans-serif"><div style="text-align:center;padding:32px"><h1 style="font-size:32px">AERIS đã dừng.</h1><p style="color:#9bc9c4">Mở lại AERIS.exe để dùng tiếp.</p></div></main>';
    }).catch((err) => showError('Không thể dừng máy chủ: ' + err.message));
}

function setupListeners() {
  $('shutdownButton').addEventListener('click', stopLocalServer);
  document.querySelectorAll('[data-nav]').forEach((el) => el.addEventListener('click', () => navigate(el.dataset.nav)));
  document.querySelectorAll('[data-goto]').forEach((el) => el.addEventListener('click', () => navigate(el.dataset.goto)));
  $('menuToggle').addEventListener('click', () => {
    const open = $('sidebar').classList.toggle('mobile-open');
    $('menuToggle').setAttribute('aria-expanded', String(open));
    $('menuToggle').setAttribute('aria-label', open ? 'Đóng menu' : 'Mở menu');
  });
  new MutationObserver(() => {
    const open = $('sidebar').classList.contains('mobile-open');
    $('menuToggle').setAttribute('aria-expanded', String(open));
    $('menuToggle').setAttribute('aria-label', open ? 'Đóng menu' : 'Mở menu');
  }).observe($('sidebar'), {attributes: true, attributeFilter: ['class']});
  $('forecastRun').addEventListener('click', updateForecast);
  $('forecastModel').addEventListener('change', updateForecast);
  $('forecastMode').addEventListener('change', () => {
    $('sampleWrap').hidden = $('forecastMode').value !== 'test'; updateForecast();
  });
  $('sampleIndex').addEventListener('input', () => {
    $('sampleCounter').textContent = `${Number($('sampleIndex').value) + 1} / 1557`;
  });
  $('sampleIndex').addEventListener('change', updateForecast);
  $('downloadForecast').addEventListener('click', downloadForecast);
  $('csvUpload').addEventListener('change', () => {
    const f = $('csvUpload').files[0];
    $('csvName').textContent = f ? f.name : 'Chưa chọn tệp';
  });
  $('uploadRun').addEventListener('click', async () => {
    const f = $('csvUpload').files[0];
    if (!f) { toast('Chọn một tệp CSV trước.'); return; }
    try {
      state.forecast = await api(`/api/forecast/upload?model=${encodeURIComponent($('forecastModel').value)}`,
        { method: 'POST', headers: { 'Content-Type': 'text/csv' }, body: f });
      renderForecast();
      $('uploadMessage').textContent = `Đã đọc ${f.name}. Dự báo tại ${state.forecast.origin_local} (giờ Việt Nam).`;
      toast('Đã dự báo từ tệp CSV.');
    } catch (err) { $('uploadMessage').textContent = err.message; showError(err.message); }
  });
  $('diagnosticsThreshold').addEventListener('input', () => { $('thresholdValue').textContent = $('diagnosticsThreshold').value; });
  $('diagnosticsThreshold').addEventListener('change', loadDiagnostics);
  $('diagnosticsRun').addEventListener('click', loadDiagnostics);
  $('diagnosticsModel').addEventListener('change', loadDiagnostics);
  $('diagnosticsHorizon').addEventListener('change', loadDiagnostics);
  $('xaiRun').addEventListener('click', loadXAI);
  $('xaiMethod').addEventListener('change', loadXAI);
  $('xaiHorizon').addEventListener('change', loadXAI);
  document.querySelectorAll('[data-period]').forEach((el) => el.addEventListener('click', () => {
    state.period = el.dataset.period;
    document.querySelectorAll('[data-period]').forEach((n) => n.classList.toggle('active', n === el));
    renderDataset();
  }));
  document.querySelectorAll('[data-metric]').forEach((el) => el.addEventListener('click', () => {
    state.hMetric = el.dataset.metric;
    document.querySelectorAll('[data-metric]').forEach((n) => n.classList.toggle('active', n === el));
    const { rows, ref } = modelRows();
    if (ref) renderModelCharts(rows, ref);
  }));
  $('helpButton').addEventListener('click', () => { $('helpModal').hidden = false; });
  for (const id of ['helpClose', 'helpConfirm']) $(id).addEventListener('click', () => { $('helpModal').hidden = true; });
  $('helpModal').addEventListener('click', (e) => { if (e.target === $('helpModal')) $('helpModal').hidden = true; });
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') { $('helpModal').hidden = true; $('sidebar').classList.remove('mobile-open'); } });
  window.addEventListener('resize', () => {
    document.querySelectorAll('.page-panel.active .js-plotly-plot').forEach((el) => Plotly.Plots.resize(el));
  });
}

async function initialize() {
  setupListeners();
  renderBandLegend('bandLegend');
  try {
    state.overview = await api('/api/overview');
    renderOverview();
  } catch (err) {
    showError('Không tải được kết quả mô hình: ' + err.message);
  }
  // Không dùng giá trị PM2.5 tháng 3 làm dự báo hiện tại khi mất mạng.
  await loadLiveOverview();
  if(state.live?.model_forecast) {
    state.forecast=state.live.model_forecast;
  } else {
    // Dự báo lịch sử chỉ được nạp khi người dùng tự chọn.
    $('forecastMode').value='latest';
    try {state.forecast=await api('/api/forecast?model=TCN&mode=latest')}catch(e){}
  }
  if(state.page==='forecast' && state.forecast)renderForecast();
  setInterval(loadLiveOverview,30*60*1000);
  const pageRequested = window.location.hash.slice(1).toLowerCase();
  if (['overview','forecast','models','xai','data','method'].includes(pageRequested)) {
    await navigate(pageRequested);
  }
}

document.addEventListener('DOMContentLoaded', initialize);
