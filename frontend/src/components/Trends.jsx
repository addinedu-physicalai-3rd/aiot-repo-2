import React,{useState} from 'react';
// 각 그래프가 읽을 센서 항목과 표시 단위, 층별 선 색상을 정한다.
const specs=[
  {title:'실내 온도',place:'2층',unit:'°C',fields:['temperature'],colors:['#257554']},
  {title:'재실 인원',place:'1층 · 2층',unit:'명',fields:[0,1],colors:['#307f70','#b26b32']},
  {title:'상대 습도',place:'2층',unit:'%',fields:['humidity'],colors:['#418ca7']},
  {title:'공기질',place:'2층 · 센서 원시값',unit:'',fields:['air'],colors:['#938150']},
  {title:'주변 조도',place:'2층',unit:'lx',fields:['lux'],colors:['#a46e42']}
];
// 숫자 필드는 층별 재실 인원으로, 이름 필드는 해당 센서의 측정값으로 읽는다.
function value(point,field){return typeof field==='number'?point.values.people[field]:point.values[field];}
const time=t=>new Date(t).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit',hour12:false});
// 시간별 측정값을 그리며 재실 인원은 변화 시점이 보이도록 계단형 선으로 표시한다.
function Plot({points,start,end,spec}) {
  const vals=points.flatMap(p=>spec.fields.map(f=>value(p,f)));
  const low=spec.unit==='명'?0:Math.floor(Math.min(...vals));
  const high=Math.max(low+1,Math.ceil(Math.max(...vals)));
  const x=t=>34+268*(t-start)/(end-start);
  const y=v=>68-(v-low)*56/(high-low);
  return <svg viewBox="0 0 310 92" role="img" aria-label={spec.title+' 시간별 변화'}>
    {[low,high].map(v=><g key={v}><line x1="34" y1={y(v)} x2="302" y2={y(v)} stroke="#dde6de" strokeDasharray="3 3"/><text x="28" y={y(v)+3} textAnchor="end">{v}</text></g>)}
    {spec.fields.map((field,i)=>{
      const coords=points.map(p=>[x(p.at),y(value(p,field))]);
      const path=coords.map(([px,py],j)=>j===0?'M '+px+' '+py:spec.unit==='명'?'H '+px+' V '+py:'L '+px+' '+py).join(' ');
      const [lastX,lastY]=coords.at(-1);
      return <g key={field}><path d={path} stroke={spec.colors[i]} fill="none" strokeWidth="2.2" strokeLinejoin="round"/><circle cx={lastX} cy={lastY} r="3" fill={spec.colors[i]}/></g>;
    })}
    <text x="34" y="86">{time(start)}</text><text x="302" y="86" textAnchor="end">{time(end)}</text>
  </svg>;
}
// 선택한 15분 또는 60분 구간의 그래프와 각 항목의 마지막 측정값을 표시한다.
export default function Trends({data}){
  const [minutes,setMinutes]=useState(60);
  const end=data?.at||Date.now(),start=end-minutes*60000;
  const points=(data?.history||[]).filter(p=>p.at>=start);
  return <section><div className="section-head"><h2>센서 추이</h2><div className="seg">{[15,60].map(m=><button key={m} aria-pressed={m===minutes} onClick={()=>setMinutes(m)}>{m}분</button>)}</div></div>
  <div className="chart-grid">{specs.map(s=><article className="chart" key={s.title}><div className="chart-head"><h3>{s.title}</h3><small>{s.place}</small></div>
    <div className="chart-values">{s.fields.map((f,i)=><span key={f}>{s.fields.length>1&&<i style={{color:s.colors[i]}}>{i+1}층 </i>}<b>{points.length?value(points.at(-1),f):'—'}</b> {s.unit}</span>)}</div>
    {points.length?<Plot spec={s} points={points} start={start} end={end}/>:<p className="empty">측정값 수신 대기</p>}
  </article>)}</div></section>;
}
