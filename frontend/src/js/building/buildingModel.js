import {
  BoxGeometry, CylinderGeometry, Group, Mesh, MeshLambertMaterial,
} from 'three';
import { firstFloor } from './firstFloor';
import { secondFloor } from './secondFloor';

// 같은 모양과 재질을 여러 시설에서 공유하고 배치도를 닫을 때 한 번씩 해제한다.
export function createBuilding(floor) {
  const model = new Group();
  const cube = new BoxGeometry();
  const cylinder = new CylinderGeometry(0.5, 0.5, 1, 20);
  const materials = new Map();
  function materialFor(color) {
    if (!materials.has(color)) materials.set(color, new MeshLambertMaterial({ color }));
    return materials.get(color);
  }

  // 높이 축은 Y이고, 출입문이 있는 정면은 양의 Z 방향이다.
  function block(x, y, z, width, height, depth, color, geometry = cube, parent = model) {
    const mesh = new Mesh(geometry, materialFor(color));
    mesh.position.set(x, y, z);
    mesh.scale.set(width, height, depth);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  const level = floor === 1
    ? firstFloor(model, block, cylinder, materialFor)
    : secondFloor(block, cylinder, materialFor);

  function dispose() {
    cube.dispose();
    cylinder.dispose();
    materials.forEach(material => material.dispose());
  }
  return { model, dispose, ...level };
}
