import {forwardRef, useEffect, useImperativeHandle, useRef, useState} from 'react';
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {base, adjustmentDelta} from './project.mjs';
import {createBodyCustomizer} from './customizeBody.mjs';
import {cellToWorld, STUD_GRID, topLevel, worldToCell} from './diy.mjs';
import {createDiyMesh} from './diyMeshes.mjs';
import {createMosaico, MOSAICO_SLOT} from './mosaico.mjs';

const mmVector = (arr) => new THREE.Vector3(...arr).multiplyScalar(.001);
const partObject = (object, id) => object.getObjectByName(id)
  ?? object.children.find(node => node.userData?.id === id);
const directions = {iso: [-1.55, 1.28, 1.72], top: [0, 1, .001], front: [-1, .05, 0], side: [0, .05, 1]};

function applyAssembly(state, props, includePresentation = true) {
  const {manifest, values, selected, exploded, hidden, motion} = props;
  const {car, parts, center, wheels, outline} = state;
  state.customizer.apply(values, props.appearance.tireColor, props.appearance.bodyColor);
  updateRoofStuds(state, props.studGrid);
  updateBuild(state, props, includePresentation);
  const displaced = new Map();
  for (const adjustment of manifest.adjustments ?? []) {
    if (adjustment.kind === 'radial') continue;
    const gap = adjustmentDelta(adjustment, values);
    for (const id of adjustment.parts) {
      const delta = displaced.get(id) ?? new THREE.Vector3();
      delta.addScaledVector(mmVector(adjustment.axis), gap);
      displaced.set(id, delta);
    }
  }
  for (const [id, part] of parts) {
    part.object.position.copy(part.position);
    part.object.quaternion.copy(part.rotation);
    part.object.visible = !includePresentation || !hidden.includes(id);
    const shift = displaced.get(id) ?? new THREE.Vector3();
    const wheel = wheels.get(id);
    if (wheel && includePresentation && motion) {
      const angle = wheel.side === 'left' ? motion.leftAngle : motion.rightAngle;
      const q = new THREE.Quaternion().setFromAxisAngle(wheel.axis, angle * (wheel.rotationSign ?? 1));
      part.object.position.sub(wheel.center).applyQuaternion(q).add(wheel.center);
      part.object.quaternion.premultiply(q);
    }
    part.object.position.add(shift);
    part.object.position.add(state.customizer.offsetFor(id));
    if (exploded && includePresentation) {
      const delta = part.center.clone().sub(center);
      if (delta.lengthSq() > .000001) part.object.position.addScaledVector(delta.normalize(), exploded * .022);
    }
  }
  const lid = parts.get('part-0327');
  if (lid) state.kit.position.copy(lid.object.position).sub(lid.position);
  state.kit.visible = !includePresentation || !!lid?.object.visible;
  state.ghost.position.copy(state.kit.position);
  car.updateMatrixWorld(true);
  const selectedBrick = props.diy?.selected ? state.kit.getObjectByName(props.diy.selected) : null;
  const selectedPart = includePresentation && (selectedBrick || parts.get(selected)?.object);
  outline.visible = !!selectedPart?.visible;
  if (outline.visible) outline.box.setFromObject(selectedPart);
}

function updateRoofStuds(state, grid) {
  const previous = state.extraStuds;
  const next = grid.extraStuds;
  if (previous === next) return;
  state.extraStuds = next;
  if (previous?.length === next.length && next.every(({col, row}, i) => previous[i].col === col && previous[i].row === row)) return;
  state.studMesh?.removeFromParent();
  state.studMesh?.geometry.dispose();
  state.studMesh = null;
  const lid = state.parts.get('part-0327')?.object;
  if (!lid || !next.length) return;
  const radius = grid.studDiameter / 2000;
  const height = grid.studHeight / 1000;
  const template = new THREE.CylinderGeometry(radius, radius, height, 24, 1);
  const studs = next.map(({col, row}) => {
    const {x, y, z} = cellToWorld(col, row, grid);
    return template.clone().translate(x / 1000, y / 1000 + height / 2, z / 1000);
  });
  const geometry = mergeGeometries(studs);
  template.dispose();
  studs.forEach(stud => stud.dispose());
  state.studMesh = new THREE.Mesh(geometry, lid.material);
  state.studMesh.name = '扩展车顶凸点';
  lid.add(state.studMesh);
}

