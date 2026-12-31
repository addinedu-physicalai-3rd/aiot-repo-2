import EnvironmentMonitor from './features/ventilation/EnvironmentMonitor';
import React, { useEffect, useRef, useState } from 'react';
import { Activity, Building2, ChevronRight, Clock3, ArrowDownUp, DoorOpen, Flame, FlaskConical, Grid2X2, LampCeiling, Layers3, ListFilter, Menu, Radio, ScanLine, Wind, X } from 'lucide-react';
import RoomManagement from './pages/RoomManagement';
import Events from './pages/Events';
import Elevator from './pages/Elevator';
import Fire from './pages/Fire';
import Door from './pages/Door';
import Overview from './pages/Overview';
import Registry from './pages/Registry';
import { clock, liveUrl } from './data/telemetry';
import { useBuilding } from './hooks/useBuilding';
import { useRooms } from './hooks/useRooms';

// 공간별 관리 탭과 통합 개요의 2층은 같은 미리보기 데이터를 사용한다.
const roomTabs = [
  { id: 'lighting', label: '조명 모니터링', caption: 'LIGHTING MONITOR', icon: LampCeiling },
  { id: 'climate', label: '환경·재실 모니터링', caption: 'ENVIRONMENT & OCCUPANCY', icon: Activity },
  { id: 'ventilation', label: '스마트 환기 제어', caption: 'SMART VENTILATION', icon: Wind }
];

// 사이드바 메뉴와 주소 해시를 각 화면에 연결한다.
const pages = [
  { id: 'overview', label: '통합 개요', caption: 'BUILDING OVERVIEW', icon: Grid2X2 },
  { id: 'elevator', label: '엘리베이터', caption: 'ELEVATOR', icon: ArrowDownUp },
  { id: 'fire', label: '화재 감지', caption: 'FIRE DETECTION', icon: Flame },
  { id: 'door', label: '출입문', caption: 'ENTRANCE', icon: DoorOpen },
  { id: 'rfid', label: 'RFID 관리', caption: 'RFID REGISTRY', icon: ScanLine },
  ...roomTabs,
  { id: 'events', label: '이벤트 기록', caption: 'EVENT LOG', icon: ListFilter }
];

// 주소의 # 뒤에서 열 화면을 찾고, 일치하는 메뉴가 없으면 통합 개요를 연다.
function currentPage() {
  return pages.find(page => location.hash === '#' + page.id) || pages[0];
}

