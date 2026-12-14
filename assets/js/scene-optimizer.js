import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const _box3 = new THREE.Box3();
const _tempVec = new THREE.Vector3();
const _candidates = [];

/**
 * Applies a subtle exponential depth fog without extra environment-map fetches.
 */
export function applySubtleFog(scene, color = 0xd8dee6, density = 0.014) {
  if (!scene) return null;
  scene.fog = new THREE.FogExp2(color, density);
  return scene.fog;
}

/**
 * Disposes geometries and materials owned by an Object3D subtree,
 * respecting `userData.sharedGeo` / `userData.sharedMat` flags.
 */
export function disposeObject3D(obj, { keepShared = true, disposeTextures = false } = {}) {
  if (!obj) return;
  obj.traverse((child) => {
    if (child.geometry && !(keepShared && child.userData?.sharedGeo)) {
      if (typeof child.geometry.disposeBoundsTree === 'function' && child.geometry.boundsTree) {
        child.geometry.disposeBoundsTree();
      }
      child.geometry.dispose();
    }
    if (child.material && !(keepShared && child.userData?.sharedMat)) {
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const mat of mats) {
        if (!mat) continue;
        if (disposeTextures) {
          for (const texKey of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap']) {
            if (mat[texKey] && typeof mat[texKey].dispose === 'function') {
              mat[texKey].dispose();
            }
          }
        }
        mat.dispose();
      }
    }
  });
}

/**
 * Shared geometry/material pool for route markers and heatmap tiles.
 */
export function createRouteAssetPool() {
  const waypointGeo = new THREE.SphereGeometry(0.14, 14, 14);
  const waypointMat = new THREE.MeshBasicMaterial({ color: 0x2dd4bf });
  const checkoutGeo = new THREE.SphereGeometry(0.18, 16, 16);
  const checkoutMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24 });
  const lineMat = new THREE.LineBasicMaterial({ color: 0x2dd4bf });
  const heatmapGeo = new THREE.PlaneGeometry(1.3, 3.0);
  heatmapGeo.rotateX(-Math.PI / 2);

  return {
    waypointGeo,
    waypointMat,
    checkoutGeo,
    checkoutMat,
    lineMat,
    heatmapGeo,
    dispose() {
      waypointGeo.dispose();
      waypointMat.dispose();
      checkoutGeo.dispose();
      checkoutMat.dispose();
      lineMat.dispose();
      heatmapGeo.dispose();
    },
  };
}

function hasMaterialTexture(mat) {
  return Boolean(
    mat.map ||
    mat.normalMap ||
    mat.roughnessMap ||
    mat.metalnessMap ||
    mat.aoMap ||
    mat.emissiveMap ||
    mat.alphaMap ||
    mat.envMap
  );
}

function getMaterialKey(mat) {
  if (!mat || Array.isArray(mat)) return null;
  if (hasMaterialTexture(mat)) {
    return `tex:${mat.uuid}`;
  }
  if (mat.isMeshStandardMaterial) {
    const col = mat.color ? mat.color.getHexString() : 'ffffff';
    const em = mat.emissive ? mat.emissive.getHexString() : '000000';
    return [
      'std',
      col,
      em,
      Number(mat.roughness ?? 1).toFixed(3),
      Number(mat.metalness ?? 0).toFixed(3),
      Number(mat.opacity ?? 1).toFixed(3),
      mat.transparent ? 1 : 0,
      Number(mat.alphaTest ?? 0).toFixed(3),
      mat.side,
      mat.depthWrite ? 1 : 0,
      mat.flatShading ? 1 : 0,
      mat.vertexColors ? 1 : 0,
    ].join(':');
  }
  if (mat.isMeshBasicMaterial) {
    const col = mat.color ? mat.color.getHexString() : 'ffffff';
    return [
      'basic',
      col,
      Number(mat.opacity ?? 1).toFixed(3),
      mat.transparent ? 1 : 0,
      Number(mat.alphaTest ?? 0).toFixed(3),
      mat.side,
      mat.depthWrite ? 1 : 0,
      mat.vertexColors ? 1 : 0,
    ].join(':');
  }
  return `mat:${mat.uuid}`;
}

