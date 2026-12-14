/**
 * Lively Checkout Station Module for Store Pilot.
 * Creates one modern, animated checkout station per floor (Floor 1 & Floor 2)
 * with zero per-frame heap allocations inside update().
 */

const CHECKOUT_CENTER_X = 0.0;
const CHECKOUT_CENTER_Z = -2.92;
const COUNTER_HALF_W = 1.05; // x in [-1.05, +1.05] (2.10m wide)
const COUNTER_HALF_D = 0.34; // z in [-3.26, -2.58] (0.68m deep)

const QUEUE_ZONE = { minX: -2.15, maxX: -1.30, minZ: -3.05, maxZ: -2.35 };
const COLLECTION_ZONE = { minX: 1.30, maxX: 2.15, minZ: -3.05, maxZ: -2.35 };

function getFloorTheme(floor) {
  if (floor === 2) {
    return {
      primaryHex: '#b45309',
      primaryColor: 0xb45309,
      primaryDarkHex: '#78350f',
      accentHex: '#2dd4bf',
      accentColor: 0x2dd4bf,
      badgeBgHex: '#92400e',
      label: 'CHECKOUT 2',
    };
  }
  return {
    primaryHex: '#0f766e',
    primaryColor: 0x0f766e,
    primaryDarkHex: '#115e59',
    accentHex: '#2dd4bf',
    accentColor: 0x2dd4bf,
    badgeBgHex: '#0d9488',
    label: 'CHECKOUT 1',
  };
}

function createConveyorTexture(THREE, theme) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#18202c';
  ctx.fillRect(0, 0, 512, 128);

  // Subtle ribbed belt stripes
  ctx.fillStyle = '#202a38';
  for (let x = 0; x < 512; x += 32) {
    ctx.fillRect(x, 0, 4, 128);
  }

  // Edge rails
  ctx.fillStyle = theme.primaryHex;
  ctx.fillRect(0, 0, 512, 8);
  ctx.fillRect(0, 120, 512, 8);

  // Repeating directional chevrons pointing +X
  ctx.strokeStyle = theme.accentHex;
  ctx.globalAlpha = 0.45;
  ctx.lineWidth = 6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let cx = 32; cx < 512; cx += 64) {
    ctx.beginPath();
    ctx.moveTo(cx - 14, 34);
    ctx.lineTo(cx + 12, 64);
    ctx.lineTo(cx - 14, 94);
    ctx.stroke();
  }
  ctx.globalAlpha = 1.0;

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3.2, 1);
  return tex;
}