function updateBuild(state, props, includePresentation) {
  if (state.pieces !== props.pieces) {
    state.pieces = props.pieces;
    disposeModel(state.bricks);
    state.bricks.clear();
    for (const piece of props.pieces) {
      const brick = createDiyMesh(piece, props.studGrid);
      brick.name = 'diy-' + piece.id;
      state.bricks.add(brick);
    }
  }
  state.mosaico.visible = props.appearance.mosaico;
  const hover = includePresentation ? props.diy?.ghost : null;
  const key = hover ? JSON.stringify(hover) : '';
  if (state.ghostKey === key) return;
  state.ghostKey = key;
  disposeModel(state.ghost);
  state.ghost.clear();
  if (!hover) return;
  const mesh = createDiyMesh(hover, props.studGrid);
  mesh.traverse(node => {
    if (!node.material) return;
    node.material.transparent = true;
    node.material.opacity = .45;
    node.material.depthWrite = false;
  });
  state.ghost.add(mesh);
}

function copyAssembly(state, props) {
  if (!state?.car) throw new Error('三维模型尚未加载');
  applyAssembly(state, props, false);
  try {
    const copy = state.car.clone(true);
    const hidden = [];
    copy.traverse(node => {if (!node.visible) hidden.push(node);});
    hidden.forEach(node => node.removeFromParent());
    return copy;
  } finally { applyAssembly(state, props); }
}