function mergeMeshGroup(meshes, representativeMat) {
  if (!meshes || meshes.length < 2 || !representativeMat) return null;

  const requiresUv = hasMaterialTexture(representativeMat);
  const prepared = [];

  for (const m of meshes) {
    const srcGeo = m.geometry;
    if (!srcGeo || !srcGeo.attributes || !srcGeo.attributes.position) continue;
    if (requiresUv && !srcGeo.attributes.uv) continue;
    m.updateWorldMatrix(true, false);
    if (m.matrixWorld.determinant() <= 1e-9) continue;

    const geo = srcGeo.clone();
    geo.applyMatrix4(m.matrixWorld);
    if (!geo.attributes.normal) {
      geo.computeVertexNormals();
    }
    prepared.push({ mesh: m, geo });
  }

  if (prepared.length < 2) {
    for (const item of prepared) item.geo.dispose();
    return null;
  }

  // Compute intersection of attribute names with matching itemSize/normalized flags
  const firstAttrs = prepared[0].geo.attributes;
  const commonAttrNames = Object.keys(firstAttrs).filter((attrName) => {
    const refAttr = firstAttrs[attrName];
    if (!refAttr) return false;
    return prepared.every(({ geo }) => {
      const a = geo.attributes[attrName];
      return Boolean(a && a.itemSize === refAttr.itemSize && a.normalized === refAttr.normalized);
    });
  });

  if (!commonAttrNames.includes('position')) {
    for (const item of prepared) item.geo.dispose();
    return null;
  }

  let hasIndexed = false;
  let hasNonIndexed = false;
  for (const { geo } of prepared) {
    if (geo.index) hasIndexed = true;
    else hasNonIndexed = true;
  }

  const finalGeos = [];
  try {
    for (let i = 0; i < prepared.length; i++) {
      let geo = prepared[i].geo;
      for (const name of Object.keys(geo.attributes)) {
        if (!commonAttrNames.includes(name)) {
          geo.deleteAttribute(name);
        }
      }
      if (hasIndexed && hasNonIndexed && geo.index) {
        const nonIdx = geo.toNonIndexed();
        geo.dispose();
        geo = nonIdx;
      }
      geo.clearGroups();
      finalGeos.push(geo);
    }

    const mergedGeo = mergeGeometries(finalGeos, false);
    if (!mergedGeo) {
      return null;
    }
    mergedGeo.computeBoundingBox();
    mergedGeo.computeBoundingSphere();

    const mergedMesh = new THREE.Mesh(mergedGeo, representativeMat);
    mergedMesh.frustumCulled = true;
    return {
      mesh: mergedMesh,
      mergedSourceMeshes: prepared.map((p) => p.mesh),
    };
  } catch (_err) {
    return null;
  } finally {
    for (const g of finalGeos) {
      g.dispose();
    }
  }
}

/**
 * Merges static non-interactive architectural meshes per floor and single material.
 * Explicitly skips multi-group Array.isArray(material) meshes, hidden meshes,
 * aisleSignNodes, stairRampMeshes/stairsWalkableMeshes, and productMeshes.
 * Keeps collidableFloor1/collidableFloor2 BVHs intact by hiding originals (`visible = false`).
 */
