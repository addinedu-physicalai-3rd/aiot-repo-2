import React, { useEffect, useRef, useState } from 'react';
import { Color, HalfFloatType, LinearMipmapLinearFilter, Mesh, OrthographicCamera, PCFSoftShadowMap, PerspectiveCamera, PlaneGeometry, PMREMGenerator, Scene, ShaderMaterial, Vector3, WebGLRenderer, WebGLRenderTarget } from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createElevator } from '../js/building/elevatorModel';
import '../styles/elevator.css';

// 감시 카메라 세 대: 층마다 문 앞, 그리고 칸 안
const cameras = [
  { id: 'CAM 1', name: '1층 외부', floor: 1, from: [1.22, 2.3, 3.25], to: [-.12, 1.12, 0], fov: 58 },
  { id: 'CAM 2', name: '2층 외부', floor: 2, from: [-1.22, 2.3, 3.25], to: [.14, 1.12, 0], fov: 58 },
  { id: 'CAM 3', name: '내부', inside: true, from: [.62, 2.24, -1.6], to: [-.14, .86, -.3], fov: 80 }
];

// 감시 카메라 렌즈: 화면 휘어짐, 불빛 번짐, 어두운 가장자리, 입자
const lens = {
  vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }',
  fragmentShader: `varying vec2 vUv; uniform sampler2D picture; uniform float time; uniform vec2 size;
    float hash(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
    vec3 film(vec3 x){ return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.); }
    void main(){
      vec2 c=vUv-.5; float r=dot(c,c); vec2 uv=.5+c*(.9+.24*r); vec2 split=c*r*.006;
      vec3 v=vec3(texture2D(picture,uv+split).r,texture2D(picture,uv).g,texture2D(picture,uv-split).b);
      vec3 bloom=min(max(texture2D(picture,uv,3.5).rgb-.8,0.),2.)*.12+min(max(texture2D(picture,uv,5.).rgb-.8,0.),1.5)*.1;
      v=film((v+bloom)*.92*(1.-r*.95));
      v=pow(v,vec3(1./2.2)); float g=dot(v,vec3(.299,.587,.114)); v=mix(vec3(g),v,.84)*vec3(.985,1.,.985)+.012;
      v+=(hash(floor(vUv*size/1.4)+fract(time)*917.)-.5)*.05*(1.15-g); v*=1.-.022*step(.5,fract(vUv.y*size.y/4.));
      gl_FragColor=vec4(v,1.); }`
};

export default function ElevatorScene({ state, onFail }) {
  const wall = useRef(null), feeds = useRef([]), latest = useRef(state);
  const [time, setTime] = useState(() => new Date());
  latest.current = state;
  useEffect(() => { const timer = setInterval(() => setTime(new Date()), 1000); return () => clearInterval(timer); }, []);

  useEffect(() => {
    let renderer;
    try { renderer = new WebGLRenderer({ antialias: false }); }
    catch { onFail(); return; }
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFSoftShadowMap;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    renderer.autoClear = false;
    wall.current.prepend(renderer.domElement);

    const scene = new Scene(); scene.background = new Color(0x050607);
    const elevator = createElevator(); scene.add(elevator.root);
    // 주변이 비치는 모습을 실제 승강장과 칸 안에서 떠 온다.
    const maker = new PMREMGenerator(renderer), room = new RoomEnvironment(), start = maker.fromScene(room, .04);
    scene.environment = start.texture; scene.environmentIntensity = .35;
    elevator.step({}, 0, 0); elevator.show(1, false);
    const hall = maker.fromScene(scene, 0, .05, 20, { size: 256, position: new Vector3(0, 1.3, 1.9) });
    elevator.show(1, true);
    const car = maker.fromScene(scene, 0, .05, 20, { size: 256, position: new Vector3(0, 1.3, -.95) });
    scene.environment = null; elevator.reflect(hall.texture, car.texture);

    const quad = new Mesh(new PlaneGeometry(2, 2)), flat = new OrthographicCamera(-1, 1, 1, -1, 0, 1); quad.frustumCulled = false;
    const views = cameras.map(c => {
      const camera = new PerspectiveCamera(c.fov, 1, .04, 20);
      camera.position.set(...c.from); camera.lookAt(...c.to);
      const target = new WebGLRenderTarget(16, 16, { type: HalfFloatType, samples: 4, generateMipmaps: true, minFilter: LinearMipmapLinearFilter });
      const material = new ShaderMaterial({ ...lens, depthTest: false, uniforms: { picture: { value: target.texture }, time: { value: 0 }, size: { value: { x: 1, y: 1 } } } });
      return { ...c, camera, target, material, rect: null };
    });
    const resize = new ResizeObserver(() => {
      const all = wall.current?.getBoundingClientRect();
      if (!all?.width) return;
      renderer.setSize(all.width, all.height);
      const ratio = renderer.getPixelRatio();
      views.forEach((v, i) => {
        const r = feeds.current[i].getBoundingClientRect();
        v.rect = [r.left - all.left, all.bottom - r.bottom, r.width, r.height];
        v.target.setSize(Math.round(r.width * ratio), Math.round(r.height * ratio));
        v.material.uniforms.size.value = { x: r.width, y: r.height };
        v.camera.aspect = r.width / r.height; v.camera.updateProjectionMatrix();
      });
    });
    resize.observe(wall.current);

    let before = performance.now(), turn = 0;
    renderer.setAnimationLoop(() => {
      if (!views[0].rect) return;
      const now = performance.now(), s = latest.current;
      elevator.step(s, Math.min(.5, (now - before) / 1000), Date.now()); before = now;
      // 한 번에 카메라 한 대씩 새로 찍는다. 처음에는 모두 찍는다.
      for (const v of turn < 3 ? views : [views[turn % 3]]) {
        elevator.show(v.floor || s.floor || 1, Boolean(v.inside));
        const moving = v.inside && ['up', 'down', 'homing'].includes(s.motion) ? .0016 : 0;
        v.camera.position.y = v.from[1] + Math.sin(now / 37) * moving;
        renderer.setRenderTarget(v.target); renderer.clear(); renderer.render(scene, v.camera);
      }
      turn++;
      renderer.setRenderTarget(null); renderer.setScissorTest(true);
      for (const v of views) {
        renderer.setViewport(...v.rect); renderer.setScissor(...v.rect);
        v.material.uniforms.time.value = Math.floor(now / 50) / 20; quad.material = v.material; renderer.render(quad, flat);
      }
      renderer.setScissorTest(false);
    });
    return () => {
      renderer.setAnimationLoop(null); resize.disconnect();
      views.forEach(v => { v.target.dispose(); v.material.dispose(); }); quad.geometry.dispose();
      elevator.dispose(); room.dispose(); [start, hall, car].forEach(t => t.dispose()); maker.dispose(); renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  const stamp = time.toLocaleDateString('sv-SE') + ' ' + time.toLocaleTimeString('en-GB');
  return <div className="cctv" ref={wall} role="img" aria-label={state.floor ? '엘리베이터 영상, ' + state.floor + '층' : '엘리베이터 영상, 수신 대기'}>
    {cameras.map((c, i) => <div key={c.id} className="cctv-feed" ref={node => { feeds.current[i] = node; }}>
      <span><i/>{c.id} {c.name}</span><time>{stamp}</time>
      {!state.floor && <b>신호 없음</b>}
    </div>)}
  </div>;
}