export default forwardRef(function Vehicle(props, ref) {
  const host = useRef(null);
  const current = useRef(null);
  const latest = useRef(props);
  latest.current = props;
  const [status, setStatus] = useState('正在读取装配网格…');
  useImperativeHandle(ref, () => ({
    view: (name) => current.current?.setView(name),
    pickDiy: (x, y) => current.current?.pickDiy(x, y) ?? null,
    exportMesh: () => new GLTFExporter().parseAsync(copyAssembly(current.current, latest.current), {binary: true, onlyVisible: true, trs: true}),
    exportStl: async () => {
      const {STLExporter} = await import('three/addons/exporters/STLExporter.js');
      const copy = copyAssembly(current.current, latest.current);
      const millimeters = new THREE.Group();
      millimeters.scale.setScalar(1000);
      millimeters.rotation.x = Math.PI / 2;
      millimeters.add(copy);
      millimeters.updateMatrixWorld(true);
      return new STLExporter().parse(millimeters, {binary: true}).buffer;
    },
  }), []);

  useEffect(() => {
    const container = host.current;
    const {manifest} = props;
    setStatus('正在读取装配网格…');
    let renderer;
    try { renderer = new THREE.WebGLRenderer({antialias: true}); }
    catch { setStatus('当前浏览器无法启用 WebGL。'); return; }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    renderer.setClearColor('#e9edf3');
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.25;
    renderer.domElement.setAttribute('aria-label', '舵机小车三维装配，可拖动旋转和滚轮缩放');
    container.append(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-.15, .15, .15, -.15, .001, 30);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.minZoom = .45;
    controls.maxZoom = 5;
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8391a8, 2.1));
    const key = new THREE.DirectionalLight(0xffffff, 2.25);
    key.position.set(2, 3, 2);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xe0efff, 1.1);
    fill.position.set(-2, .8, -2);
    scene.add(fill);
    const grid = new THREE.GridHelper(1, 100, 0xa7b6cc, 0xcfd7e4);
    grid.material.transparent = true;
    grid.material.opacity = .85;
    const outline = new THREE.Box3Helper(new THREE.Box3(), 0x0057ff);
    outline.visible = false;
    scene.add(grid, outline);
    let cancelled = false;
    let half = .14;
    let dirty = true;
    let displayedProps = null;
    let fitKey = '';
    function resize() {
      const width = Math.max(container.clientWidth, 1);
      const height = Math.max(container.clientHeight, 1);
      const span = half / Math.min(width / height, 1);
      camera.left = -span * width / height;
      camera.right = -camera.left;
      camera.top = span;
      camera.bottom = -span;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
      dirty = true;
    }
    const state = {renderer, outline, parts: new Map(), wheels: new Map(), setView(name) {
      if (!state.car) return;
      const dir = directions[name] ?? directions.iso;
      const target = state.viewCenter ?? state.center;
      camera.position.copy(target).addScaledVector(new THREE.Vector3(...dir), Math.max(half * 4, .4));
      camera.zoom = 1;
      controls.target.copy(target);
      camera.updateProjectionMatrix();
      controls.update();
      dirty = true;
    }};
    current.current = state;
    controls.addEventListener('change', () => { dirty = true; });
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();
    new GLTFLoader().load(base + 'model/' + manifest.glb, (asset) => {
      if (cancelled) { disposeModel(asset.scene); return; }
      const car = asset.scene;
      car.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(car);
      state.center = box.getCenter(new THREE.Vector3());
      state.viewCenter = state.center.clone();
      state.stockGround = box.min.y;
      const size = box.getSize(new THREE.Vector3());
      half = Math.max(size.x, size.y, size.z, .025) * .72;
      state.car = car;
      state.wheels = new Map((manifest.wheels ?? []).flatMap(wheel => wheel.parts.map(id => [id, {
        ...wheel, center: mmVector(wheel.center), axis: new THREE.Vector3(...wheel.axis).normalize(),
      }])));
      for (const part of manifest.parts) {
        const object = partObject(car, part.id);
        if (!object) continue;
        object.userData.partId = part.id;
        state.parts.set(part.id, {
          object, position: object.position.clone(), rotation: object.quaternion.clone(),
          center: new THREE.Box3().setFromObject(object).getCenter(new THREE.Vector3()),
        });
      }
      state.customizer = createBodyCustomizer(state.parts);
      state.kit = new THREE.Group();
      state.kit.name = 'DIY 上装';
      state.bricks = new THREE.Group();
      state.mosaico = createMosaico();
      state.mosaico.position.set(
        (STUD_GRID.originX + STUD_GRID.pitch * (MOSAICO_SLOT.col + (MOSAICO_SLOT.cols - 1) / 2)) / 1000,
        STUD_GRID.surfaceY / 1000,
        (STUD_GRID.originZ + STUD_GRID.pitch * (MOSAICO_SLOT.row + (MOSAICO_SLOT.rows - 1) / 2)) / 1000
      );
      state.ghost = new THREE.Group();
      state.kit.add(state.bricks, state.mosaico);
      car.add(state.kit);
      scene.add(state.ghost);
      grid.position.set(state.center.x, box.min.y - .001, state.center.z);
      scene.add(car);
      resize();
      state.setView('iso');
      setStatus('');
      latest.current.onReady?.(state.parts.size);
    }, undefined, () => { if (!cancelled) setStatus('装配网格加载失败，请重新打开工作台。'); });

    const pointer = new THREE.Vector2();
    const raycaster = new THREE.Raycaster();
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const planeHit = new THREE.Vector3();
    function pointRay(x, y) {
      const rect = renderer.domElement.getBoundingClientRect();
      if (!rect.width || !rect.height || x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return false;
      pointer.set((x - rect.left) / rect.width * 2 - 1, 1 - (y - rect.top) / rect.height * 2);
      raycaster.setFromCamera(pointer, camera);
      return true;
    }
    state.pickDiy = (x, y) => {
      if (!state.kit || !pointRay(x, y)) return null;
      const shift = state.kit.position;
      const {pieces: placed, studGrid} = latest.current;
      for (const hit of raycaster.intersectObject(state.bricks, true)) {
        let node = hit.object;
        while (node && !node.userData.diyId) node = node.parent;
        const piece = placed.find(item => item.id === node?.userData.diyId);
        if (!piece || 'diy-' + piece.id === latest.current.diy?.moving) continue;
        const cell = worldToCell((hit.point.x - shift.x) * 1000, (hit.point.z - shift.z) * 1000, studGrid);
        if (cell) return {...cell, level: topLevel(piece), partId: piece.id};
      }
      plane.constant = -(studGrid.surfaceY / 1000 + shift.y);
      if (!raycaster.ray.intersectPlane(plane, planeHit)) return null;
      return worldToCell((planeHit.x - shift.x) * 1000, (planeHit.z - shift.z) * 1000, studGrid);
    };
    let downX = 0;
    let downY = 0;
    const down = (event) => { downX = event.clientX; downY = event.clientY; };
    const up = (event) => {
      if (!state.car || event.button !== 0 || Math.hypot(event.clientX - downX, event.clientY - downY) > 5) return;
      if (latest.current.diy) {
        latest.current.diy.press(state.pickDiy(event.clientX, event.clientY));
        return;
      }
      if (!pointRay(event.clientX, event.clientY)) return;
      for (const hit of raycaster.intersectObject(state.car, true)) {
        let node = hit.object;
        while (node && !node.userData.partId) node = node.parent;
        if (node?.visible) { latest.current.onSelect(node.userData.partId); return; }
      }
      latest.current.onSelect(null);
    };
    const hover = event => {
      if (!event.buttons && latest.current.diy?.placing) latest.current.diy.hover(state.pickDiy(event.clientX, event.clientY));
    };
    const leave = () => latest.current.diy?.hover(null);
    renderer.domElement.addEventListener('pointerdown', down);
    renderer.domElement.addEventListener('pointerup', up);
    renderer.domElement.addEventListener('pointermove', hover);
    renderer.domElement.addEventListener('pointerleave', leave);
    renderer.setAnimationLoop(() => {
      if (state.car && displayedProps !== latest.current) {
        displayedProps = latest.current;
        applyAssembly(state, displayedProps);
        const {values, appearance, pieces} = displayedProps;
        const ground = state.stockGround - ((values.wheelDiameter ?? 34) - 34) / 2000;
        grid.position.y = ground - .001;
        const roofHeight = Math.max(0, appearance.mosaico ? MOSAICO_SLOT.height : 0, ...pieces.map(piece => topLevel(piece) + STUD_GRID.studHeight));
        const key = [values.bodyLength, values.bodyWidth, roofHeight, values.coverLift].join('|');
        if (key !== fitKey) {
          fitKey = key;
          const upper = (STUD_GRID.surfaceY + STUD_GRID.studHeight + roofHeight + (values.coverLift ?? 0)) / 1000;
          const nextY = (upper + ground) / 2;
          const shift = nextY - state.viewCenter.y;
          state.viewCenter.y = nextY;
          controls.target.y += shift;
          camera.position.y += shift;
          half = Math.max(.076, Math.hypot(values.bodyLength ?? 101, values.bodyWidth ?? 104.75) / 2000 * 1.08, (upper - ground) * .63);
          if (camera.position.distanceTo(controls.target) < half * 2) {
            camera.position.sub(controls.target).setLength(half * 4).add(controls.target);
          }
          resize();
        }
        grid.visible = displayedProps.grid;
        dirty = true;
      }
      controls.update();
      if (dirty) { renderer.render(scene, camera); dirty = false; }
    });
    return () => {
      cancelled = true;
      current.current = null;
      observer.disconnect();
      renderer.setAnimationLoop(null);
      controls.dispose();
      if (state.car) disposeModel(state.car);
      if (state.ghost) disposeModel(state.ghost);
      grid.geometry.dispose(); grid.material.dispose();
      outline.geometry.dispose(); outline.material.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [props.manifest]);
  return <><div className="vehicle" ref={host} />{status && <div className="loading">{status}</div>}</>;
});

function disposeModel(root) {
  const geometries = new Set();
  const materials = new Set();
  root.traverse(node => {
    if (node.geometry) geometries.add(node.geometry);
    if (Array.isArray(node.material)) node.material.forEach(item => materials.add(item));
    else if (node.material) materials.add(node.material);
  });
  geometries.forEach(item => item.dispose());
  materials.forEach(item => item.dispose());
}
