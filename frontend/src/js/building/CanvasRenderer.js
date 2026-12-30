import { Matrix3, Matrix4, Vector3 } from 'three';

// WebGL이 꺼진 환경에서 배치도의 불투명한 면을 같은 직교 카메라로 투영한다.
export default class CanvasRenderer {
  domElement = document.createElement('canvas');
  context = this.domElement.getContext('2d');

  setSize(width, height) {
    this.domElement.width = width;
    this.domElement.height = height;
    this.image = this.context.createImageData(width, height);
    this.depth = new Float32Array(width * height);
  }

  render(scene, camera) {
    if (!this.image) return;
    this.depth.fill(Infinity);
    this.image.data.fill(0);
    scene.updateMatrixWorld();
    camera.updateMatrixWorld();
    const view = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const sun = new Vector3(6, 14, 9).normalize();
    const normal = new Vector3();
    const color = new Vector3();
    const { width, height } = this.image;
    scene.traverseVisible(mesh => {
      if (!mesh.isMesh) return;
      const transform = new Matrix4().multiplyMatrices(view, mesh.matrixWorld);
      const normals = new Matrix3().getNormalMatrix(mesh.matrixWorld);
      const { position } = mesh.geometry.attributes;
      const index = mesh.geometry.index;
      const vertices = Array.from({ length: position.count }, (_, i) => {
        const point = new Vector3().fromBufferAttribute(position, i).applyMatrix4(transform);
        point.x = (1 + point.x) * width / 2;
        point.y = (1 - point.y) * height / 2;
        return point;
      });
      const base = mesh.material.color.clone().convertLinearToSRGB();
      const count = index ? index.count : position.count;
      const vertex = i => index ? index.getX(i) : i;
      for (let i = 0; i < count; i += 3) {
        const first = vertex(i);
        normal.fromBufferAttribute(mesh.geometry.attributes.normal, first).applyNormalMatrix(normals);
        const brightness = 0.69 + 0.42 * Math.max(0, normal.dot(sun));
        color.set(base.r, base.g, base.b).multiplyScalar(255 * brightness);
        this.triangle(vertices[first], vertices[vertex(i+1)], vertices[vertex(i+2)], color);
      }
    });
    this.context.putImageData(this.image, 0, 0);
  }

  // 화면에서 겹친 삼각형 중 카메라에 가장 가까운 면만 픽셀에 남긴다.
  triangle(a, b, c, color) {
    const { width, height, data } = this.image;
    const area = (b.x-a.x)*(c.y-a.y) - (b.y-a.y)*(c.x-a.x);
    if (area >= 0) return;
    const left = Math.max(0, Math.ceil(Math.min(a.x,b.x,c.x)));
    const right = Math.min(width-1, Math.floor(Math.max(a.x,b.x,c.x)));
    const top = Math.max(0, Math.ceil(Math.min(a.y,b.y,c.y)));
    const bottom = Math.min(height-1, Math.floor(Math.max(a.y,b.y,c.y)));
    for (let y = top; y <= bottom; y++) {
      for (let x = left; x <= right; x++) {
        const u = ((x-a.x)*(c.y-a.y) - (y-a.y)*(c.x-a.x)) / area;
        const v = ((b.x-a.x)*(y-a.y) - (b.y-a.y)*(x-a.x)) / area;
        if (u < 0 || v < 0 || u+v > 1) continue;
        const depth = a.z + u*(b.z-a.z) + v*(c.z-a.z);
        const pixel = y*width + x;
        if (depth >= this.depth[pixel]) continue;
        this.depth[pixel] = depth;
        data[pixel*4] = color.x;
        data[pixel*4+1] = color.y;
        data[pixel*4+2] = color.z;
        data[pixel*4+3] = 255;
      }
    }
  }
}
