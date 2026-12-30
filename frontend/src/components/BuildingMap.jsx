import React, { useEffect, useRef, useState } from 'react';
import { Minus, Plus, RotateCcw, Tags } from 'lucide-react';
import { DirectionalLight, HemisphereLight, OrthographicCamera, PCFSoftShadowMap, Scene, WebGLRenderer } from 'three';
import CanvasRenderer from '../js/building/CanvasRenderer';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createBuilding } from '../js/building/buildingModel';

// 1층은 스위치와 출입문이 보이는 각도로, 2층은 세 센서와 양쪽 팬이 보이는 각도로 맞춘다.
function createView(container, renderer) {
  const scene = new Scene();
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enablePan = false;
  controls.rotateSpeed = 0.6;
  controls.minZoom = 0.72;
  controls.maxZoom = 2.5;
  controls.minPolarAngle = 0.04;
  controls.maxPolarAngle = 1.36;
  const sun = new DirectionalLight(0xfff4dc, 2.05);
  sun.position.set(6, 14, 9);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12 });
  sun.shadow.normalBias = 0.035;
  scene.add(sun, new HemisphereLight(0xebf7ff, 0xa0bdbb, 1.8));
  container.appendChild(renderer.domElement);

  let building;
  let selected;
  // 회전·확대할 때 부품의 3D 위치를 화면에 투영해 이름표를 이동한다.
  const labelLayer = document.createElement('div');
  labelLayer.className = 'map-labels';
  container.appendChild(labelLayer);
  function draw() {
    renderer.render(scene, camera);
    const occupied = [];
    const width = container.clientWidth;
    const height = container.clientHeight;
    building?.labels.forEach(({ point }, i) => {
      const label = labelLayer.children[i];
      const projected = point.clone().project(camera);
      const x = (1 + projected.x) * width / 2;
      const centerY = (1 - projected.y) * height / 2;
      // 작은 화면에서 이름이 겹치면 부품 바로 위나 아래의 빈자리를 찾는다.
      const spacing = width < 400 ? 19 : 22;
      const halfWidth = label.textContent.length * (width < 400 ? 4.4 : 5) + 6;
      const y = [centerY, centerY - spacing, centerY + spacing].find(candidate =>
        candidate >= spacing / 2 && candidate <= height - spacing / 2 &&
        occupied.every(p => Math.abs(x - p.x) >= p.halfWidth + halfWidth || Math.abs(candidate - p.y) >= spacing)
      );
      label.hidden = y === undefined;
      if (!label.hidden) {
        occupied.push({ x, y, halfWidth });
        label.style.left = x + 'px';
        label.style.top = y + 'px';
      }
    });
  }

  // 창 크기가 달라져도 모델의 가로세로 비율을 유지한다.
  function resize() {
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (!width || !height) return;
    const aspect = width / height;
    const halfHeight = selected === 1 ? Math.max(5.36, 7.55 / aspect) : Math.max(6.1, 7.25 / aspect);
    camera.left = -halfHeight * aspect;
    camera.right = halfHeight * aspect;
    camera.top = halfHeight;
    camera.bottom = -halfHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
    draw();
  }

  function reset() {
    // 1층은 바깥으로 열린 비상문까지 보이도록 위쪽에 여백을 둔다.
    controls.target.set(0, selected === 1 ? 1.72 : 2.06, 0);
    if (selected === 1) camera.position.set(-12, 17.1, 20);
    else camera.position.set(-17, 16, 17);
    camera.zoom = 1;
    controls.update();
    resize();
  }

  function zoom(factor) {
    camera.zoom = Math.max(controls.minZoom, Math.min(controls.maxZoom, camera.zoom * factor));
    camera.updateProjectionMatrix();
    draw();
  }

  // 문이 움직일 때만 프레임을 요청하고 정지하면 렌더링을 멈춘다.
  let frame = null;
  let lastTime = 0;
  function animate(now) {
    const moving = building.animate?.(Math.max(0, now - lastTime));
    lastTime = now;
    frame = moving ? requestAnimationFrame(animate) : null;
    draw();
  }

  // 층 전환이나 화면 종료 뒤에 이전 모형을 다시 그리지 않는다.
  function stopAnimation() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
  }

  // 탭 전환 시에만 모형을 교체하고 센서값은 현재 모형에 반영한다.
  function show(floor, values) {
    const immediate = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (selected !== floor) {
      stopAnimation();
      if (building) {
        scene.remove(building.model);
        building.dispose();
      }
      selected = floor;
      building = createBuilding(floor);
      labelLayer.replaceChildren(...building.labels.map(({ text }) => {
        const label = document.createElement('span');
        label.textContent = text;
        return label;
      }));
      scene.add(building.model);
      building.update(values, true);
      reset();
    } else {
      building.update(values, immediate);
      if (frame === null) {
        lastTime = performance.now();
        animate(lastTime);
      }
    }
  }

  controls.addEventListener('change', draw);
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  function dispose() {
    stopAnimation();
    observer.disconnect();
    controls.removeEventListener('change', draw);
    controls.dispose();
    building?.dispose();
    sun.shadow.dispose();
    renderer.dispose?.();
    renderer.forceContextLoss?.();
    renderer.domElement.remove();
    labelLayer.remove();
  }
  return { show, zoom, reset, dispose };
}

// React 화면이 열려 있는 동안 하나의 카메라와 렌더러를 공유한다.
export default function BuildingMap({ selected, values }) {
  const [showLabels, setShowLabels] = useState(true);
  const container = useRef(null);
  const view = useRef(null);

  useEffect(() => {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2', { antialias: true, alpha: true });
    // WebGL을 쓸 수 없는 브라우저에서도 같은 장면과 카메라로 도형을 그린다.
    let renderer;
    if (context) {
      renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = PCFSoftShadowMap;
    } else {
      renderer = new CanvasRenderer();
    }
    view.current = createView(container.current, renderer);
    return () => {
      view.current.dispose();
      view.current = null;
    };
  }, []);
  useEffect(() => {
    view.current?.show(selected, values);
  }, [selected, values]);

  const description = selected === 1 ? '1층 출입문과 비상문, RFID 리더기, 불꽃 센서와 엘리베이터 표시기' : '2층 조도·온습도·오염 센서와 LED 2개, 환기팬 2개, 가변저항 및 제어부';
  return <div className="map-stage">
    <div className="map-view" data-labels={showLabels} ref={container} role="img" aria-label={description}/>
    <span className="map-hint">드래그로 회전</span>
    <div className="view-actions">
      <button aria-label="부품 이름 표시" title="부품 이름 표시" aria-pressed={showLabels}
        onClick={() => setShowLabels(visible => !visible)}><Tags size={15}/></button>
      <button aria-label="확대" title="확대" onClick={() => view.current.zoom(1.2)}><Plus size={16}/></button>
      <button aria-label="축소" title="축소" onClick={() => view.current.zoom(1 / 1.2)}><Minus size={16}/></button>
      <button aria-label="시점 초기화" title="시점 초기화" onClick={() => view.current.reset()}><RotateCcw size={15}/></button>
    </div>
  </div>;
}
