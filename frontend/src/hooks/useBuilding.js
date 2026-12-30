import { useEffect, useState } from 'react';
import { demoClimate } from '../data/environment';
import { applyReadings, append, liveUrl, parseSnapshot, seed, simulate } from '../data/telemetry';

// 각 화면에서 사용할 센서값, 연결 상태와 시설 시연 함수를 제공한다.
export function useBuilding() {
  const [reader, setReader] = useState(null);
  const [data,setData]=useState(liveUrl?null:seed);
  const [status,setStatus]=useState(liveUrl?'연결 대기':'데모 모드');
  useEffect(()=>{
    // 수신 주소가 비어 있으면 15초마다 시연용 온도와 습도를 갱신한다.
    if(!liveUrl) {
      const timer=setInterval(()=>setData(previous=>{
        const at=Date.now(), phase=at/90000;
        const values={...previous.values,
          infrared:previous.values.irTest || previous.values.fire ? previous.values.infrared : Math.round(218 + 48*Math.sin(phase)),
          ...demoClimate(phase), ...previous.values.overrides};
        return applyReadings(previous, values, at);
      }),15000);
      return ()=>clearInterval(timer);
    }
    // 설정된 주소에 연결해 서버가 보내는 센서 데이터를 이벤트 스트림(SSE)으로 받는다.
    let stream;
    try {
      stream=new EventSource(liveUrl);
      // 같은 연결에서 전송되는 RFID 태그 이벤트를 등록 창에서도 받는다.
      setReader(stream);
      stream.onopen=()=>setStatus('수신 대기');
      // 수신값의 형식을 확인하고 이전보다 오래된 측정값은 건너뛴다.
      stream.onmessage=e=>{
        try { const snap=parseSnapshot(e.data); setData(previous=>previous && snap.at<previous.at?previous:{...snap,history:append(previous?.history,snap)}); setStatus('실시간 수신'); }
        catch { setStatus('데이터 형식 오류'); }
      };
      stream.onerror=()=>setStatus('연결 끊김');
    } catch { setStatus('연결 주소 오류'); }
    return ()=>stream?.close();
  },[]);
  // 페이지를 옮겨도 인증 후 자동 닫힘과 승강기 운행은 계속 진행한다.
  const { autoClose, liftMotion, liftDoor } = data?.values || {};
  useEffect(() => {
    if (liveUrl || !autoClose) return;
    const timer = setTimeout(() => setData(s => simulate(s, 'autoClose')), 4000);
    return () => clearTimeout(timer);
  }, [autoClose]);
  useEffect(() => {
    if (liveUrl || (!liftDoor && liftMotion === 'idle')) return;
    const timer = setTimeout(() => setData(s => simulate(s, liftDoor ? 'liftClose' : 'arrive')), liftDoor ? 3000 : 2500);
    return () => clearTimeout(timer);
  }, [liftMotion, liftDoor]);

  function run(action, value) {
    if (!liveUrl) setData(s => simulate(s, action, value));
  }
  return {data,status,reader,run};
}