export function batchStaticStructuralMeshes(
  gltfScene,
  {
    scene,
    aisleSignNodes = [],
    stairsWalkableMeshes = [],
    stairRampMeshes = [],
    productMeshes = [],
  } = {}
) {
  if (!gltfScene || !scene) return { mergedBatches: 0, hiddenOriginals: 0, group: null };

  const skipSet = new Set([
    ...aisleSignNodes,
    ...stairsWalkableMeshes,
    ...stairRampMeshes,
    ...productMeshes,
  ]);

  const buckets = new Map();
  gltfScene.updateMatrixWorld(true);

  gltfScene.traverse((obj) => {
    if (!obj.isMesh) return;
    if (obj.visible === false) return;
    if (skipSet.has(obj)) return;
    if (obj.userData && obj.userData.sku) return;

    const nm = (obj.name || '').toLowerCase();
    const pnm = (obj.parent?.name || '').toLowerCase();
    if (nm.startsWith('label_') || pnm.startsWith('label_')) return;
    if (nm.includes('stairstep') || nm.includes('stairs_walkable')) return;
    if (!obj.material || Array.isArray(obj.material)) return;
    if (!obj.geometry || !obj.geometry.attributes?.position) return;

    const matKey = getMaterialKey(obj.material);
    if (!matKey) return;

    _box3.setFromObject(obj);
    let floorBucket = 'shared';
    if (_box3.min.y >= 2.75) floorBucket = 'floor2';
    else if (_box3.max.y <= 3.15) floorBucket = 'floor1';

    const key = `${floorBucket}::${matKey}`;
    let entry = buckets.get(key);
    if (!entry) {
      entry = { floorBucket, material: obj.material, meshes: [] };
      buckets.set(key, entry);
    }
    entry.meshes.push(obj);
  });

  const batchGroup = new THREE.Group();
  batchGroup.name = 'BatchedStaticArchitecture';
  let mergedBatches = 0;
  let hiddenOriginals = 0;

  for (const [, bucket] of buckets) {
    if (bucket.meshes.length < 2) continue;
    const res = mergeMeshGroup(bucket.meshes, bucket.material);
    if (!res) continue;

    res.mesh.name = `BatchedStatic_${bucket.floorBucket}_${mergedBatches}`;
    batchGroup.add(res.mesh);
    for (const orig of res.mergedSourceMeshes) {
      orig.visible = false;
      hiddenOriginals++;
    }
    mergedBatches++;
  }

  if (mergedBatches > 0) {
    scene.add(batchGroup);
  }
  return { mergedBatches, hiddenOriginals, group: batchGroup };
}

/**
 * Consolidates multi-part product sub-meshes sharing the same (sku, material).
 * Must be called AFTER productColliders extraction!
 * Updates `productMeshes` in-place and keeps `nodeBySku` bounding boxes accurate.
 */
export function consolidateProductMeshes(productMeshes, nodeBySku, { scene } = {}) {
  if (!Array.isArray(productMeshes) || productMeshes.length === 0 || !scene) {
    return { consolidatedGroups: 0, beforeCount: productMeshes?.length || 0, afterCount: productMeshes?.length || 0 };
  }

  const beforeCount = productMeshes.length;
  const buckets = new Map();
  const kept = [];

  for (const obj of productMeshes) {
    const sku = obj.userData?.sku;
    if (!sku || !obj.visible || !obj.material || Array.isArray(obj.material)) {
      kept.push(obj);
      continue;
    }
    const matKey = getMaterialKey(obj.material);
    if (!matKey) {
      kept.push(obj);
      continue;
    }
    const key = `${sku}::${matKey}`;
    let entry = buckets.get(key);
    if (!entry) {
      entry = { sku, material: obj.material, meshes: [] };
      buckets.set(key, entry);
    }
    entry.meshes.push(obj);
  }

  const batchGroup = new THREE.Group();
  batchGroup.name = 'BatchedProductMeshes';
  let consolidatedGroups = 0;
  const skuBatchedLists = new Map();

  for (const [, bucket] of buckets) {
    if (bucket.meshes.length < 2) {
      kept.push(...bucket.meshes);
      continue;
    }
    const res = mergeMeshGroup(bucket.meshes, bucket.material);
    if (!res) {
      kept.push(...bucket.meshes);
      continue;
    }

    const mergedMesh = res.mesh;
    mergedMesh.name = `SKU_Batch_${bucket.sku}_${consolidatedGroups}`;
    mergedMesh.userData = { sku: bucket.sku };
    batchGroup.add(mergedMesh);
    kept.push(mergedMesh);

    const mergedSet = new Set(res.mergedSourceMeshes);
    for (const orig of bucket.meshes) {
      if (mergedSet.has(orig)) {
        orig.visible = false;
      } else {
        kept.push(orig);
      }
    }

    let list = skuBatchedLists.get(bucket.sku);
    if (!list) {
      list = [];
      skuBatchedLists.set(bucket.sku, list);
    }
    list.push(mergedMesh);
    consolidatedGroups++;
  }

  if (consolidatedGroups > 0) {
    scene.add(batchGroup);
    if (nodeBySku) {
      for (const [sku, list] of skuBatchedLists) {
        const existing = nodeBySku.get(sku);
        // If nodeBySku pointed to a single Mesh that was hidden/merged, point to the merged mesh
        if (existing && existing.isMesh && !existing.visible) {
          nodeBySku.set(sku, list[0]);
        }
      }
    }
  }

  productMeshes.length = 0;
  productMeshes.push(...kept);
  return { consolidatedGroups, beforeCount, afterCount: productMeshes.length, group: batchGroup };
}