function createOverheadSignTexture(THREE, floor, theme) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  // Deep slate panel
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 1024, 256);

  // Top and bottom floor-themed accent bars
  ctx.fillStyle = theme.primaryHex;
  ctx.fillRect(0, 0, 1024, 24);
  ctx.fillStyle = theme.accentHex;
  ctx.fillRect(0, 232, 1024, 24);

  // Inner border
  ctx.strokeStyle = 'rgba(45, 212, 191, 0.45)';
  ctx.lineWidth = 4;
  ctx.strokeRect(18, 34, 988, 188);

  // Lane number pill
  ctx.fillStyle = theme.badgeBgHex;
  ctx.fillRect(46, 56, 136, 144);
  ctx.strokeStyle = theme.accentHex;
  ctx.lineWidth = 3;
  ctx.strokeRect(46, 56, 136, 144);

  ctx.fillStyle = '#f8fafc';
  ctx.font = '800 84px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(floor), 114, 132);

  // Main headline
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 62px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(`CHECKOUT ${floor}`, 216, 104);

  // OPEN pill
  ctx.fillStyle = '#065f46';
  ctx.fillRect(720, 66, 248, 70);
  ctx.strokeStyle = '#34d399';
  ctx.lineWidth = 3;
  ctx.strokeRect(720, 66, 248, 70);

  ctx.fillStyle = '#6ee7b7';
  ctx.font = '800 40px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('• OPEN', 844, 103);

  // Subtitle
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '600 30px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('SCAN, PAY & COLLECT PRODUCTS', 216, 174);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createZoneMatTexture(THREE, mode, theme) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 420;
  const ctx = canvas.getContext('2d');

  ctx.clearRect(0, 0, 512, 420);

  const isQueue = mode === 'queue';
  const borderCol = isQueue ? theme.accentHex : '#34d399';
  const fillCol = isQueue ? 'rgba(15, 23, 42, 0.84)' : 'rgba(6, 46, 38, 0.84)';

  // Rounded mat body
  ctx.fillStyle = fillCol;
  ctx.beginPath();
  ctx.roundRect(14, 14, 484, 392, 28);
  ctx.fill();

  ctx.strokeStyle = borderCol;
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.roundRect(14, 14, 484, 392, 28);
  ctx.stroke();

  // Inner dashed footprint guide
  ctx.save();
  ctx.setLineDash([18, 12]);
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.35)';
  ctx.lineWidth = 4;
  ctx.strokeRect(40, 40, 432, 340);
  ctx.restore();

  if (isQueue) {
    // Directional arrows pointing +X toward conveyor
    ctx.strokeStyle = theme.accentHex;
    ctx.lineWidth = 14;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 0; i < 3; i++) {
      const ax = 156 + i * 76;
      ctx.beginPath();
      ctx.moveTo(ax - 24, 124);
      ctx.lineTo(ax + 16, 166);
      ctx.lineTo(ax - 24, 208);
      ctx.stroke();
    }

    ctx.fillStyle = '#f8fafc';
    ctx.font = '800 46px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('QUEUE HERE →', 256, 296);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 24px system-ui, -apple-system, sans-serif';
    ctx.fillText('PLACE ITEMS ON BELT', 256, 348);
  } else {
    // Bag icon
    ctx.strokeStyle = '#6ee7b7';
    ctx.lineWidth = 10;
    ctx.strokeRect(204, 114, 104, 108);
    ctx.beginPath();
    ctx.arc(256, 114, 28, Math.PI, 0);
    ctx.stroke();

    ctx.fillStyle = '#ecfdf5';
    ctx.font = '800 40px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('COLLECT', 256, 276);
    ctx.fillText('PRODUCTS', 256, 326);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createPosScreenController(THREE, floor, theme) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 320;
  const ctx = canvas.getContext('2d');

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;

  let lastCount = -1;
  let lastTotal = -1;

  function draw(count, total) {
    const safeCount = Math.max(0, Math.round(Number(count) || 0));
    const safeTotal = Math.max(0, Number(total) || 0);
    if (safeCount === lastCount && Math.abs(safeTotal - lastTotal) < 0.005) {
      return;
    }
    lastCount = safeCount;
    lastTotal = safeTotal;

    // Screen background
    ctx.fillStyle = '#071324';
    ctx.fillRect(0, 0, 512, 320);

    // Header band
    ctx.fillStyle = theme.primaryHex;
    ctx.fillRect(0, 0, 512, 62);

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 28px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`CHECKOUT ${floor} • OPEN`, 22, 32);

    // Status pill
    ctx.fillStyle = '#064e3b';
    ctx.fillRect(376, 14, 118, 34);
    ctx.fillStyle = '#6ee7b7';
    ctx.font = '700 18px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('ONLINE', 435, 32);

    // Cart readouts
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(22, 82, 468, 152);
    ctx.strokeStyle = theme.accentHex;
    ctx.lineWidth = 2;
    ctx.strokeRect(22, 82, 468, 152);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 22px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('ITEMS IN CART', 44, 120);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '800 44px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(String(safeCount), 468, 120);

    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(42, 156);
    ctx.lineTo(470, 156);
    ctx.stroke();

    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 22px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('TOTAL DUE', 44, 198);

    ctx.fillStyle = '#fde68a';
    ctx.font = '800 46px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`₹${safeTotal.toFixed(0)}`, 468, 198);

    // Footer instruction
    ctx.fillStyle = safeCount > 0 ? '#34d399' : '#38bdf8';
    ctx.font = '700 22px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(
      safeCount > 0 ? 'CLICK COUNTER TO COMPLETE CHECKOUT' : 'READY FOR SCAN • ADD ITEMS FROM SHELVES',
      256,
      278
    );

    tex.needsUpdate = true;
  }

  draw(0, 0);

  return {
    texture: tex,
    setCartSummary: draw,
  };
}

function createBeltGroceryItems(THREE) {
  const items = [];

  // 1. Milk carton
  const milk = new THREE.Group();
  const milkBody = new THREE.Mesh(
    new THREE.BoxGeometry(0.075, 0.13, 0.075),
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 })
  );
  milkBody.position.y = 0.065;
  const milkStripe = new THREE.Mesh(
    new THREE.BoxGeometry(0.078, 0.045, 0.078),
    new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.4 })
  );
  milkStripe.position.y = 0.075;
  const milkTop = new THREE.Mesh(
    new THREE.ConeGeometry(0.052, 0.036, 4),
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.5 })
  );
  milkTop.rotation.y = Math.PI * 0.25;
  milkTop.position.y = 0.148;
  milk.add(milkBody, milkStripe, milkTop);
  items.push({ group: milk, phase: 0.0, zOffset: 0.07, baseRotY: 0.18 });

  // 2. Cereal box
  const cereal = new THREE.Group();
  const cerealBody = new THREE.Mesh(
    new THREE.BoxGeometry(0.095, 0.16, 0.05),
    new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.55 })
  );
  cerealBody.position.y = 0.08;
  const cerealPanel = new THREE.Mesh(
    new THREE.BoxGeometry(0.072, 0.085, 0.054),
    new THREE.MeshStandardMaterial({ color: 0xfef3c7, roughness: 0.45 })
  );
  cerealPanel.position.y = 0.09;
  cereal.add(cerealBody, cerealPanel);
  items.push({ group: cereal, phase: 0.25, zOffset: 0.09, baseRotY: -0.25 });

  // 3. Juice bottle
  const juice = new THREE.Group();
  const bottleMat = new THREE.MeshStandardMaterial({ color: 0x16a34a, roughness: 0.28, metalness: 0.05 });
  const bottleBody = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.036, 0.12, 12), bottleMat);
  bottleBody.position.y = 0.06;
  const bottleNeck = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.028, 0.036, 12), bottleMat);
  bottleNeck.position.y = 0.135;
  const bottleCap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.016, 0.016, 0.016, 12),
    new THREE.MeshStandardMaterial({ color: 0xfbbf24, roughness: 0.4 })
  );
  bottleCap.position.y = 0.16;
  juice.add(bottleBody, bottleNeck, bottleCap);
  items.push({ group: juice, phase: 0.5, zOffset: 0.06, baseRotY: 0.0 });

  // 4. Produce tray with apples
  const produce = new THREE.Group();
  const tray = new THREE.Mesh(
    new THREE.BoxGeometry(0.11, 0.026, 0.085),
    new THREE.MeshStandardMaterial({ color: 0x14532d, roughness: 0.65 })
  );
  tray.position.y = 0.013;
  produce.add(tray);
  const appleMatRed = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.35 });
  const appleMatGreen = new THREE.MeshStandardMaterial({ color: 0x65a30d, roughness: 0.35 });
  const appleOffsets = [
    [-0.026, 0.042, -0.015, appleMatRed],
    [0.024, 0.042, -0.012, appleMatGreen],
    [0.0, 0.044, 0.018, appleMatRed],
  ];
  for (let i = 0; i < appleOffsets.length; i++) {
    const ao = appleOffsets[i];
    const apple = new THREE.Mesh(new THREE.SphereGeometry(0.023, 10, 10), ao[3]);
    apple.position.set(ao[0], ao[1], ao[2]);
    produce.add(apple);
  }
  items.push({ group: produce, phase: 0.75, zOffset: 0.08, baseRotY: 0.32 });

  return items;
}

