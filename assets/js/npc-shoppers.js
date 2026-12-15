/**
 * Autonomous 3D Human Shopper Manager for Store Pilot.
 * Manages 4–6 concurrent rigged NPC shoppers across Floor 1 and Floor 2
 * using precomputed A* aisle/stairway navigation, stock deductions,
 * and checkout scanner triggers.
 */

import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const DEFAULT_MODEL_URLS = [
  './assets/people/Casual_Female.glb',
  './assets/people/Casual_Male.glb',
  './assets/people/Casual2_Female.glb',
  './assets/people/Casual2_Male.glb',
];

const RACK_CENTERS_X = [-2.55, -0.85, 0.85, 2.55];
const QUEUE_ZONE = { minX: -2.05, maxX: -1.35, minZ: -2.95, maxZ: -2.45 };
const CHECKOUT_COUNTER = { x: 0.0, z: -2.92 };
const TARGET_NPC_HEIGHT = 1.65;

const INITIAL_STAGGER_SECONDS = [0.0, 0.8, 1.6, 2.4, 3.2, 4.0];

const SHIRT_PALETTE = [
  0x2563eb, // cobalt blue
  0x0d9488, // teal
  0xe11d48, // rose crimson
  0xd97706, // amber
  0x7c3aed, // violet
  0x059669, // emerald
  0xec4899, // pink
  0x0284c7, // sky blue
  0xdc2626, // red
  0x4f46e5, // indigo
];

const PANTS_PALETTE = [
  0x1e293b, // dark slate
  0x334155, // charcoal
  0x1d4ed8, // denim blue
  0x475569, // slate gray
  0x3f3f46, // zinc
  0x78350f, // khaki brown
  0x1e3a5f, // navy
];

const HAIR_PALETTE = [
  0x1c1917, // black
  0x451a03, // dark brown
  0x713f12, // chestnut
  0xa16207, // light brown
  0xd97706, // warm blonde
  0x57534e, // salt & pepper
];

function randRange(min, max) {
  return min + Math.random() * (max - min);
}

function randInt(min, max) {
  return Math.floor(randRange(min, max + 1));
}

function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function shortestAngleDelta(from, to) {
  let delta = (to - from) % (Math.PI * 2);
  if (delta > Math.PI) delta -= Math.PI * 2;
  if (delta < -Math.PI) delta += Math.PI * 2;
  return delta;
}

function findAnimationClip(clips, kind) {
  if (!Array.isArray(clips) || clips.length === 0) return null;
  if (kind === 'walk') {
    return (
      clips.find((c) => /^walk$/i.test(c.name || '')) ||
      clips.find((c) => /walk/i.test(c.name || '') && !/carry/i.test(c.name || '')) ||
      clips.find((c) => /walk/i.test(c.name || '')) ||
      clips[0]
    );
  }
  if (kind === 'idle') {
    return (
      clips.find((c) => /^idle$/i.test(c.name || '')) ||
      clips.find((c) => /idle/i.test(c.name || '')) ||
      clips[0]
    );
  }
  return clips[0];
}

function getModelNameFromUrl(url) {
  const parts = String(url || '').split('/');
  const last = parts[parts.length - 1] || 'Shopper';
  return last.replace(/\.glb$/i, '');
}

function cloneAndTintMaterial(THREE, mat, palette) {
  if (!mat || typeof mat.clone !== 'function') return mat;
  const cloned = mat.clone();
  const matName = String(mat.name || '').toLowerCase();

  if (cloned.color) {
    if (matName.includes('shirt') || matName.includes('top') || matName.includes('torso')) {
      cloned.color.setHex(palette.shirt);
    } else if (matName.includes('pant') || matName.includes('trouser') || matName.includes('leg')) {
      cloned.color.setHex(palette.pants);
    } else if (matName.includes('hair')) {
      cloned.color.setHex(palette.hair);
    } else if (
      !matName.includes('skin') &&
      !matName.includes('face') &&
      !matName.includes('eye') &&
      !matName.includes('belt')
    ) {
      cloned.color.lerp(new THREE.Color(palette.shirt), 0.35);
    }
  }

  return cloned;
}

