/* AERIS C7 integrated frontend; data are retrieved from the bundled Go backend.
   No static current air quality values or fabricated forecasts. */
(()=>{'use strict';
const $=(s)=>document.querySelector(s),all=(s)=>[...document.querySelectorAll(s)];
const onAQI=location.pathname==='/aqi';
const zone='Asia/Ho_Chi_Minh';
const vn=(n,d=1)=>Number.isFinite(Number(n))?Number(n).toLocaleString('vi-VN',{minimumFractionDigits:d,maximumFractionDigits:d}):'—';
const number=(v)=>typeof v==='number'&&Number.isFinite(v)?v:null;
const hrs={morning:[5,11],noon:[11,15],afternoon:[15,18]};
function period(h){return h>=5&&h<11?'morning':h>=11&&h<15?'noon':h>=15&&h<18?'afternoon':'night'}
function nowHour(){return Number(new Intl.DateTimeFormat('en-GB',{timeZone:zone,hour:'2-digit',hourCycle:'h23'}).format(new Date()))}
function clock(){const e=$('#clock');if(e)e.textContent=new Intl.DateTimeFormat('vi-VN',{timeZone:zone,hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date())+' · TP.HCM'}
clock();setInterval(clock,1000);
const nav=$('#navigation'),menu=$('#menuButton');
if(menu&&nav){menu.addEventListener('click',()=>{const opened=nav.classList.toggle('open');menu.setAttribute('aria-expanded',String(opened))});nav.querySelectorAll('a').forEach(x=>x.addEventListener('click',()=>{nav.classList.remove('open');menu.setAttribute('aria-expanded','false')}))}
const search=$('#searchForm');if(search)search.addEventListener('submit',e=>{e.preventDefault();const q=($('#searchField')?.value||'').toLowerCase();if(/aqi|pm10|o3|ozon|no2|co|so2/.test(q)){location.href='/aqi';return}if(/xai|giải thích/.test(q)){location.href='/nghien-cuu#xai';return}if(/mô hình|đánh giá|rmse|mae/.test(q)){location.href='/nghien-cuu#models';return}if(onAQI){location.href='/#forecast';return}document.querySelector('#forecast')?.scrollIntoView({behavior:'smooth'});});
if(!onAQI)all('#quickNav button').forEach(b=>b.addEventListener('click',()=>{all('#quickNav button').forEach(x=>x.classList.toggle('selected',x===b));const map={pm25:'#pm25',pm10:'#pm10',ozone:'#ozone',no2:'#no2',forecast:'#forecast'};document.querySelector(map[b.dataset.target]||'#forecast')?.scrollIntoView({behavior:'smooth',block:'center'})}));
const classes=[{max:50,name:'Tốt',color:'#279456'},{max:100,name:'Trung bình',color:'#e6ad30'},{max:150,name:'Kém',color:'#ef8639'},{max:200,name:'Xấu',color:'#db574c'},{max:300,name:'Rất xấu',color:'#934aa2'},{max:Infinity,name:'Nguy hại',color:'#783453'}];
function band(v){return classes.find(x=>v<=x.max)||classes.at(-1)}
function readValue(obj,key){return obj&&typeof obj[key]==='number'?obj[key]:null}
function setValue(sel,val,unit='',d=1){const node=$(sel);if(!node)return;node.textContent=vn(val,d)+(unit?' ':'');if(unit){const small=document.createElement('small');small.textContent=unit;node.append(small)}}
function setBand(aqi){const value=number(aqi),b=value===null?null:band(value);if($('#homeAQI'))$('#homeAQI').textContent=vn(value,0);if($('#homeAQILevel'))$('#homeAQILevel').textContent=b?b.name:'Chưa có dữ liệu';if($('#aqiValue'))$('#aqiValue').textContent=vn(value,0);if($('#aqiLevel'))$('#aqiLevel').textContent=b?b.name:'Chưa có dữ liệu';for(const pointer of ['#aqiPointer','#aqiPagePointer']){const el=$(pointer);if(el){el.style.left=value===null?'0%':(Math.max(0,Math.min(100,value/300*100))).toFixed(1)+'%'}}}
let liveData=null;
function renderLive(data){
    liveData=data;
    const air=data.current_air||{},weather=data.current_weather||{};
    setBand(readValue(air,'us_aqi'));
    setValue('#homePM25',readValue(air,'pm2_5'),'µg/m³');
    for(const [id,key] of [['pm25','pm2_5'],['pm10','pm10'],['ozone','ozone'],['no2','nitrogen_dioxide']])setValue('#metric-'+id,readValue(air,key),'µg/m³');
    const t=data.origin_local||'chưa xác định';
    if($('#homeSourceTime'))$('#homeSourceTime').textContent='◷ Cập nhật: '+t+' (UTC+7)';
    if($('#aqiSourceTime'))$('#aqiSourceTime').textContent='Thời điểm dữ liệu: '+t+' · Nguồn CAMS / Open-Meteo';
    setValue('#aqiPM25',readValue(air,'pm2_5'),'µg/m³');setValue('#aqiPM10',readValue(air,'pm10'),'µg/m³');
    for(const [id,key] of [['aqiMpm25','pm2_5'],['aqiMpm10','pm10'],['aqiMo3','ozone'],['aqiMno2','nitrogen_dioxide'],['aqiMso2','sulphur_dioxide'],['aqiMco','carbon_monoxide'],['aqiUV','uv_index']]){
        setValue('#'+id,readValue(air,key),id==='aqiUV'?'':'µg/m³',id==='aqiUV'?1:1);
    }
    setValue('#aqiTemp',readValue(weather,'temperature_c'),'°C');setValue('#aqiHumidity',readValue(weather,'humidity_percent'),'%');setValue('#aqiWind',readValue(weather,'wind_kmh'),'km/h');
    if(!onAQI){
        if(data.model_forecast)renderPrediction(data.model_forecast);
        else noPrediction('Dữ liệu hiện tại chưa đủ 48 giờ đầu vào để dự báo.');
    }
}
function noPrediction(msg){setValue('#predValue',null);if($('#predCaption'))$('#predCaption').textContent=msg||'Chưa có kết quả dự báo';if($('#liveChart'))$('#liveChart').innerHTML='<div class="c7-empty">'+(msg||'Chưa có dữ liệu đủ điều kiện để dựng biểu đồ.')+'</div>'}
function renderPrediction(output){
    const predicted=Array.isArray(output?.forecast)?output.forecast:[];
    const observed=Array.isArray(liveData?.history)?liveData.history:[];
    const last=predicted[5];setValue('#predValue',number(last?.pm25),'',1);
    if($('#predCaption'))$('#predCaption').textContent=`${output.model||$('#modelSelect')?.value||'TCN'} · Dự báo 6 giờ · ${output.origin_local||liveData?.origin_local||''}`;
    if(typeof Plotly==='undefined'||!$('#liveChart'))return;
    const hist=observed.slice(-24).filter(x=>typeof x.pm25==='number'),forecast=predicted.filter(x=>typeof x.pm25==='number');
    if(!hist.length&&!forecast.length){noPrediction('Chưa có chuỗi PM2.5 để vẽ biểu đồ.');return}
    const data=[{x:hist.map(x=>x.t),y:hist.map(x=>x.pm25),mode:'lines+markers',name:'CAMS · dữ liệu đầu vào',line:{color:'#147bac',width:2.8},marker:{size:5},hovertemplate:'%{x}<br>%{y:.1f} µg/m³<extra></extra>'}];
    if(forecast.length){const first=hist.at(-1);data.push({x:[...(first?[first.t]:[]),...forecast.map(x=>x.t)],y:[...(first?[first.pm25]:[]),...forecast.map(x=>x.pm25)],mode:'lines+markers',name:'Dự báo AERIS '+(output.model||''),line:{color:'#ef8d2e',width:3,dash:'dash'},marker:{size:6},hovertemplate:'%{x}<br>%{y:.1f} µg/m³<extra></extra>'})}
    Plotly.react('liveChart',data,{font:{family:'Segoe UI, Arial, sans-serif',size:12,color:'#506879'},margin:{t:10,r:12,b:44,l:55},autosize:true,paper_bgcolor:'rgba(0,0,0,0)',plot_bgcolor:'rgba(0,0,0,0)',hovermode:'x unified',showlegend:false,xaxis:{gridcolor:'#edf2f4',tickformat:'%H:%M',automargin:true},yaxis:{title:{text:'µg/m³',font:{size:12}},gridcolor:'#e8f0f3',rangemode:'tozero',automargin:true}},{responsive:true,displayModeBar:false});
}
async function json(url){const controller=new AbortController();const tm=setTimeout(()=>controller.abort(),28000);try{const response=await fetch(url,{cache:'no-store',signal:controller.signal});let body;try{body=await response.json()}catch{throw Error('Không đọc được dữ liệu từ máy chủ')}if(!response.ok)throw Error(body?.detail||('HTTP '+response.status));return body}finally{clearTimeout(tm)}}
async function getLive(){try{const data=await json('/api/live');renderLive(data)}catch(err){const text='Không kết nối được nguồn dữ liệu mới. Kiểm tra Internet và thử tải lại trang.';if($('#homeSourceTime'))$('#homeSourceTime').textContent=text;if($('#aqiSourceTime'))$('#aqiSourceTime').textContent=text;noPrediction(text)}}
// No fake, hard-coded model predictions. Model selection runs the real Go inference endpoint.
const models=$('#modelSelect');if(models)models.addEventListener('change',async()=>{
    noPrediction('Đang tính dự báo với mô hình '+models.value+'...');
    try{const data=await json('/api/forecast?model='+encodeURIComponent(models.value)+'&mode=live');renderPrediction(data)}catch(e){noPrediction('Không thể dự báo: '+e.message)}
});

// Images update when Vietnam local hour enters a different period; backend caches originals.
const hero=$('#cityImage');let lastPeriod=null,photoList=null;
function validatePhoto(src,minWidth=1200){return new Promise((resolve,reject)=>{const im=new Image(),tm=setTimeout(()=>{im.src='';reject(Error('timeout'))},11000);im.onload=()=>{clearTimeout(tm);if(im.naturalWidth>=minWidth&&im.naturalHeight>=650)resolve(src);else reject(Error('resolution'))};im.onerror=()=>{clearTimeout(tm);reject(Error('image'))};im.src=src;})}
async function choosePhoto(p){
    if(!hero)return;
    const order=(photoList||[]).filter(x=>x.daypart===p).sort((a,b)=>Number(b.ready)-Number(a.ready));
    for(const item of order.slice(0,3)){
        try{const src=await validatePhoto(item.src);if(period(nowHour())!==p)return;hero.classList.add('is-changing');setTimeout(()=>{hero.src=src;hero.classList.remove('is-changing')},110);return}catch{}
    }
    // Stable bundled photo fallback; no broken image, no hotlinking required.
    hero.src='/assets/c7-city-fallback.jpg';
}
async function updatePhoto(force=false){if(!hero)return;const p=period(nowHour());if(!force&&lastPeriod===p)return;lastPeriod=p;const label={morning:'Sáng',noon:'Trưa',afternoon:'Chiều',night:'Tối'};if($('#imagePeriod'))$('#imagePeriod').textContent='Hình ảnh TP.HCM · '+label[p];try{photoList=(await json('/api/photos')).photos||[]}catch{photoList=[]}choosePhoto(p)}
if(hero){updatePhoto(true);setInterval(()=>updatePhoto(),60000);all('.period-picker [data-period]').forEach(b=>b.remove());}
getLive();setInterval(getLive,25*60*1000);
})();