/**
 * Caches world-space Box3 bounds for fast ray-box pre-filtering of product meshes.
 */
export function buildProductAimEntries(productMeshes) {
  const entries = [];
  for (const mesh of productMeshes) {
    if (!mesh || !mesh.visible || !mesh.userData?.sku) continue;
    mesh.updateWorldMatrix(true, false);
    const box = new THREE.Box3().setFromObject(mesh);
    if (box.isEmpty()) continue;
    entries.push({ mesh, sku: mesh.userData.sku, box });
  }
  return entries;
}

/**
 * Pre-filters product meshes with cached world Box3 intersection before BVH triangle raycasting,
 * computes product BVH on-demand if unbuilt, and clamps occlusion raycast `far` to `hitDist`.
 */
export function pickAimedProductSku({
  raycaster,
  centerNdc,
  camera,
  aimEntries,
  occlTargets,
  far = 3.2,
}) {
  if (!aimEntries || aimEntries.length === 0) return null;

  raycaster.far = far;
  raycaster.setFromCamera(centerNdc, camera);

  _candidates.length = 0;
  const ray = raycaster.ray;
  const maxDistSq = far * far;

  for (let i = 0; i < aimEntries.length; i++) {
    const entry = aimEntries[i];
    if (!entry.mesh.visible) continue;
    if (ray.intersectsBox(entry.box)) {
      entry.box.clampPoint(ray.origin, _tempVec);
      if (_tempVec.distanceToSquared(ray.origin) <= maxDistSq) {
        _candidates.push(entry.mesh);
      }
    }
  }

  if (_candidates.length === 0) return null;

  for (let i = 0; i < _candidates.length; i++) {
    const geo = _candidates[i].geometry;
    if (geo && !geo.boundsTree && typeof geo.computeBoundsTree === 'function') {
      geo.computeBoundsTree();
    }
  }

  const hits = raycaster.intersectObjects(_candidates, false);
  if (hits.length === 0 || !hits[0].object.userData?.sku) return null;

  const hitDist = hits[0].distance;
  if (occlTargets && occlTargets.length > 0) {
    const prevFar = raycaster.far;
    raycaster.far = hitDist;
    const occlHits = raycaster.intersectObjects(occlTargets, false);
    raycaster.far = prevFar;
    if (occlHits.length > 0 && occlHits[0].distance < hitDist - 0.02) {
      return null;
    }
  }

  return hits[0].object.userData.sku;
}

/**
 * Incrementally computes BVH boundsTrees on product meshes within a strict per-slice
 * time budget (`<= budgetMs` ms) so initial scene startup stays fast and responsive.
 */
export function scheduleProductBvhWarmup(productMeshes, { budgetMs = 2.0 } = {}) {
  if (!Array.isArray(productMeshes) || productMeshes.length === 0) return () => {};
  let idx = 0;
  let cancelled = false;
  let handle = null;

  const rIC = typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function'
    ? window.requestIdleCallback.bind(window)
    : (cb) => setTimeout(() => cb({ timeRemaining: () => budgetMs }), 16);

  const cIC = typeof window !== 'undefined' && typeof window.cancelIdleCallback === 'function'
    ? window.cancelIdleCallback.bind(window)
    : clearTimeout;

  function step(deadline) {
    if (cancelled) return;
    const sliceStart = performance.now();
    const maxSlice = Math.min(budgetMs, Math.max(0.5, deadline?.timeRemaining ? deadline.timeRemaining() : budgetMs));

    while (idx < productMeshes.length) {
      const mesh = productMeshes[idx++];
      const geo = mesh?.geometry;
      if (geo && !geo.boundsTree && typeof geo.computeBoundsTree === 'function') {
        geo.computeBoundsTree();
      }
      if (performance.now() - sliceStart >= maxSlice) {
        break;
      }
    }

    if (idx < productMeshes.length && !cancelled) {
      handle = rIC(step, { timeout: 120 });
    }
  }

  handle = rIC(step, { timeout: 120 });
  return () => {
    cancelled = true;
    if (handle !== null) cIC(handle);
  };
}