// 화면이 바뀌어도 층 선택, 이벤트 필터와 센서 상태를 유지한다.
export default function App() {
  const { data, status, run, reader } = useBuilding();
  const { sample, selected, selectRoom, changeRoom } = useRooms();
  const selectedTab = useRef(null);
  const [page, setPage] = useState(currentPage);
  const [expanded, setExpanded] = useState(false);
  const isRoomPage = roomTabs.includes(page);
  const [floor, setFloor] = useState(1);
  const [preview, setPreview] = useState(false);
  const monitoring = page.id === 'climate' && !preview;
  const roomPreview = (isRoomPage && !monitoring) || (page.id === 'overview' && floor === 2);
  const updatedAt = roomPreview ? sample.now : data?.at;
  const [eventLevel, setEventLevel] = useState('전체');
  useEffect(() => {
    // 주소의 해시가 바뀌면 해당 메뉴를 열고 화면 맨 위로 이동한다.
    const sync = () => { setPage(currentPage()); setExpanded(false); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);

  // 개요의 링크를 누르거나 화면을 줄여도 선택한 메뉴가 보이도록 맞춘다.
  useEffect(() => {
    function revealTab() {
      const link = selectedTab.current;
      if (!link) return;
      const menu = link.parentElement;
      if (menu.scrollWidth > menu.clientWidth) {
        const item = link.getBoundingClientRect();
        menu.scrollLeft += item.left - menu.getBoundingClientRect().left + (item.width - menu.clientWidth)/2;
      } else if (window.innerWidth > 780) {
        link.scrollIntoView({ block:'nearest' });
      }
    }
    revealTab();
    window.addEventListener('resize', revealTab);
    return () => window.removeEventListener('resize', revealTab);
  }, [page, expanded]);

  return <div className="shell">
    <aside>
      <div className="brand"><span className="brand-icon"><Layers3 size={23}/></span>Floorlink</div>
      <button className="nav-toggle" aria-expanded={expanded} aria-controls="main-nav"
        onClick={() => setExpanded(!expanded)}>
        {expanded ? <X size={16}/> : <Menu size={16}/>} {expanded ? '메뉴 접기' : '전체 메뉴'}
      </button>
      <div className="workspace"><Building2 size={17}/><div>스마트 빌딩 <small>IoT 관제 워크스페이스</small></div></div>
      <span className="nav-label">워크스페이스</span>
      <nav id="main-nav" aria-label="주 메뉴" className={expanded ? 'expanded' : ''}>{pages.map(({ id, label, icon: Icon }) => <React.Fragment key={id}>
        {id === 'lighting' && <span className="nav-label">공간별 관리</span>}
        <a ref={page.id === id ? selectedTab : null} className={page.id === id ? 'active' : ''} aria-current={page.id === id ? 'page' : undefined} href={'#' + id} onClick={() => setExpanded(false)}>
          <Icon size={18}/>{label}
          {id === 'fire' && data?.values.fire && <span className="alarm-dot" aria-label="화재 경보"/>}
        </a>
      </React.Fragment>)}</nav>
      <div className="aside-foot"><Radio size={15}/> {monitoring || (liveUrl && !roomPreview) ? '센서 게이트웨이' : '로컬 시뮬레이터'}</div>
    </aside>
    <main>
      <header>
        <div><Building2 size={16}/> 스마트 빌딩 <ChevronRight size={13}/> <b>{page.label}</b></div>
        {page.id === 'climate' ? <button className={'pill ' + (preview ? 'demo' : 'info')}
          onClick={() => setPreview(!preview)}>{preview ? '미리보기 · 실측으로 전환' : '실측 · 화면 미리보기'}</button> :
          roomPreview ? <span className="pill demo"><FlaskConical size={13}/> 화면 미리보기</span> :
          <span className={'pill ' + (liveUrl ? 'info' : 'demo')}>{liveUrl ? <Radio size={13}/> : <FlaskConical size={13}/>} {status}</span>}
      </header>
      <div className="content">
        {monitoring ? <EnvironmentMonitor page={page}/> : isRoomPage ? <RoomManagement page={page} sample={sample} selected={selected} selectRoom={selectRoom}
          dispatch={changeRoom}/> : <div className="page-title">
          <div><p className="kicker">{page.caption}</p><h1>{page.id === 'overview' ? '스마트 빌딩 관제' : page.label}</h1></div>
          <span className="update"><Clock3 size={14}/>{updatedAt != null ? '최근 갱신 ' + clock(updatedAt) : status}</span>
        </div>}
        {!isRoomPage && !roomPreview && liveUrl && status !== '실시간 수신' && <p className="notice" role="status">
          {status} · {data ? '마지막 수신값 표시 중' : '센서 데이터를 기다리고 있습니다.'}
        </p>}
        {page.id === 'overview' && <Overview data={data} onSimulate={run} floor={floor} onFloorChange={setFloor}
          sample={sample} selectRoom={selectRoom}/>}
        {page.id === 'elevator' && <Elevator values={data?.values} onSimulate={run}/>}
        {page.id === 'fire' && <Fire data={data} onSimulate={run}/>}
        {page.id === 'door' && <Door data={data} onSimulate={run}/>}
        {page.id === 'rfid' && <Registry reader={reader} onSimulate={run}/>}
        {page.id === 'events' && <Events events={data?.events || []} level={eventLevel} onLevelChange={setEventLevel}/>}
      </div>
    </main>
  </div>;
}