function createCashierAttendant(THREE, theme) {
  const root = new THREE.Group();
  root.name = 'Checkout_Cashier';

  const pantsMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.75 });
  const shirtMat = new THREE.MeshStandardMaterial({ color: theme.primaryColor, roughness: 0.65 });
  const apronMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.7 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xe6b89c, roughness: 0.6 });
  const hairMat = new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.8 });
  const badgeMat = new THREE.MeshStandardMaterial({
    color: theme.accentColor,
    emissive: theme.accentColor,
    emissiveIntensity: 0.35,
    roughness: 0.3,
  });

  // Legs (partially behind counter, grounded at y = 0)
  const legGeo = new THREE.CylinderGeometry(0.055, 0.05, 0.76, 10);
  const leftLeg = new THREE.Mesh(legGeo, pantsMat);
  leftLeg.position.set(-0.085, 0.38, 0);
  const rightLeg = new THREE.Mesh(legGeo, pantsMat);
  rightLeg.position.set(0.085, 0.38, 0);
  root.add(leftLeg, rightLeg);

  // Upper body pivot for breathing motion
  const torsoPivot = new THREE.Group();
  torsoPivot.position.set(0, 0.76, 0);
  root.add(torsoPivot);

  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.125, 0.46, 14), shirtMat);
  torso.position.y = 0.23;
  torso.scale.set(1.12, 1.0, 0.78);
  torsoPivot.add(torso);

  const apron = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.36, 0.03), apronMat);
  apron.position.set(0, 0.19, 0.105);
  torsoPivot.add(apron);

  const badge = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.035, 0.01), badgeMat);
  badge.position.set(0.065, 0.32, 0.125);
  torsoPivot.add(badge);

  // Neck & Head pivot
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.49, 0);
  torsoPivot.add(headPivot);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.048, 0.06, 10), skinMat);
  neck.position.y = 0.03;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.115, 16, 14), skinMat);
  head.position.y = 0.145;
  head.scale.set(0.92, 1.04, 0.96);

  const hair = new THREE.Mesh(
    new THREE.SphereGeometry(0.12, 14, 12, 0, Math.PI * 2, 0, Math.PI * 0.56),
    hairMat
  );
  hair.position.set(0, 0.155, -0.01);
  hair.rotation.x = -0.18;

  // Subtle visor/headset mic
  const headsetBand = new THREE.Mesh(
    new THREE.TorusGeometry(0.115, 0.01, 6, 16, Math.PI),
    apronMat
  );
  headsetBand.position.set(0, 0.16, 0);
  headsetBand.rotation.y = Math.PI * 0.5;
  headPivot.add(neck, head, hair, headsetBand);

  // Left & Right shoulder arm pivots
  const armGeo = new THREE.CylinderGeometry(0.038, 0.032, 0.34, 10);
  const handGeo = new THREE.SphereGeometry(0.036, 10, 10);

  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.185, 0.41, 0);
  const leftArm = new THREE.Mesh(armGeo, shirtMat);
  leftArm.position.y = -0.16;
  const leftHand = new THREE.Mesh(handGeo, skinMat);
  leftHand.position.y = -0.34;
  leftArmPivot.add(leftArm, leftHand);
  leftArmPivot.rotation.set(-0.48, 0, 0.12);
  torsoPivot.add(leftArmPivot);

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.185, 0.41, 0);
  const rightArm = new THREE.Mesh(armGeo, shirtMat);
  rightArm.position.y = -0.16;
  const rightHand = new THREE.Mesh(handGeo, skinMat);
  rightHand.position.y = -0.34;
  rightArmPivot.add(rightArm, rightHand);
  rightArmPivot.rotation.set(-0.62, 0, -0.14);
  torsoPivot.add(rightArmPivot);

  return {
    root,
    torsoPivot,
    headPivot,
    leftArmPivot,
    rightArmPivot,
  };
}