export function createNpcShopperManager({
  scene,
  THREE,
  gltfLoader = null,
  modelUrls = DEFAULT_MODEL_URLS,
  renderModels = false,
  targetCount = 5,
  rackCatalog = [],
  getProductStock,
  adjustProductStock,
  onProductStockChanged = null,
  onShopperPick = null,
  onShopperCheckout = null,
  isPointWalkable,
  computeWalkableSegmentBetween,
  getEffectiveStairBounds,
  checkoutStations = null,
  floorSurfaceY = { 1: 0.0, 2: 3.28 },
  entranceZ = 2.85,
  checkoutWaitRange = [30, 120],
  checkoutSeedCounts = { 1: 0, 2: 0 },
} = {}) {
  let currentTargetCount = Math.max(1, Math.min(40, Math.round(Number(targetCount) || 5)));
  const minCheckoutWait = Math.max(5, Number(checkoutWaitRange?.[0]) || 30);
  const maxCheckoutWait = Math.max(minCheckoutWait, Number(checkoutWaitRange?.[1]) || 120);
  let currentCheckoutSeedCounts = {
    1: Math.max(0, Math.round(Number(checkoutSeedCounts?.[1]) || 0)),
    2: Math.max(0, Math.round(Number(checkoutSeedCounts?.[2]) || 0)),
  };
  const floor1Y = Number.isFinite(Number(floorSurfaceY?.[1])) ? Number(floorSurfaceY[1]) : 0.0;
  const floor2Y = Number.isFinite(Number(floorSurfaceY?.[2])) ? Number(floorSurfaceY[2]) : 3.28;
  const floorThresholdY = Math.min(2.20, (floor1Y + floor2Y) * 0.5 + 0.56);

  const templates = [];
  const activeNpcs = [];
  const spawnQueue = [];

  let disposed = false;
  let ready = false;
  let initPromise = null;
  let nextNpcSeq = 1;
  let totalSpawned = 0;
  let totalExited = 0;
  let stockDeductions = 0;
  let scanPulses = 0;
  let testNpcOverrides = null;

  function getFloorSurfaceY(floor) {
    return Number(floor) === 2 ? floor2Y : floor1Y;
  }

  function getItemTargetAisle(item) {
    const targetFloor = Number(item?.floor || 1) === 2 ? 2 : 1;
    let rackCenterX = RACK_CENTERS_X[0];
    const match = String(item?.rack || '').match(/([A-D])\s*$/i);
    if (match) {
      const idx = match[1].toUpperCase().charCodeAt(0) - 65;
      if (idx >= 0 && idx < RACK_CENTERS_X.length) {
        rackCenterX = RACK_CENTERS_X[idx];
      }
    } else if (Number.isFinite(Number(item?.worldX))) {
      const wx = Number(item.worldX);
      let bestDist = Infinity;
      for (let i = 0; i < RACK_CENTERS_X.length; i++) {
        const rx = RACK_CENTERS_X[i];
        const d = Math.abs(wx - rx);
        if (d < bestDist) {
          bestDist = d;
          rackCenterX = rx;
        }
      }
    }
    const sideSign = String(item?.side || '').toLowerCase() === 'back' ? 1 : -1;
    const aisleX = rackCenterX + sideSign * 0.62;
    const aisleZ = Number(item?.worldZ ?? 0);
    return { rackCenterX, sideSign, aisleX, aisleZ, targetFloor };
  }

  function loadGltf(loader, url) {
    return new Promise((resolve, reject) => {
      loader.load(url, resolve, undefined, reject);
    });
  }

  function prepareTemplate(url, gltf) {
    const templateScene = gltf.scene;
    const clips = Array.isArray(gltf.animations) ? gltf.animations : [];
    const idleClip = findAnimationClip(clips, 'idle');
    const walkClip = findAnimationClip(clips, 'walk');

    templateScene.traverse((child) => {
      if ((child.isMesh || child.isSkinnedMesh) && child.geometry) {
        if (!child.geometry.userData) child.geometry.userData = {};
        child.geometry.userData.sharedGeo = true;
      }
    });

    // Measure raw bounds on a temporary posed clone so templateScene remains unscaled/unshifted
    const probe = SkeletonUtils.clone(templateScene);
    const probeMixer = new THREE.AnimationMixer(probe);
    if (idleClip) {
      const action = probeMixer.clipAction(idleClip);
      action.play();
      probeMixer.update(0);
    }
    probe.updateMatrixWorld(true);
    probe.traverse((child) => {
      if (child.isSkinnedMesh && typeof child.computeBoundingBox === 'function') {
        child.computeBoundingBox();
      }
    });
    const rawBox = new THREE.Box3().setFromObject(probe);
    probeMixer.stopAllAction();
    probeMixer.uncacheRoot(probe);

    const rawHeight = (!rawBox.isEmpty() && Number.isFinite(rawBox.max.y) && Number.isFinite(rawBox.min.y))
      ? Math.max(0.001, rawBox.max.y - rawBox.min.y)
      : TARGET_NPC_HEIGHT;
    const minY = (!rawBox.isEmpty() && Number.isFinite(rawBox.min.y)) ? rawBox.min.y : 0;
    const normScale = TARGET_NPC_HEIGHT / rawHeight;
    const normOffsetY = -minY * normScale;

    return {
      url,
      name: getModelNameFromUrl(url),
      scene: templateScene,
      idleClip,
      walkClip,
      normScale,
      normOffsetY,
      modelYawOffset: 0, // Verified +Z forward on Quaternius Casual/Casual2 GLBs
    };
  }

  async function init() {
    if (disposed) return;
    if (initPromise) return initPromise;

    initPromise = (async () => {
      if (!renderModels) {
        ready = true;
        const seed1 = Math.min(currentCheckoutSeedCounts[1], currentTargetCount);
        const seed2 = Math.min(currentCheckoutSeedCounts[2], Math.max(0, currentTargetCount - seed1));
        for (let s = 0; s < seed1; s++) spawnNpc({ seedCheckoutFloor: 1 });
        for (let s = 0; s < seed2; s++) spawnNpc({ seedCheckoutFloor: 2 });
        const remaining = Math.max(0, currentTargetCount - activeNpcs.length);
        for (let i = 0; i < remaining; i++) {
          const delay = i < INITIAL_STAGGER_SECONDS.length ? INITIAL_STAGGER_SECONDS[i] : i * 0.8;
          spawnQueue.push({ remaining: delay });
        }
        return;
      }

      const loader = gltfLoader || new GLTFLoader();
      const urls = Array.isArray(modelUrls) && modelUrls.length > 0 ? modelUrls : DEFAULT_MODEL_URLS;

      for (let i = 0; i < urls.length; i++) {
        if (disposed) return;
        const url = urls[i];
        try {
          const gltf = await loadGltf(loader, url);
          if (disposed) return;
          if (gltf?.scene) {
            templates.push(prepareTemplate(url, gltf));
          }
        } catch (err) {
          console.warn(`[NPC] Failed to load model "${url}":`, err);
        }
      }

      if (disposed) return;
      if (templates.length === 0) {
        ready = false;
        return;
      }

      ready = true;
      for (let i = 0; i < currentTargetCount; i++) {
        const delay = i < INITIAL_STAGGER_SECONDS.length ? INITIAL_STAGGER_SECONDS[i] : i * 0.8;
        spawnQueue.push({ remaining: delay });
      }
    })();

    return initPromise;
  }

  function fadeToAction(npc, targetKind, fadeDuration = 0.22) {
    const nextAction = targetKind === 'walk'
      ? (npc.walkAction || npc.idleAction)
      : (npc.idleAction || npc.walkAction);
    if (!nextAction) return;
    if (npc.activeAction === nextAction) {
      if (targetKind === 'walk') {
        nextAction.timeScale = npc.speed / 1.25;
      } else {
        nextAction.timeScale = 1.0;
      }
      return;
    }

    nextAction.reset();
    nextAction.enabled = true;
    nextAction.timeScale = targetKind === 'walk' ? (npc.speed / 1.25) : 1.0;
    nextAction.play();

    if (npc.activeAction && npc.activeAction !== nextAction) {
      npc.activeAction.crossFadeTo(nextAction, fadeDuration, true);
    }
    npc.activeAction = nextAction;
  }

  function selectShoppingItems() {
    if (!Array.isArray(rackCatalog) || rackCatalog.length === 0) return [];
    const inStock = [];
    for (let i = 0; i < rackCatalog.length; i++) {
      const item = rackCatalog[i];
      if (!item || !item.key) continue;
      const qty = typeof getProductStock === 'function' ? Number(getProductStock(item.key)) : Number(item.stock ?? 0);
      if (qty > 0) inStock.push(item);
    }
    if (inStock.length === 0) return [];

    const desiredCount = Math.min(inStock.length, randInt(2, 4));
    const chosen = [];
    const usedKeys = new Set();

    // Shuffle via partial Fisher-Yates on indices
    const pool = inStock.slice();
    for (let i = 0; i < pool.length && chosen.length < desiredCount; i++) {
      const swapIdx = i + Math.floor(Math.random() * (pool.length - i));
      const tmp = pool[i];
      pool[i] = pool[swapIdx];
      pool[swapIdx] = tmp;

      const candidate = pool[i];
      if (!usedKeys.has(candidate.key)) {
        usedKeys.add(candidate.key);
        chosen.push(candidate);
      }
    }
    return chosen;
  }

  function setNpcWaypoints(npc, waypoints) {
    npc.waypoints = Array.isArray(waypoints) ? waypoints : [];
    npc.waypointIdx = 0;
    npc.segStartX = npc.x;
    npc.segStartY = npc.y;
    npc.segStartZ = npc.z;
    npc.stuckTimer = 0;
    npc.lastProgressX = npc.x;
    npc.lastProgressY = npc.y;
    npc.lastProgressZ = npc.z;

    // Skip trivial waypoint already at current position if subsequent points exist
    if (npc.waypoints.length > 1) {
      const wp0 = npc.waypoints[0];
      if (Math.hypot(wp0.x - npc.x, wp0.y - npc.y, wp0.z - npc.z) < 0.03) {
        npc.waypointIdx = 1;
      }
    }
  }

  function routeToNextItemOrCheckout(npc) {
    while (npc.items.length > 0) {
      const item = npc.items[0];
      const aisle = getItemTargetAisle(item);
      const seg = typeof computeWalkableSegmentBetween === 'function'
        ? computeWalkableSegmentBetween(
            npc.floor,
            npc.x,
            npc.z,
            npc.y,
            aisle.targetFloor,
            aisle.aisleX,
            aisle.aisleZ,
            { sideConstraint: { rackCenterX: aisle.rackCenterX, sideSign: aisle.sideSign } },
            true
          )
        : null;

      if (seg && Array.isArray(seg.waypoints) && seg.waypoints.length > 0) {
        npc.currentItem = item;
        npc.state = 'WALKING_TO_PRODUCT';
        setNpcWaypoints(npc, seg.waypoints);
        fadeToAction(npc, 'walk');
        return;
      }
      // Drop unreachable item and try next
      npc.items.shift();
    }

    npc.currentItem = null;
    routeToCheckout(npc);
  }

  function pickRandomQueuePoint(floor) {
    for (let attempt = 0; attempt < 6; attempt++) {
      const qx = randRange(QUEUE_ZONE.minX, QUEUE_ZONE.maxX);
      const qz = randRange(QUEUE_ZONE.minZ, QUEUE_ZONE.maxZ);
      if (typeof isPointWalkable !== 'function' || isPointWalkable(floor, qx, qz)) {
        return { x: qx, z: qz };
      }
    }
    return {
      x: (QUEUE_ZONE.minX + QUEUE_ZONE.maxX) * 0.5,
      z: (QUEUE_ZONE.minZ + QUEUE_ZONE.maxZ) * 0.5,
    };
  }

  function routeToCheckout(npc) {
    if (typeof computeWalkableSegmentBetween !== 'function') {
      routeToExit(npc);
      return;
    }

    const q1 = pickRandomQueuePoint(1);
    const q2 = pickRandomQueuePoint(2);

    const seg1 = computeWalkableSegmentBetween(npc.floor, npc.x, npc.z, npc.y, 1, q1.x, q1.z, {}, true);
    const seg2 = computeWalkableSegmentBetween(npc.floor, npc.x, npc.z, npc.y, 2, q2.x, q2.z, {}, true);

    let chosenSeg = null;
    let chosenFloor = 1;

    if (seg1 && seg2) {
      if (seg2.totalDistanceMeters < seg1.totalDistanceMeters) {
        chosenSeg = seg2;
        chosenFloor = 2;
      } else {
        chosenSeg = seg1;
        chosenFloor = 1;
      }
    } else if (seg1) {
      chosenSeg = seg1;
      chosenFloor = 1;
    } else if (seg2) {
      chosenSeg = seg2;
      chosenFloor = 2;
    }

    if (chosenSeg && Array.isArray(chosenSeg.waypoints) && chosenSeg.waypoints.length > 0) {
      npc.checkoutFloor = chosenFloor;
      npc.state = 'WALKING_TO_CHECKOUT';
      setNpcWaypoints(npc, chosenSeg.waypoints);
      fadeToAction(npc, 'walk');
      return;
    }

    routeToExit(npc);
  }

  function routeToExit(npc) {
    const exitX = randRange(-0.6, 0.6);
    const exitPt = { x: exitX, y: floor1Y, z: entranceZ, floor: 1 };

    let waypoints = null;
    if (typeof computeWalkableSegmentBetween === 'function') {
      const seg = computeWalkableSegmentBetween(npc.floor, npc.x, npc.z, npc.y, 1, exitX, entranceZ, {}, true);
      if (seg && Array.isArray(seg.waypoints) && seg.waypoints.length > 0) {
        waypoints = seg.waypoints.slice();
        const last = waypoints[waypoints.length - 1];
        if (Math.hypot(exitPt.x - last.x, exitPt.z - last.z) >= 0.02 || Math.abs(last.z - entranceZ) >= 0.02) {
          waypoints.push(exitPt);
        } else {
          waypoints[waypoints.length - 1] = exitPt;
        }
      }
    }

    if (!waypoints) {
      waypoints = [exitPt];
    }

    npc.currentItem = null;
    npc.state = 'EXITING';
    setNpcWaypoints(npc, waypoints);
    fadeToAction(npc, 'walk');
  }

  function spawnNpc(opts = {}) {
    if (disposed || !ready) return;
    if (renderModels && templates.length === 0) return;

    let modelName = 'MapOnlyShopper';
    let npcRoot = null;
    let modelInstance = null;
    const clonedMaterials = [];
    let mixer = null;
    let idleAction = null;
    let walkAction = null;

    const spawnX = randRange(-0.8, 0.8);
    const spawnY = floor1Y;
    const initialYaw = Math.PI; // Facing into store (-Z)

    if (renderModels) {
      const template = templates[(totalSpawned) % templates.length];
      modelName = template.name;
      modelInstance = SkeletonUtils.clone(template.scene);
      npcRoot = new THREE.Group();
      npcRoot.name = `npc_shopper_${nextNpcSeq}`;

      modelInstance.scale.setScalar(template.normScale);
      modelInstance.position.set(0, template.normOffsetY, 0);
      modelInstance.rotation.y = template.modelYawOffset;
      npcRoot.add(modelInstance);

      const palette = {
        shirt: pickRandom(SHIRT_PALETTE),
        pants: pickRandom(PANTS_PALETTE),
        hair: pickRandom(HAIR_PALETTE),
      };

      modelInstance.traverse((child) => {
        if (child.isMesh || child.isSkinnedMesh) {
          child.castShadow = false;
          child.receiveShadow = false;
          child.frustumCulled = false;

          if (child.geometry) {
            if (!child.geometry.userData) child.geometry.userData = {};
            child.geometry.userData.sharedGeo = true;
          }

          if (Array.isArray(child.material)) {
            child.material = child.material.map((m) => {
              const cm = cloneAndTintMaterial(THREE, m, palette);
              if (cm && cm !== m) clonedMaterials.push(cm);
              return cm;
            });
          } else if (child.material) {
            const cm = cloneAndTintMaterial(THREE, child.material, palette);
            if (cm && cm !== child.material) clonedMaterials.push(cm);
            child.material = cm;
          }
        }
      });

      mixer = new THREE.AnimationMixer(modelInstance);
      idleAction = template.idleClip ? mixer.clipAction(template.idleClip) : null;
      walkAction = template.walkClip ? mixer.clipAction(template.walkClip) : null;
      if (idleAction) {
        idleAction.enabled = true;
        idleAction.play();
      }

      npcRoot.position.set(spawnX, spawnY, entranceZ);
      npcRoot.rotation.y = initialYaw;
      if (scene) scene.add(npcRoot);
    }

    const npc = {
      id: `npc-${nextNpcSeq++}`,
      modelName,
      root: npcRoot,
      modelInstance,
      clonedMaterials,
      mixer,
      idleAction,
      walkAction,
      activeAction: idleAction,
      state: 'ENTERING',
      floor: 1,
      x: spawnX,
      y: spawnY,
      z: entranceZ,
      yaw: initialYaw,
      targetYaw: initialYaw,
      speed: randRange(0.35, 0.55),
      items: selectShoppingItems(),
      currentItem: null,
      waypoints: [],
      waypointIdx: 0,
      segStartX: spawnX,
      segStartY: spawnY,
      segStartZ: entranceZ,
      waitTimer: 0,
      waitDuration: 0,
      checkoutFloor: 1,
      scanTriggered: false,
      pickedCount: 0,
      pickedItems: [],
      stuckTimer: 0,
      lastProgressX: spawnX,
      lastProgressY: spawnY,
      lastProgressZ: entranceZ,
    };

    totalSpawned++;
    activeNpcs.push(npc);

    if (opts && (opts.seedCheckoutFloor === 1 || opts.seedCheckoutFloor === 2)) {
      const fl = opts.seedCheckoutFloor;
      const qPt = pickRandomQueuePoint(fl);
      npc.x = qPt.x;
      npc.y = getFloorSurfaceY(fl);
      npc.z = qPt.z;
      npc.floor = fl;
      npc.checkoutFloor = fl;
      npc.state = 'CHECKING_OUT';
      npc.waitDuration = randRange(minCheckoutWait, maxCheckoutWait);
      npc.waitTimer = randRange(0, Math.min(12, npc.waitDuration * 0.2));
      npc.scanTriggered = false;
      const fx = CHECKOUT_COUNTER.x - npc.x;
      const fz = CHECKOUT_COUNTER.z - npc.z;
      if (Math.hypot(fx, fz) > 0.005) {
        npc.targetYaw = Math.atan2(fx, fz);
        npc.yaw = npc.targetYaw;
      }
      if (npc.root) {
        npc.root.position.set(npc.x, npc.y, npc.z);
        npc.root.rotation.y = npc.yaw;
      }
      return;
    }

    // Transition immediately from ENTERING -> first product (or checkout/exit if store empty)
    routeToNextItemOrCheckout(npc);

    if (opts && opts.distributeInAisles && Array.isArray(npc.waypoints) && npc.waypoints.length >= 2) {
      const placeAtPickSpot = Math.random() < 0.55 && npc.currentItem;
      const wpIdx = placeAtPickSpot
        ? npc.waypoints.length - 1
        : Math.max(1, Math.floor(Math.random() * (npc.waypoints.length - 1)));
      const wp = npc.waypoints[wpIdx];
      if (wp && Number.isFinite(wp.x) && Number.isFinite(wp.z)) {
        npc.x = wp.x;
        npc.y = Number.isFinite(wp.y) ? wp.y : floor1Y;
        npc.z = wp.z;
        npc.floor = npc.y >= 2.2 ? 2 : 1;
        npc.segStartX = npc.x;
        npc.segStartY = npc.y;
        npc.segStartZ = npc.z;
        npc.lastProgressX = npc.x;
        npc.lastProgressY = npc.y;
        npc.lastProgressZ = npc.z;
        if (npc.root) npc.root.position.set(npc.x, npc.y, npc.z);
        if (placeAtPickSpot) {
          npc.state = 'PICKING';
          npc.waypointIdx = npc.waypoints.length;
          npc.waitTimer = 0;
          npc.waitDuration = randRange(3.0, 4.5);
        } else {
          npc.waypointIdx = Math.min(wpIdx + 1, npc.waypoints.length);
        }
      }
    }
  }

  function despawnNpc(index) {
    const npc = activeNpcs[index];
    if (!npc) return;

    if (npc.mixer) {
      npc.mixer.stopAllAction();
      npc.mixer.uncacheRoot(npc.modelInstance);
    }
    if (npc.root && scene) {
      scene.remove(npc.root);
    }
    for (let i = 0; i < npc.clonedMaterials.length; i++) {
      const mat = npc.clonedMaterials[i];
      if (mat && typeof mat.dispose === 'function') {
        mat.dispose();
      }
    }
    npc.clonedMaterials.length = 0;

    activeNpcs.splice(index, 1);
    totalExited++;

    if (!disposed && activeNpcs.length + spawnQueue.length < currentTargetCount) {
      const delay = activeNpcs.length < 4 ? randRange(0.2, 0.6) : randRange(1.2, 2.8);
      spawnQueue.push({ remaining: delay });
    }
  }

  function handleStuckNpc(npc) {
    npc.stuckTimer = 0;
    npc.lastProgressX = npc.x;
    npc.lastProgressY = npc.y;
    npc.lastProgressZ = npc.z;

    if (npc.state === 'WALKING_TO_PRODUCT') {
      if (npc.currentItem) {
        const aisle = getItemTargetAisle(npc.currentItem);
        const seg = typeof computeWalkableSegmentBetween === 'function'
          ? computeWalkableSegmentBetween(
              npc.floor,
              npc.x,
              npc.z,
              npc.y,
              aisle.targetFloor,
              aisle.aisleX,
              aisle.aisleZ,
              { sideConstraint: { rackCenterX: aisle.rackCenterX, sideSign: aisle.sideSign } },
              true
            )
          : null;
        if (seg && Array.isArray(seg.waypoints) && seg.waypoints.length > 0) {
          setNpcWaypoints(npc, seg.waypoints);
          return;
        }
      }
      npc.items.shift();
      routeToNextItemOrCheckout(npc);
    } else if (npc.state === 'WALKING_TO_CHECKOUT') {
      routeToCheckout(npc);
    } else if (npc.state === 'EXITING') {
      routeToExit(npc);
    }
  }

  function advanceAlongWaypoints(npc, safeDt) {
    if (!npc.waypoints || npc.waypointIdx >= npc.waypoints.length) {
      return true; // Arrived
    }

    let budget = npc.speed * safeDt;
    while (budget > 1e-5 && npc.waypointIdx < npc.waypoints.length) {
      const wp = npc.waypoints[npc.waypointIdx];
      const dx = wp.x - npc.x;
      const dy = wp.y - npc.y;
      const dz = wp.z - npc.z;
      const dist3D = Math.hypot(dx, dy, dz);
      const horizDist = Math.hypot(dx, dz);

      if (horizDist > 0.002) {
        npc.targetYaw = Math.atan2(dx, dz);
      }

      if (dist3D <= budget || dist3D < 0.02) {
        npc.x = wp.x;
        npc.y = wp.y;
        npc.z = wp.z;
        npc.floor = npc.y >= floorThresholdY ? 2 : 1;
        budget -= dist3D;
        npc.segStartX = wp.x;
        npc.segStartY = wp.y;
        npc.segStartZ = wp.z;
        npc.waypointIdx++;
      } else {
        const stepFrac = budget / dist3D;
        npc.x += dx * stepFrac;
        npc.y += dy * stepFrac;
        npc.z += dz * stepFrac;
        npc.floor = npc.y >= floorThresholdY ? 2 : 1;
        budget = 0;
      }
    }

    // Stuck guard (> 3.0s without >= 0.05m progress)
    const progDist = Math.hypot(
      npc.x - npc.lastProgressX,
      npc.y - npc.lastProgressY,
      npc.z - npc.lastProgressZ
    );
    if (progDist >= 0.05) {
      npc.lastProgressX = npc.x;
      npc.lastProgressY = npc.y;
      npc.lastProgressZ = npc.z;
      npc.stuckTimer = 0;
    } else {
      npc.stuckTimer += safeDt;
      if (npc.stuckTimer > 3.0) {
        handleStuckNpc(npc);
        return false;
      }
    }

    return npc.waypointIdx >= npc.waypoints.length;
  }

  function update(dt) {
    if (disposed || !ready) return;
    const safeDt = Math.min(0.05, Math.max(0, Number(dt) || 0));
    if (safeDt <= 0) return;

    // Process staggered spawn queue
    for (let i = spawnQueue.length - 1; i >= 0; i--) {
      spawnQueue[i].remaining -= safeDt;
      if (spawnQueue[i].remaining <= 0) {
        spawnQueue.splice(i, 1);
        if (activeNpcs.length < currentTargetCount) {
          spawnNpc();
        }
      }
    }

    // Maintain target count if queue ever dropped short
    if (activeNpcs.length + spawnQueue.length < currentTargetCount) {
      spawnQueue.push({ remaining: randRange(1.2, 2.8) });
    }

    const yawAlpha = 1 - Math.exp(-8 * safeDt);

    for (let i = activeNpcs.length - 1; i >= 0; i--) {
      const npc = activeNpcs[i];

      if (npc.state === 'WALKING_TO_PRODUCT') {
        const arrived = advanceAlongWaypoints(npc, safeDt);
        if (arrived) {
          if (npc.currentItem && Number.isFinite(Number(npc.currentItem.worldX)) && Number.isFinite(Number(npc.currentItem.worldZ))) {
            const fx = Number(npc.currentItem.worldX) - npc.x;
            const fz = Number(npc.currentItem.worldZ) - npc.z;
            if (Math.hypot(fx, fz) > 0.005) {
              npc.targetYaw = Math.atan2(fx, fz);
            }
          }
          npc.state = 'PICKING';
          npc.waitTimer = 0;
          npc.waitDuration = randRange(3.0, 4.0);
          fadeToAction(npc, 'idle');
        }
      } else if (npc.state === 'PICKING') {
        npc.waitTimer += safeDt;
        if (npc.waitTimer >= npc.waitDuration) {
          if (npc.currentItem && npc.currentItem.key) {
            const curStock = typeof getProductStock === 'function'
              ? Number(getProductStock(npc.currentItem.key))
              : Number(npc.currentItem.stock ?? 0);
            if (curStock > 0 && typeof adjustProductStock === 'function') {
              adjustProductStock(npc.currentItem.key, -1, { persist: false, refresh: true });
              npc.pickedItems.push({
                key: npc.currentItem.key,
                name: npc.currentItem.name || npc.currentItem.key,
                price: Number(npc.currentItem.price) || 0,
                floor: Number(npc.currentItem.floor) === 2 ? 2 : 1,
              });
              if (typeof onShopperPick === 'function') {
                onShopperPick(npc.currentItem, npc);
              }
              if (typeof onProductStockChanged === 'function') {
                onProductStockChanged(npc.currentItem.key);
              }
              npc.pickedCount++;
              stockDeductions++;
            }
          }
          if (npc.items.length > 0 && npc.items[0] === npc.currentItem) {
            npc.items.shift();
          }
          npc.currentItem = null;
          routeToNextItemOrCheckout(npc);
        }
      } else if (npc.state === 'WALKING_TO_CHECKOUT') {
        const arrived = advanceAlongWaypoints(npc, safeDt);
        if (arrived) {
          const fx = CHECKOUT_COUNTER.x - npc.x;
          const fz = CHECKOUT_COUNTER.z - npc.z;
          if (Math.hypot(fx, fz) > 0.005) {
            npc.targetYaw = Math.atan2(fx, fz);
          }
          npc.state = 'CHECKING_OUT';
          npc.waitTimer = 0;
          npc.waitDuration = randRange(minCheckoutWait, maxCheckoutWait);
          npc.scanTriggered = false;
          fadeToAction(npc, 'idle');
        }
      } else if (npc.state === 'CHECKING_OUT') {
        npc.waitTimer += safeDt;
        if (!npc.scanTriggered && npc.waitTimer >= Math.min(2.0, npc.waitDuration * 0.15)) {
          npc.scanTriggered = true;
          const pulseFloor = npc.floor === 2 ? 2 : 1;
          if (checkoutStations && typeof checkoutStations.triggerScanPulse === 'function') {
            checkoutStations.triggerScanPulse(pulseFloor);
            scanPulses++;
          }
          if (Array.isArray(npc.pickedItems) && npc.pickedItems.length > 0) {
            const byKey = new Map();
            for (let k = 0; k < npc.pickedItems.length; k++) {
              const pi = npc.pickedItems[k];
              if (!pi || !pi.key) continue;
              const existing = byKey.get(pi.key);
              if (existing) {
                existing.qty += 1;
              } else {
                byKey.set(pi.key, {
                  key: pi.key,
                  name: pi.name,
                  price: Number(pi.price) || 0,
                  floor: Number(pi.floor) === 2 ? 2 : 1,
                  qty: 1,
                });
              }
            }
            const aggregatedItems = Array.from(byKey.values());
            if (aggregatedItems.length > 0 && typeof onShopperCheckout === 'function') {
              onShopperCheckout(aggregatedItems, npc, pulseFloor);
            }
            npc.pickedItems.length = 0;
          }
        }
        if (npc.waitTimer >= npc.waitDuration) {
          routeToExit(npc);
        }
      } else if (npc.state === 'EXITING') {
        const arrived = advanceAlongWaypoints(npc, safeDt);
        if (arrived) {
          despawnNpc(i);
          continue;
        }
      }

      // Smooth yaw damping and transform sync
      npc.yaw += shortestAngleDelta(npc.yaw, npc.targetYaw) * yawAlpha;
      if (npc.root) {
        npc.root.position.set(npc.x, npc.y, npc.z);
        npc.root.rotation.y = npc.yaw;
      }

      if (npc.mixer) {
        npc.mixer.update(safeDt);
      }
    }
  }

  function setTestNpcOverrides(overrides) {
    if (overrides === null) {
      testNpcOverrides = null;
      return true;
    }
    if (!Array.isArray(overrides)) {
      return false;
    }
    const normalized = new Array(overrides.length);
    for (let i = 0; i < overrides.length; i++) {
      const item = overrides[i] && typeof overrides[i] === 'object' ? overrides[i] : {};
      const floor = Number(item.floor) === 2 ? 2 : 1;
      const checkoutFloor = item.checkoutFloor !== undefined && item.checkoutFloor !== null
        ? (Number(item.checkoutFloor) === 2 ? 2 : 1)
        : floor;
      const rawTargetKey = item.targetKey ?? item.currentItem?.key ?? null;
      const targetKey = rawTargetKey ? String(rawTargetKey) : null;
      normalized[i] = {
        id: item.id !== undefined && item.id !== null && String(item.id).length > 0
          ? String(item.id)
          : `test-npc-${i + 1}`,
        floor,
        x: Number.isFinite(Number(item.x)) ? Number(item.x) : 0,
        y: Number.isFinite(Number(item.y)) ? Number(item.y) : getFloorSurfaceY(floor),
        z: Number.isFinite(Number(item.z)) ? Number(item.z) : 0,
        state: typeof item.state === 'string' && item.state.length > 0 ? item.state : 'ENTERING',
        checkoutFloor,
        targetKey,
      };
    }
    testNpcOverrides = normalized;
    return true;
  }

  function triggerTestPickDeduction(key) {
    if (disposed || !key) return false;
    if (typeof getProductStock !== 'function' || typeof adjustProductStock !== 'function') {
      return false;
    }
    const curStock = Number(getProductStock(key));
    if (!(curStock > 0)) return false;
    adjustProductStock(key, -1, { persist: false, refresh: true });
    stockDeductions++;
    const resolvedItem = (Array.isArray(rackCatalog) && rackCatalog.find((x) => x && x.key === key)) || { key };
    if (typeof onShopperPick === 'function') {
      onShopperPick(resolvedItem, null);
    }
    if (typeof onProductStockChanged === 'function') {
      onProductStockChanged(key);
    }
    return true;
  }

  function getMinimapMarkers() {
    if (testNpcOverrides !== null) {
      const out = new Array(testNpcOverrides.length);
      for (let i = 0; i < testNpcOverrides.length; i++) {
        const npc = testNpcOverrides[i];
        out[i] = {
          id: npc.id,
          floor: npc.floor,
          x: npc.x,
          z: npc.z,
          state: npc.state,
          targetKey: npc.targetKey,
        };
      }
      return out;
    }
    if (disposed || !ready) return [];
    const out = new Array(activeNpcs.length);
    for (let i = 0; i < activeNpcs.length; i++) {
      const npc = activeNpcs[i];
      out[i] = {
        id: npc.id,
        floor: npc.floor === 2 ? 2 : 1,
        x: npc.x,
        z: npc.z,
        state: npc.state,
        targetKey: npc.currentItem?.key || null,
      };
    }
    return out;
  }

  function getCheckoutQueueCounts() {
    const counts = { 1: 0, 2: 0 };
    if (testNpcOverrides === null && (disposed || !ready)) {
      return counts;
    }
    const source = testNpcOverrides !== null ? testNpcOverrides : activeNpcs;
    for (let i = 0; i < source.length; i++) {
      const npc = source[i];
      if (!npc) continue;
      if (npc.state === 'WALKING_TO_CHECKOUT') {
        const fl = Number(npc.checkoutFloor ?? npc.floor) === 2 ? 2 : 1;
        counts[fl]++;
      } else if (npc.state === 'CHECKING_OUT') {
        const fl = Number(npc.floor) === 2 ? 2 : 1;
        counts[fl]++;
      }
    }
    return counts;
  }

  function getCheckoutEstimatedWaitSeconds() {
    const waits = { 1: 0, 2: 0 };
    if (testNpcOverrides === null && (disposed || !ready)) {
      return waits;
    }
    const avgWait = (minCheckoutWait + maxCheckoutWait) * 0.5;
    const source = testNpcOverrides !== null ? testNpcOverrides : activeNpcs;
    for (let i = 0; i < source.length; i++) {
      const npc = source[i];
      if (!npc) continue;
      if (npc.state === 'CHECKING_OUT') {
        const fl = Number(npc.floor) === 2 ? 2 : 1;
        const rem = (Number.isFinite(npc.waitDuration) && Number.isFinite(npc.waitTimer))
          ? Math.max(0, npc.waitDuration - npc.waitTimer)
          : avgWait;
        waits[fl] += rem;
      } else if (npc.state === 'WALKING_TO_CHECKOUT') {
        const fl = Number(npc.checkoutFloor ?? npc.floor) === 2 ? 2 : 1;
        waits[fl] += avgWait;
      }
    }
    waits[1] = Math.round(waits[1]);
    waits[2] = Math.round(waits[2]);
    return waits;
  }

  function getDebugState() {
    const source = testNpcOverrides !== null ? testNpcOverrides : activeNpcs;
    const npcs = new Array(source.length);
    if (testNpcOverrides !== null) {
      for (let i = 0; i < source.length; i++) {
        const npc = source[i];
        npcs[i] = {
          id: npc.id,
          modelName: 'TestOverride',
          state: npc.state,
          floor: npc.floor,
          x: npc.x,
          y: npc.y,
          z: npc.z,
          yaw: 0,
          pathLen: 0,
          waypointIdx: 0,
          pickedCount: 0,
          remainingStops: 0,
          currentTargetKey: npc.targetKey,
        };
      }
    } else {
      for (let i = 0; i < source.length; i++) {
        const npc = source[i];
        npcs[i] = {
          id: npc.id,
          modelName: npc.modelName,
          state: npc.state,
          floor: npc.floor,
          x: npc.x,
          y: npc.y,
          z: npc.z,
          yaw: npc.yaw,
          pathLen: npc.waypoints.length,
          waypointIdx: npc.waypointIdx,
          pickedCount: npc.pickedCount,
          remainingStops: npc.items.length,
          currentTargetKey: npc.currentItem?.key || null,
        };
      }
    }
    return {
      ready,
      renderModels: Boolean(renderModels),
      modelCount: templates.length,
      activeCount: source.length,
      targetCount: currentTargetCount,
      totalSpawned,
      totalExited,
      stockDeductions,
      scanPulses,
      npcs,
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    ready = false;
    testNpcOverrides = null;
    spawnQueue.length = 0;

    for (let i = activeNpcs.length - 1; i >= 0; i--) {
      const npc = activeNpcs[i];
      if (npc.mixer) {
        npc.mixer.stopAllAction();
        npc.mixer.uncacheRoot(npc.modelInstance);
      }
      if (npc.root && scene) {
        scene.remove(npc.root);
      }
      for (let m = 0; m < npc.clonedMaterials.length; m++) {
        const mat = npc.clonedMaterials[m];
        if (mat && typeof mat.dispose === 'function') {
          mat.dispose();
        }
      }
      npc.clonedMaterials.length = 0;
    }
    activeNpcs.length = 0;
    templates.length = 0;
  }

  function setTargetCount(nextCount, opts = {}) {
    const clamped = Math.max(1, Math.min(40, Math.round(Number(nextCount) || 5)));
    currentTargetCount = clamped;
    if (opts && opts.checkoutSeedCounts) {
      currentCheckoutSeedCounts = {
        1: Math.max(0, Math.round(Number(opts.checkoutSeedCounts[1]) || 0)),
        2: Math.max(0, Math.round(Number(opts.checkoutSeedCounts[2]) || 0)),
      };
    }
    const wantSeed1 = Math.min(currentCheckoutSeedCounts[1], currentTargetCount);
    const wantSeed2 = Math.min(currentCheckoutSeedCounts[2], Math.max(0, currentTargetCount - wantSeed1));
    if (opts && opts.checkoutSeedCounts) {
      for (let i = activeNpcs.length - 1; i >= 0; i--) {
        const n = activeNpcs[i];
        if (n && (n.state === 'CHECKING_OUT' || n.state === 'WALKING_TO_CHECKOUT')) {
          despawnNpc(i);
        }
      }
    }
    while (activeNpcs.length > currentTargetCount) {
      despawnNpc(activeNpcs.length - 1);
    }
    while (activeNpcs.length + spawnQueue.length > currentTargetCount && spawnQueue.length > 0) {
      spawnQueue.pop();
    }
    const distributeInAisles = opts?.distributeInAisles !== false;
    if (ready && !disposed) {
      if (opts && opts.checkoutSeedCounts) {
        for (let s = 0; s < wantSeed1 && activeNpcs.length < currentTargetCount; s++) {
          spawnNpc({ seedCheckoutFloor: 1 });
        }
        for (let s = 0; s < wantSeed2 && activeNpcs.length < currentTargetCount; s++) {
          spawnNpc({ seedCheckoutFloor: 2 });
        }
      }
      while (activeNpcs.length < currentTargetCount) {
        const before = activeNpcs.length;
        spawnNpc({ distributeInAisles });
        if (activeNpcs.length === before) break;
      }
    } else {
      let need = currentTargetCount - (activeNpcs.length + spawnQueue.length);
      let idx = 0;
      while (need > 0) {
        spawnQueue.push({ remaining: idx * 0.12 });
        need--;
        idx++;
      }
    }
    return currentTargetCount;
  }

  return {
    init,
    update,
    setTargetCount,
    getTargetCount: () => currentTargetCount,
    getMinimapMarkers,
    getCheckoutQueueCounts,
    getCheckoutEstimatedWaitSeconds,
    getDebugState,
    setTestNpcOverrides,
    triggerTestPickDeduction,
    dispose,
  };
}