export function buildCheckoutStation({ THREE, floor = 1 } = {}) {
  if (!THREE) {
    throw new Error('buildCheckoutStation requires a THREE instance');
  }
  const baseY = floor === 2 ? 3.28 : 0.0;
  const theme = getFloorTheme(floor);

  const stationGroup = new THREE.Group();
  stationGroup.name = `Checkout_Station_Floor${floor}`;
  stationGroup.position.set(CHECKOUT_CENTER_X, baseY, CHECKOUT_CENTER_Z);

  const interactiveMeshes = [];
  const colliderMeshes = [];

  function registerInteractive(mesh) {
    mesh.userData.checkoutFloor = floor;
    mesh.userData.isCheckoutInteractive = true;
    interactiveMeshes.push(mesh);
    return mesh;
  }

  // Shared materials
  const slateMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.55, metalness: 0.15 });
  const counterTopMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.42, metalness: 0.25 });
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.3, metalness: 0.75 });
  const chromeMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.2, metalness: 0.88 });
  const accentMat = new THREE.MeshStandardMaterial({
    color: theme.primaryColor,
    roughness: 0.4,
    metalness: 0.2,
  });
  const glowStripeMat = new THREE.MeshStandardMaterial({
    color: theme.accentColor,
    emissive: theme.accentColor,
    emissiveIntensity: 0.65,
    roughness: 0.3,
  });

  // 1. Main Counter Body (x in [-1.05, +0.40], z in [-0.34, +0.34])
  const mainCabinet = registerInteractive(
    new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.86, 0.68), slateMat)
  );
  mainCabinet.position.set(-0.325, 0.43, 0);
  stationGroup.add(mainCabinet);

  // Front & back floor-accented kick/facade panels
  const frontAccentPanel = registerInteractive(
    new THREE.Mesh(new THREE.BoxGeometry(1.41, 0.52, 0.025), accentMat)
  );
  frontAccentPanel.position.set(-0.325, 0.44, 0.342);
  stationGroup.add(frontAccentPanel);

  const frontGlowStripe = new THREE.Mesh(new THREE.BoxGeometry(1.41, 0.04, 0.03), glowStripeMat);
  frontGlowStripe.position.set(-0.325, 0.74, 0.343);
  stationGroup.add(frontGlowStripe);

  // Main Countertop Deck (with brushed steel trim)
  const mainTop = registerInteractive(
    new THREE.Mesh(new THREE.BoxGeometry(1.47, 0.04, 0.70), counterTopMat)
  );
  mainTop.position.set(-0.325, 0.88, 0);
  stationGroup.add(mainTop);

  // Customer-side stainless bumper rail
  const frontTrim = new THREE.Mesh(new THREE.BoxGeometry(2.12, 0.035, 0.035), steelMat);
  frontTrim.position.set(0.0, 0.82, 0.35);
  stationGroup.add(frontTrim);

  // 2. Animated Conveyor Belt (x in [-0.98, +0.02], z in [-0.08, +0.24])
  const beltTex = createConveyorTexture(THREE, theme);
  const beltMesh = registerInteractive(
    new THREE.Mesh(
      new THREE.BoxGeometry(1.00, 0.022, 0.32),
      new THREE.MeshStandardMaterial({ map: beltTex, roughness: 0.75, metalness: 0.08 })
    )
  );
  beltMesh.position.set(-0.48, 0.905, 0.08);
  stationGroup.add(beltMesh);

  // Conveyor side guide rails
  const beltBackRail = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.032, 0.022), steelMat);
  beltBackRail.position.set(-0.48, 0.915, -0.09);
  const beltFrontRail = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.032, 0.022), steelMat);
  beltFrontRail.position.set(-0.48, 0.915, 0.25);
  stationGroup.add(beltBackRail, beltFrontRail);

  // Moving 3D grocery items along belt (x: -0.82 -> -0.05)
  const beltItems = createBeltGroceryItems(THREE);
  for (let i = 0; i < beltItems.length; i++) {
    const it = beltItems[i];
    it.group.position.set(-0.82, 0.916, it.zOffset);
    it.group.rotation.y = it.baseRotY;
    stationGroup.add(it.group);
  }

  // 3. Barcode Scanner & Laser Plane (at x = +0.04, z = +0.08)
  const scannerBase = registerInteractive(
    new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.03, 0.26), slateMat)
  );
  scannerBase.position.set(0.08, 0.905, 0.08);
  stationGroup.add(scannerBase);

  const scannerGlassMat = new THREE.MeshStandardMaterial({
    color: 0x064e3b,
    emissive: 0x14b8a6,
    emissiveIntensity: 0.45,
    roughness: 0.15,
    metalness: 0.4,
  });
  const scannerGlass = registerInteractive(
    new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.012, 0.18), scannerGlassMat)
  );
  scannerGlass.position.set(0.08, 0.922, 0.08);
  stationGroup.add(scannerGlass);

  // Upright barcode scanner tower behind the flatbed glass
  const scannerTower = registerInteractive(
    new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.22, 0.07), slateMat)
  );
  scannerTower.position.set(0.08, 1.02, -0.06);
  stationGroup.add(scannerTower);

  const scannerWindowMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    emissive: 0x22d3ee,
    emissiveIntensity: 0.55,
    roughness: 0.12,
  });
  const scannerWindow = registerInteractive(
    new THREE.Mesh(new THREE.PlaneGeometry(0.13, 0.14), scannerWindowMat)
  );
  scannerWindow.position.set(0.08, 1.02, -0.023);
  stationGroup.add(scannerWindow);

  // Pulsing laser scan plane
  const laserMat = new THREE.MeshBasicMaterial({
    color: 0x22d3ee,
    transparent: true,
    opacity: 0.45,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const laserPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.14), laserMat);
  laserPlane.position.set(0.08, 1.01, 0.06);
  laserPlane.rotation.x = Math.PI * 0.18;
  stationGroup.add(laserPlane);

  // Acrylic customer shield beside scanner
  const shieldMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.015, 0.34, 0.46),
    new THREE.MeshStandardMaterial({
      color: 0xcffafe,
      transparent: true,
      opacity: 0.22,
      roughness: 0.1,
      metalness: 0.1,
      depthWrite: false,
    })
  );
  shieldMesh.position.set(0.22, 1.08, 0.05);
  stationGroup.add(shieldMesh);

  // 4. Double-Sided Live POS Terminal (at x = +0.28, y = 1.24, z = -0.04)
  const posController = createPosScreenController(THREE, floor, theme);
  const posStand = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.028, 0.30, 12), chromeMat);
  posStand.position.set(0.28, 1.04, -0.05);
  stationGroup.add(posStand);

  const posHousing = registerInteractive(
    new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.24, 0.045), slateMat)
  );
  posHousing.position.set(0.28, 1.24, -0.05);
  posHousing.rotation.y = -0.18;
  stationGroup.add(posHousing);

  const posScreenMat = new THREE.MeshBasicMaterial({ map: posController.texture });
  const posScreenFront = registerInteractive(new THREE.Mesh(new THREE.PlaneGeometry(0.33, 0.21), posScreenMat));
  posScreenFront.position.set(0, 0, 0.024);
  const posScreenBack = registerInteractive(new THREE.Mesh(new THREE.PlaneGeometry(0.33, 0.21), posScreenMat));
  posScreenBack.position.set(0, 0, -0.024);
  posScreenBack.rotation.y = Math.PI;
  posHousing.add(posScreenFront, posScreenBack);

  // 5. Card / Tap-to-Pay Terminal (at x = +0.28, y = 0.96, z = +0.24)
  const tapPedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.022, 0.08, 10), chromeMat);
  tapPedestal.position.set(0.28, 0.93, 0.24);
  stationGroup.add(tapPedestal);

  const tapBody = registerInteractive(
    new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.035, 0.15), slateMat)
  );
  tapBody.position.set(0.28, 0.985, 0.24);
  tapBody.rotation.x = 0.45;
  stationGroup.add(tapBody);

  const tapScreen = registerInteractive(
    new THREE.Mesh(
      new THREE.PlaneGeometry(0.082, 0.068),
      new THREE.MeshStandardMaterial({
        color: 0x0f172a,
        emissive: 0x0ea5e9,
        emissiveIntensity: 0.45,
        roughness: 0.2,
      })
    )
  );
  tapScreen.position.set(0, 0.019, -0.015);
  tapScreen.rotation.x = -Math.PI * 0.5;
  tapBody.add(tapScreen);

  const tapLedMat = new THREE.MeshStandardMaterial({
    color: 0x10b981,
    emissive: 0x10b981,
    emissiveIntensity: 1.0,
    roughness: 0.2,
  });
  const tapLed = new THREE.Mesh(new THREE.SphereGeometry(0.01, 10, 10), tapLedMat);
  tapLed.position.set(0.032, 0.021, 0.042);
  tapBody.add(tapLed);

  // 6. East-Side Bagging & Product Collection Shelf (x in [+0.40, +1.05])
  const bagCabinet = registerInteractive(
    new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.76, 0.68), slateMat)
  );
  bagCabinet.position.set(0.725, 0.38, 0);
  stationGroup.add(bagCabinet);

  const bagAccentPanel = registerInteractive(
    new THREE.Mesh(new THREE.BoxGeometry(0.61, 0.44, 0.025), accentMat)
  );
  bagAccentPanel.position.set(0.725, 0.39, 0.342);
  stationGroup.add(bagAccentPanel);

  const bagShelfTop = registerInteractive(
    new THREE.Mesh(new THREE.BoxGeometry(0.67, 0.036, 0.70), steelMat)
  );
  bagShelfTop.position.set(0.725, 0.778, 0);
  stationGroup.add(bagShelfTop);

  // Standing shopping bags & packed collection crate on East shelf
  const kraftMat = new THREE.MeshStandardMaterial({ color: 0xd6b07a, roughness: 0.82 });
  const reusableMat = new THREE.MeshStandardMaterial({ color: theme.primaryColor, roughness: 0.7 });
  const handleMat = new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.75 });

  // Bag 1: Kraft paper bag
  const bag1 = new THREE.Group();
  bag1.position.set(0.54, 0.796, -0.05);
  bag1.rotation.y = 0.14;
  const bag1Body = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.24, 0.11), kraftMat);
  bag1Body.position.y = 0.12;
  const bag1Handle = new THREE.Mesh(new THREE.TorusGeometry(0.035, 0.006, 6, 12, Math.PI), handleMat);
  bag1Handle.position.set(0, 0.24, 0.045);
  const bag1HandleBack = bag1Handle.clone();
  bag1HandleBack.position.z = -0.045;
  bag1.add(bag1Body, bag1Handle, bag1HandleBack);
  stationGroup.add(bag1);

  // Bag 2: Reusable store tote bag
  const bag2 = new THREE.Group();
  bag2.position.set(0.66, 0.796, 0.12);
  bag2.rotation.y = -0.22;
  const bag2Body = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.22, 0.12), reusableMat);
  bag2Body.position.y = 0.11;
  const bag2Band = new THREE.Mesh(new THREE.BoxGeometry(0.164, 0.04, 0.124), glowStripeMat);
  bag2Band.position.y = 0.15;
  const bag2Handle = new THREE.Mesh(new THREE.TorusGeometry(0.038, 0.006, 6, 12, Math.PI), chromeMat);
  bag2Handle.position.set(0, 0.22, 0.048);
  bag2.add(bag2Body, bag2Band, bag2Handle);
  stationGroup.add(bag2);

  // Packed collection crate on East end
  const crateGroup = new THREE.Group();
  crateGroup.position.set(0.88, 0.796, 0.03);
  const crateMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.6 });
  const crateBase = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.02, 0.30), crateMat);
  crateBase.position.y = 0.01;
  const crateFront = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.12, 0.018), crateMat);
  crateFront.position.set(0, 0.06, 0.141);
  const crateBack = crateFront.clone();
  crateBack.position.z = -0.141;
  const crateLeft = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.12, 0.28), crateMat);
  crateLeft.position.set(-0.111, 0.06, 0);
  const crateRight = crateLeft.clone();
  crateRight.position.x = 0.111;
  const packedBox = new THREE.Mesh(
    new THREE.BoxGeometry(0.11, 0.13, 0.09),
    new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.5 })
  );
  packedBox.position.set(-0.04, 0.08, -0.04);
  packedBox.rotation.y = 0.2;
  const packedJar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.042, 0.042, 0.12, 12),
    new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.35 })
  );
  packedJar.position.set(0.05, 0.075, 0.05);
  crateGroup.add(crateBase, crateFront, crateBack, crateLeft, crateRight, packedBox, packedJar);
  stationGroup.add(crateGroup);

  // 7. Twin Overhead Gantry Posts + Double-Sided "CHECKOUT • OPEN" Sign & Beacon
  const postGeo = new THREE.CylinderGeometry(0.026, 0.03, 1.32, 12);
  const postLeft = new THREE.Mesh(postGeo, steelMat);
  postLeft.position.set(-0.92, 1.50, -0.26);
  const postRight = new THREE.Mesh(postGeo, steelMat);
  postRight.position.set(0.92, 1.50, -0.26);
  stationGroup.add(postLeft, postRight);

  // Horizontal support bar
  const crossbar = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 1.88, 12), steelMat);
  crossbar.rotation.z = Math.PI * 0.5;
  crossbar.position.set(0.0, 2.12, -0.26);
  stationGroup.add(crossbar);

  // Double-sided overhead sign box (centered at y = baseY + 2.12)
  const signTex = createOverheadSignTexture(THREE, floor, theme);
  const signFrame = registerInteractive(
    new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.40, 0.065), slateMat)
  );
  signFrame.position.set(0.0, 2.12, -0.26);
  stationGroup.add(signFrame);

  const signFaceMat = new THREE.MeshBasicMaterial({ map: signTex, side: THREE.FrontSide });
  const signFront = registerInteractive(new THREE.Mesh(new THREE.PlaneGeometry(1.52, 0.36), signFaceMat));
  signFront.position.set(0, 0, 0.035);
  const signBack = registerInteractive(new THREE.Mesh(new THREE.PlaneGeometry(1.52, 0.36), signFaceMat));
  signBack.position.set(0, 0, -0.035);
  signBack.rotation.y = Math.PI;
  signFrame.add(signFront, signBack);

  // Pulsing status beacon on top of overhead sign
  const beaconBase = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 0.03, 14), chromeMat);
  beaconBase.position.set(0.0, 2.335, -0.26);
  stationGroup.add(beaconBase);

  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0x34d399,
    emissive: 0x10b981,
    emissiveIntensity: 1.2,
    roughness: 0.2,
  });
  const beaconDome = new THREE.Mesh(new THREE.SphereGeometry(0.05, 16, 12), beaconMat);
  beaconDome.position.set(0.0, 2.37, -0.26);
  stationGroup.add(beaconDome);

  const beaconHaloMat = new THREE.MeshBasicMaterial({
    color: 0x6ee7b7,
    transparent: true,
    opacity: 0.4,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const beaconHalo = new THREE.Mesh(new THREE.RingGeometry(0.065, 0.11, 24), beaconHaloMat);
  beaconHalo.rotation.x = -Math.PI * 0.5;
  beaconHalo.position.set(0.0, 2.35, -0.26);
  stationGroup.add(beaconHalo);

  // 8. Animated Cashier Attendant behind counter (world x = -0.05, z = -3.45 -> local z = -0.53)
  const cashier = createCashierAttendant(THREE, theme);
  cashier.root.position.set(-0.05, 0, -0.53);
  stationGroup.add(cashier.root);

  // 9. Flush Floor Zone Decals (Non-collidable, outside [-1.25, +1.25])
  const queueMatTex = createZoneMatTexture(THREE, 'queue', theme);
  const queueMatMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(0.85, 0.70),
    new THREE.MeshBasicMaterial({
      map: queueMatTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
  );
  queueMatMesh.name = `Checkout_QueueMat_F${floor}`;
  queueMatMesh.rotation.x = -Math.PI * 0.5;
  queueMatMesh.position.set(-1.725, 0.003, 0.22); // world x = -1.725, z = -2.70
  stationGroup.add(queueMatMesh);

  const collectMatTex = createZoneMatTexture(THREE, 'collect', theme);
  const collectMatMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(0.85, 0.70),
    new THREE.MeshBasicMaterial({
      map: collectMatTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
  );
  collectMatMesh.name = `Checkout_CollectMat_F${floor}`;
  collectMatMesh.rotation.x = -Math.PI * 0.5;
  collectMatMesh.position.set(1.725, 0.003, 0.22); // world x = +1.725, z = -2.70
  stationGroup.add(collectMatMesh);

  // 10. Invisible BVH-accelerated BoxGeometry Collider (x in [-1.05,+1.05], z in [-3.26,-2.58], y in [baseY, baseY+1.15])
  const colliderGeo = new THREE.BoxGeometry(COUNTER_HALF_W * 2, 1.15, COUNTER_HALF_D * 2);
  if (typeof colliderGeo.computeBoundsTree === 'function') {
    colliderGeo.computeBoundsTree();
  }
  const colliderMat = new THREE.MeshBasicMaterial({
    visible: false,
    side: THREE.FrontSide,
  });
  const colliderMesh = new THREE.Mesh(colliderGeo, colliderMat);
  colliderMesh.name = `Checkout_Collider_F${floor}`;
  colliderMesh.visible = false;
  colliderMesh.position.set(0.0, 0.575, 0.0);
  stationGroup.add(colliderMesh);
  colliderMeshes.push(colliderMesh);

  // Per-station mutable scalar animation state (zero allocations in update)
  let beltScroll = 0;
  let scanFlashTimer = 0;

  function triggerScanPulse() {
    scanFlashTimer = 0.55;
  }

  function update(safeDt, elapsedSec) {
    // Scroll conveyor belt texture smoothly toward +X
    beltScroll = (beltScroll - safeDt * 0.42) % 1.0;
    if (beltScroll < 0) beltScroll += 1.0;
    beltTex.offset.x = beltScroll;

    if (scanFlashTimer > 0) {
      scanFlashTimer = Math.max(0, scanFlashTimer - safeDt);
    }

    // Move 4 grocery items along conveyor (x: -0.82 -> -0.05)
    let itemNearScanner = false;
    const cycleRate = 0.16;
    for (let i = 0; i < beltItems.length; i++) {
      const it = beltItems[i];
      const u = (elapsedSec * cycleRate + it.phase) % 1.0;
      const px = -0.82 + u * 0.77; // -0.82 .. -0.05
      it.group.position.x = px;

      // Smooth fade-in/fade-out scale near belt entry and scanner exit
      let s = 1.0;
      if (u < 0.08) {
        s = 0.15 + (u / 0.08) * 0.85;
      } else if (u > 0.90) {
        s = 0.15 + ((1.0 - u) / 0.10) * 0.85;
      }
      it.group.scale.setScalar(s);

      if (u > 0.82 && u < 0.94) {
        itemNearScanner = true;
      }
    }

    // Pulse scanner laser & glass
    const scanWave = 0.5 + 0.5 * Math.sin(elapsedSec * 7.5);
    const boost = scanFlashTimer > 0 ? 0.55 : (itemNearScanner ? 0.35 : 0.0);
    laserMat.opacity = 0.25 + scanWave * 0.35 + boost * 0.4;
    laserPlane.position.z = 0.05 + Math.sin(elapsedSec * 6.0) * 0.035;
    scannerGlassMat.emissiveIntensity = 0.35 + scanWave * 0.3 + boost * 1.1;
    scannerWindowMat.emissiveIntensity = 0.4 + scanWave * 0.35 + boost * 0.9;

    // Pulse contactless card terminal LED
    const tapPulse = 0.5 + 0.5 * Math.sin(elapsedSec * 3.6);
    tapLedMat.emissiveIntensity = 0.45 + tapPulse * 0.95;

    // Pulse overhead sign beacon
    const beaconPulse = 0.5 + 0.5 * Math.sin(elapsedSec * 2.8);
    beaconMat.emissiveIntensity = 0.65 + beaconPulse * 1.1;
    beaconHaloMat.opacity = 0.20 + beaconPulse * 0.35;
    beaconHalo.scale.setScalar(0.92 + beaconPulse * 0.24);

    // Animate cashier attendant (breathing, subtle head look, scanning arm)
    cashier.torsoPivot.position.y = 0.76 + Math.sin(elapsedSec * 2.1) * 0.008;
    cashier.headPivot.rotation.y = Math.sin(elapsedSec * 0.85) * 0.22;
    cashier.headPivot.rotation.x = 0.06 + Math.sin(elapsedSec * 1.6) * 0.04;
    cashier.rightArmPivot.rotation.x = -0.62 + Math.sin(elapsedSec * 2.6) * 0.16;
    cashier.rightArmPivot.rotation.z = -0.14 + Math.cos(elapsedSec * 2.6) * 0.08;
    cashier.leftArmPivot.rotation.x = -0.48 + Math.sin(elapsedSec * 1.8) * 0.06;
  }

  const info = {
    floor,
    center: { x: CHECKOUT_CENTER_X, y: baseY, z: CHECKOUT_CENTER_Z },
    bounds: {
      minX: CHECKOUT_CENTER_X - COUNTER_HALF_W,
      maxX: CHECKOUT_CENTER_X + COUNTER_HALF_W,
      minZ: CHECKOUT_CENTER_Z - COUNTER_HALF_D,
      maxZ: CHECKOUT_CENTER_Z + COUNTER_HALF_D,
    },
    queueZone: { ...QUEUE_ZONE },
    collectionZone: { ...COLLECTION_ZONE },
  };

  return {
    floor,
    group: stationGroup,
    colliderMeshes,
    interactiveMeshes,
    info,
    setCartSummary: posController.setCartSummary,
    triggerScanPulse,
    update,
  };
}

export function createCheckoutStations({ scene, THREE, floors = [1, 2] } = {}) {
  if (!THREE) {
    throw new Error('createCheckoutStations requires a THREE instance');
  }

  const rootGroup = new THREE.Group();
  rootGroup.name = 'CheckoutStationsRoot';

  const stations = [];
  const colliderMeshesByFloor = { 1: [], 2: [] };
  const interactiveMeshes = [];
  const infoList = [];

  for (let i = 0; i < floors.length; i++) {
    const fl = Number(floors[i]);
    if (fl !== 1 && fl !== 2) continue;

    const st = buildCheckoutStation({ THREE, floor: fl });
    stations.push(st);
    rootGroup.add(st.group);
    infoList.push(st.info);

    for (let c = 0; c < st.colliderMeshes.length; c++) {
      colliderMeshesByFloor[fl].push(st.colliderMeshes[c]);
    }
    for (let m = 0; m < st.interactiveMeshes.length; m++) {
      interactiveMeshes.push(st.interactiveMeshes[m]);
    }
  }

  if (scene) {
    scene.add(rootGroup);
  }
  rootGroup.updateMatrixWorld(true);

  let lastCartCount = 0;
  let lastCartTotal = 0;

  function setCartSummary(count, total) {
    const safeCount = Math.max(0, Math.round(Number(count) || 0));
    const safeTotal = Math.max(0, Number(total) || 0);
    lastCartCount = safeCount;
    lastCartTotal = safeTotal;
    for (let i = 0; i < stations.length; i++) {
      stations[i].setCartSummary(safeCount, safeTotal);
    }
  }

  function triggerScanPulse(floor) {
    for (let i = 0; i < stations.length; i++) {
      if (floor === undefined || floor === null || stations[i].floor === floor) {
        stations[i].triggerScanPulse();
      }
    }
  }

  function update(dt, elapsedSec, cartSummary) {
    const safeDt = dt > 0 && dt < 0.2 ? dt : 0.016;
    const safeElapsed = Number.isFinite(elapsedSec) ? elapsedSec : 0;

    if (cartSummary && typeof cartSummary === 'object') {
      const c = Math.max(0, Math.round(Number(cartSummary.count) || 0));
      const t = Math.max(0, Number(cartSummary.total) || 0);
      if (c !== lastCartCount || Math.abs(t - lastCartTotal) >= 0.005) {
        setCartSummary(c, t);
      }
    }

    for (let i = 0; i < stations.length; i++) {
      stations[i].update(safeDt, safeElapsed);
    }
  }

  function getInfo() {
    return infoList;
  }

  return {
    rootGroup,
    stations,
    colliderMeshesByFloor,
    interactiveMeshes,
    update,
    setCartSummary,
    triggerScanPulse,
    getInfo,
  };
}
