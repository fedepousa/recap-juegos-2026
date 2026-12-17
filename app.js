import * as THREE from 'three';
import { SVGLoader } from 'three/addons/loaders/SVGLoader.js';

const DEFAULT_CSV = `Ajedrez, Nicolás
Regicidio, Agus, Brian, Vero
Scoundrel
No Escape, Agus, Martin, Coti
Flip 7, Agus, otros`;

const PLAYER_PALETTE = [
  '#e11d48', '#2563eb', '#16a34a', '#d97706', '#9333ea', '#0891b2',
  '#ea580c', '#db2777', '#4f46e5', '#65a30d', '#0d9488', '#b91c1c',
  '#ca8a04', '#7c3aed', '#0284c7', '#059669', '#c2410c', '#be185d',
];

const OTROS_COLOR = '#94a3b8';
const ME_COLOR = '#1e293b';
const BASE_YAW = Math.PI / 4;
const HEX_RADIUS = 6.2;
const HEX_HEIGHT = 0.65;
const CAM_DIST = 34;
const CAM_HEIGHT = 20;
const CAM_SIN_PITCH = CAM_HEIGHT / Math.hypot(CAM_DIST, CAM_HEIGHT);
const isMobile = window.innerWidth <= 640;

const UP = new THREE.Vector3(0, 1, 0);
const U_AXIS = new THREE.Vector3(Math.SQRT1_2, 0, -Math.SQRT1_2);
const V_AXIS = new THREE.Vector3(Math.SQRT1_2, 0, Math.SQRT1_2);

const svgLoader = new SVGLoader();

// ---------------- UTILIDADES ----------------

function normalizeKey(str) {
  return str
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

function isOtros(name) {
  return /^otros?$/i.test(name.trim());
}

function hashStr(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function seededRng(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

function parseCSVLine(line) {
  const fields = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      fields.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  fields.push(cur.trim());
  return fields.filter(Boolean);
}

function parseCSV(text) {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((line) => {
      const parts = parseCSVLine(line);
      const game = parts[0];
      const seen = new Set();
      const players = [];
      for (const raw of parts.slice(1)) {
        const key = isOtros(raw) ? '__otros__' : normalizeKey(raw);
        if (seen.has(key)) continue;
        seen.add(key);
        players.push(isOtros(raw) ? 'otros' : raw);
      }
      return { game, players };
    })
    .filter((e) => e.game);
}

const yieldFrame = () => new Promise((r) => setTimeout(r, 0));

// ---------------- CACHÉ DE ÍCONOS Y MATERIALES ----------------

const svgTextCache = new Map();
const geoCache = new Map();
const matCache = new Map();

async function fetchSvgText(iconName) {
  if (svgTextCache.has(iconName)) return svgTextCache.get(iconName);
  const url = `https://api.iconify.design/game-icons/${iconName}.svg?color=%23000000`;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    svgTextCache.set(iconName, text);
    return text;
  } catch (e) {
    console.warn(`No se pudo cargar ícono "${iconName}":`, e);
    svgTextCache.set(iconName, null);
    return null;
  }
}

async function getExtrudedIconGeometry(iconName, depthRatio = 0.16) {
  const key = `${iconName}_${depthRatio}`;
  if (geoCache.has(key)) return geoCache.get(key);

  const svgText = await fetchSvgText(iconName);
  if (!svgText) {
    const fallback = new THREE.BoxGeometry(0.65, 0.65, 0.22);
    fallback.translate(0, 0.325, 0);
    geoCache.set(key, fallback);
    return fallback;
  }

  const svgData = svgLoader.parse(svgText);
  const shapes = [];
  for (const path of svgData.paths) {
    if (path.userData?.style?.fill === 'none') continue;
    for (const s of SVGLoader.createShapes(path)) shapes.push(s);
  }

  if (!shapes.length) {
    const fallback = new THREE.BoxGeometry(0.65, 0.65, 0.22);
    fallback.translate(0, 0.325, 0);
    geoCache.set(key, fallback);
    return fallback;
  }

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  const samplePts = isMobile ? 4 : 6;
  for (const s of shapes) {
    for (const pt of s.getPoints(samplePts)) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }
  }
  const maxDim = Math.max(maxX - minX, maxY - minY) || 512;

  const geo = new THREE.ExtrudeGeometry(shapes, {
    depth: maxDim * depthRatio,
    bevelEnabled: true,
    bevelThickness: maxDim * 0.025,
    bevelSize: maxDim * 0.012,
    bevelSegments: 1,
    curveSegments: isMobile ? 3 : 4,
  });

  geo.rotateX(Math.PI);
  geo.computeBoundingBox();

  const box = geo.boundingBox;
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  geo.translate(-center.x, -box.min.y, -center.z);
  const normScale = 1 / Math.max(size.x, size.y, 0.001);
  geo.scale(normScale, normScale, normScale);

  geoCache.set(key, geo);
  return geo;
}

function getTokenMaterial(color, translucent) {
  const key = `${color}_${translucent ? 'tr' : 'op'}`;
  if (matCache.has(key)) return matCache.get(key);

  const c = new THREE.Color(color);
  const hsl = {};
  c.getHSL(hsl);
  const isMetallic =
    (hsl.h > 0.08 && hsl.h < 0.16 && hsl.s > 0.65) ||
    (hsl.s < 0.18 && hsl.l > 0.55 && hsl.l < 0.85);

  let mat;
  if (isMobile) {
    mat = new THREE.MeshStandardMaterial({
      color,
      roughness: translucent ? 0.2 : isMetallic ? 0.3 : 0.5,
      metalness: translucent ? 0.05 : isMetallic ? 0.45 : 0.08,
      transparent: translucent,
      opacity: translucent ? 0.76 : 1.0,
    });
  } else if (translucent) {
    mat = new THREE.MeshPhysicalMaterial({
      color,
      roughness: 0.16,
      metalness: 0.04,
      clearcoat: 1.0,
      clearcoatRoughness: 0.12,
      transparent: true,
      opacity: 0.75,
    });
  } else {
    mat = new THREE.MeshPhysicalMaterial({
      color,
      roughness: isMetallic ? 0.3 : 0.52,
      metalness: isMetallic ? 0.42 : 0.06,
      clearcoat: isMetallic ? 0.4 : 0.18,
      clearcoatRoughness: 0.35,
    });
  }
  matCache.set(key, mat);
  return mat;
}

function createNameSprite(label, dotColor) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 72;
  const ctx = canvas.getContext('2d');

  ctx.font = '700 28px system-ui, -apple-system, sans-serif';
  const textW = ctx.measureText(label).width;
  const pillW = Math.min(244, textW + 58);
  const pillH = 48;
  const x = (256 - pillW) / 2;
  const y = 12;

  ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.16)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(x, y, pillW, pillH, 24);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = dotColor;
  ctx.beginPath();
  ctx.arc(x + 22, y + pillH / 2, 7, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#0f172a';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + 38, y + pillH / 2 + 1, pillW - 50);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(2.3, 0.65, 1);
  sprite.renderOrder = 5;
  return sprite;
}

// ---------------- TEXTURAS DE LOSETAS (12 BIOMAS) ----------------

function makeHexTileTexture(recipe, seed) {
  const SIZE = isMobile ? 128 : 256;
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  const rng = seededRng(seed);
  const scale = SIZE / 256;

  const c0 = recipe.colors?.[0] || '#e2e8f0';
  const c1 = recipe.colors?.[1] || '#cbd5e1';

  ctx.fillStyle = c0;
  ctx.fillRect(0, 0, SIZE, SIZE);

  switch (recipe.biome) {
    case 'checker': {
      const step = SIZE / 8;
      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
          ctx.fillStyle = (x + y) % 2 === 0 ? c0 : c1;
          ctx.fillRect(x * step, y * step, step, step);
        }
      }
      break;
    }
    case 'carpet': {
      ctx.fillStyle = c1;
      ctx.fillRect(SIZE * 0.34, 0, SIZE * 0.32, SIZE);
      ctx.fillStyle = '#f59e0b';
      const border = Math.max(2, 4 * scale);
      ctx.fillRect(SIZE * 0.34, 0, border, SIZE);
      ctx.fillRect(SIZE * 0.66 - border, 0, border, SIZE);
      break;
    }
    case 'moss': {
      ctx.strokeStyle = 'rgba(0,0,0,0.22)';
      ctx.lineWidth = 2 * scale;
      const step = SIZE / 6;
      for (let i = 0; i <= 6; i++) {
        ctx.beginPath(); ctx.moveTo(0, i * step); ctx.lineTo(SIZE, i * step); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(i * step, 0); ctx.lineTo(i * step, SIZE); ctx.stroke();
      }
      for (let i = 0; i < 24; i++) {
        ctx.fillStyle = c1;
        ctx.globalAlpha = 0.45 + rng() * 0.35;
        ctx.beginPath();
        ctx.arc(rng() * SIZE, rng() * SIZE, (5 + rng() * 14) * scale, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      break;
    }
    case 'hazard': {
      const step = 24 * scale;
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 2 * scale;
      for (let i = 0; i < SIZE; i += step) {
        ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, SIZE); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(SIZE, i); ctx.stroke();
      }
      ctx.fillStyle = c1;
      for (let i = -SIZE; i < SIZE * 2; i += step) {
        ctx.beginPath();
        ctx.moveTo(i, 0); ctx.lineTo(i + 10 * scale, 0);
        ctx.lineTo(i - 10 * scale, step); ctx.lineTo(i - 20 * scale, step);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(i, SIZE - step); ctx.lineTo(i + 10 * scale, SIZE - step);
        ctx.lineTo(i - 10 * scale, SIZE); ctx.lineTo(i - 20 * scale, SIZE);
        ctx.fill();
      }
      break;
    }
    case 'wood': {
      const plank = SIZE / 8;
      for (let y = 0; y < SIZE; y += plank) {
        ctx.fillStyle = Math.round(y / plank) % 2 === 0 ? c0 : c1;
        ctx.fillRect(0, y, SIZE, plank);
        ctx.fillStyle = 'rgba(0,0,0,0.14)';
        ctx.fillRect(0, y, SIZE, Math.max(1, 2 * scale));
      }
      break;
    }
    case 'water': {
      ctx.strokeStyle = c1;
      ctx.lineWidth = 3 * scale;
      ctx.globalAlpha = 0.5;
      for (let y = 16 * scale; y < SIZE; y += 28 * scale) {
        ctx.beginPath();
        for (let x = 0; x <= SIZE; x += 8 * scale) {
          const wy = y + Math.sin((x / scale) * 0.08 + y / scale) * 5 * scale;
          if (x === 0) ctx.moveTo(x, wy); else ctx.lineTo(x, wy);
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      break;
    }
    case 'forest': {
      for (let i = 0; i < 32; i++) {
        ctx.fillStyle = c1;
        ctx.globalAlpha = 0.25 + rng() * 0.35;
        ctx.beginPath();
        ctx.arc(rng() * SIZE, rng() * SIZE, (8 + rng() * 20) * scale, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      break;
    }
    case 'sand': {
      ctx.strokeStyle = c1;
      ctx.lineWidth = 6 * scale;
      ctx.globalAlpha = 0.4;
      for (let y = 20 * scale; y < SIZE; y += 38 * scale) {
        ctx.beginPath();
        for (let x = 0; x <= SIZE; x += 10 * scale) {
          const wy = y + Math.sin((x / scale) * 0.035 + (y / scale) * 0.1) * 9 * scale;
          if (x === 0) ctx.moveTo(x, wy); else ctx.lineTo(x, wy);
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      break;
    }
    case 'space': {
      for (let i = 0; i < 10; i++) {
        ctx.fillStyle = c1;
        ctx.globalAlpha = 0.16;
        ctx.beginPath();
        ctx.arc(rng() * SIZE, rng() * SIZE, (18 + rng() * 35) * scale, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      for (let i = 0; i < 60; i++) {
        ctx.fillStyle = '#ffffff';
        ctx.globalAlpha = 0.4 + rng() * 0.6;
        const r = Math.max(1, (0.8 + rng() * 1.6) * scale);
        ctx.fillRect(rng() * SIZE, rng() * SIZE, r, r);
      }
      ctx.globalAlpha = 1;
      break;
    }
    case 'stone': {
      ctx.strokeStyle = c1;
      ctx.lineWidth = 2 * scale;
      const rowH = SIZE / 8;
      const colW = 48 * scale;
      for (let row = 0; row < 8; row++) {
        const y = row * rowH;
        const offset = (row % 2) * (colW / 2);
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(SIZE, y); ctx.stroke();
        for (let x = offset; x < SIZE; x += colW) {
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + rowH); ctx.stroke();
        }
      }
      break;
    }
    case 'parchment': {
      ctx.strokeStyle = c1;
      ctx.lineWidth = 1.5 * scale;
      ctx.globalAlpha = 0.45;
      ctx.beginPath();
      ctx.arc(SIZE / 2, SIZE / 2, SIZE * 0.34, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, SIZE / 2); ctx.lineTo(SIZE, SIZE / 2);
      ctx.moveTo(SIZE / 2, 0); ctx.lineTo(SIZE / 2, SIZE);
      ctx.stroke();
      ctx.globalAlpha = 1;
      break;
    }
    default: {
      const accents = recipe.scatter || [c1];
      for (let i = 0; i < 36; i++) {
        ctx.fillStyle = accents[Math.floor(rng() * accents.length)];
        ctx.globalAlpha = 0.25 + rng() * 0.35;
        ctx.beginPath();
        ctx.arc(rng() * SIZE, rng() * SIZE, (3 + rng() * 8) * scale, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }

  if (!isMobile) {
    for (let i = 0; i < 400; i++) {
      ctx.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.035)';
      ctx.fillRect(rng() * SIZE, rng() * SIZE, 2, 2);
    }
  }

  ctx.strokeStyle = 'rgba(255,255,255,0.34)';
  ctx.lineWidth = 5 * scale;
  ctx.beginPath();
  const r = SIZE * 0.465;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const px = SIZE / 2 + Math.cos(a) * r;
    const py = SIZE / 2 + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = isMobile ? 1 : 4;
  return tex;
}

function fallbackRecipe(name) {
  const h = hashStr(normalizeKey(name));
  return {
    biome: 'solid',
    colors: [`hsl(${h % 360}, 30%, 86%)`, `hsl(${h % 360}, 35%, 74%)`],
    scatter: [`hsl(${h % 360}, 55%, 58%)`, `hsl(${(h + 120) % 360}, 55%, 58%)`],
    props: [
      { icon: 'dice-six-faces-five', res: 15, x: 0, z: -0.6, color: `hsl(${(h + 150) % 360}, 65%, 45%)`, tr: false, rot: 0 },
    ],
  };
}

// ---------------- ESCENA THREE.JS ----------------

const container = document.getElementById('canvas-container');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: !isMobile, powerPreference: 'high-performance' });
} catch (err) {
  document.getElementById('webgl-error').hidden = false;
  throw err;
}

const scene = new THREE.Scene();
scene.background = new THREE.Color('#edeae2');

let aspect = window.innerWidth / window.innerHeight;
const frustumSize = 18;
const camera = new THREE.OrthographicCamera(
  (-frustumSize * aspect) / 2, (frustumSize * aspect) / 2,
  frustumSize / 2, -frustumSize / 2,
  -400, 1200
);

renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, isMobile ? 1.5 : 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
container.appendChild(renderer.domElement);

scene.add(new THREE.HemisphereLight(0xfffdf8, 0xc2bcb0, 0.95));

const dirLight = new THREE.DirectionalLight(0xfffaf0, 1.15);
dirLight.castShadow = true;
const shadowRes = isMobile ? 1024 : 2048;
dirLight.shadow.mapSize.set(shadowRes, shadowRes);
dirLight.shadow.bias = -0.0004;
dirLight.shadow.camera.left = -28;
dirLight.shadow.camera.right = 28;
dirLight.shadow.camera.top = 28;
dirLight.shadow.camera.bottom = -28;
scene.add(dirLight);
scene.add(dirLight.target);

const rimLight = new THREE.DirectionalLight(0xdbeafe, 0.55);
scene.add(rimLight);
scene.add(rimLight.target);

const tablePlane = new THREE.Mesh(
  new THREE.PlaneGeometry(5000, 5000),
  new THREE.ShadowMaterial({ opacity: 0.14 })
);
tablePlane.rotation.x = -Math.PI / 2;
tablePlane.position.y = -0.01;
tablePlane.receiveShadow = true;
scene.add(tablePlane);

// Geometrías y materiales compartidos
const hexGeo = new THREE.CylinderGeometry(HEX_RADIUS, HEX_RADIUS, HEX_HEIGHT, 6);
const plinthGeo = new THREE.CylinderGeometry(1, 1.08, 0.16, 16);
const cardboardEdgeMat = new THREE.MeshStandardMaterial({ color: '#c4b49a', roughness: 0.85 });
const plinthMat = new THREE.MeshStandardMaterial({ color: '#27272a', roughness: 0.6, metalness: 0.15 });
const pathDotGeo = new THREE.CylinderGeometry(0.32, 0.36, 0.22, 12);
const pathDotMat = new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.7 });

// ---------------- ESTADO DEL RECAP ----------------

let catalog = {};
let entries = [];
let playerColorMap = new Map();
let islandCenters = [];
let islandUV = [];
let pathStones = [];
let tileSlots = [];
let tileOtrosLabels = [];
let clickableHexes = [];
let tileRecipes = [];
let tilePropGroups = [];
let tilePropsLoaded = [];
let travelers = new Map();

let worldGroup = new THREE.Group();
scene.add(worldGroup);

let worldVersion = 0;
let currentIndex = 0;
let isOverview = false;
let autoPlayTimer = null;

const targetLookAt = new THREE.Vector3();
const currentLookAt = new THREE.Vector3();
let targetZoom = 1.0;
let targetYaw = BASE_YAW;
let currentYaw = BASE_YAW;

// ---------------- LAYOUT Y COLORES ----------------

function assignPlayerColors(list) {
  playerColorMap = new Map();
  let nextColorIdx = 0;
  for (const entry of list) {
    for (const p of entry.players) {
      if (isOtros(p)) continue;
      const key = normalizeKey(p);
      if (!playerColorMap.has(key)) {
        playerColorMap.set(key, PLAYER_PALETTE[nextColorIdx % PLAYER_PALETTE.length]);
        nextColorIdx++;
      }
    }
  }
}

function getPlayerColor(name) {
  if (isOtros(name)) return OTROS_COLOR;
  return playerColorMap.get(normalizeKey(name)) || PLAYER_PALETTE[0];
}

function computeBoardLayout(count) {
  const cols = count <= 6 ? Math.max(1, count) : Math.ceil(Math.sqrt(count * 1.55));
  const DU = 17.5;
  const DV = 21.0;
  const centers = [];
  const uvs = [];

  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / cols);
    const colInRow = i % cols;
    const col = row % 2 === 0 ? colInRow : cols - 1 - colInRow;
    const u = col * DU;
    const wave = count <= 6 ? Math.sin(i * 1.15) * 3.8 : Math.sin(col * 1.15) * 1.8;
    const v = row * DV + wave;

    const pos = new THREE.Vector3()
      .addScaledVector(U_AXIS, u)
      .addScaledVector(V_AXIS, v);
    pos.y = 0;

    centers.push(pos);
    uvs.push({ u, v });
  }
  return { centers, uvs };
}

function createOtrosCluster(meepleGeo) {
  const cluster = new THREE.Group();
  const mat = getTokenMaterial(OTROS_COLOR, true);
  const offsets = [
    { x: 0, z: 0.24, s: 1.08, r: 0 },
    { x: -0.52, z: -0.22, s: 0.94, r: 0.2 },
    { x: 0.52, z: -0.22, s: 0.94, r: -0.2 },
  ];
  for (const o of offsets) {
    const m = new THREE.Mesh(meepleGeo, mat);
    m.scale.setScalar(o.s);
    m.position.set(o.x, 0, o.z);
    m.rotation.y = o.r;
    m.castShadow = true;
    m.receiveShadow = true;
    cluster.add(m);
  }
  const label = createNameSprite('otros', OTROS_COLOR);
  label.position.set(0, 1.72, 0);
  cluster.add(label);
  return { cluster, label };
}

// ---------------- CARGA PROGRESIVA DE PIEZAS 3D ----------------

async function populateTileProps(idx, version) {
  if (version !== worldVersion || tilePropsLoaded[idx]) return;
  tilePropsLoaded[idx] = true;

  const recipe = tileRecipes[idx];
  const propGroup = tilePropGroups[idx];
  if (!recipe || !propGroup) return;

  for (const prop of recipe.props) {
    if (version !== worldVersion) return;

    const geo = await getExtrudedIconGeometry(prop.icon, 0.16);
    if (version !== worldVersion) return;

    const mat = getTokenMaterial(prop.color, !!prop.tr);
    const pieceSize = (prop.res || 12) * 0.25;

    const holder = new THREE.Group();
    holder.position.set((prop.x || 0) * 0.65, HEX_HEIGHT, (prop.z || 0) * 0.65);
    holder.rotation.y = (prop.rot || 0) * 0.55;

    const plinthR = Math.max(0.55, pieceSize * 0.34);
    const plinthH = 0.16;
    const plinth = new THREE.Mesh(plinthGeo, plinthMat);
    plinth.scale.set(plinthR, 1, plinthR);
    plinth.position.y = plinthH / 2;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    holder.add(plinth);

    const mesh = new THREE.Mesh(geo, mat);
    mesh.scale.setScalar(pieceSize);
    mesh.position.y = plinthH - 0.02;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    holder.add(mesh);

    propGroup.add(holder);
  }
}

function findNextTileToLoad() {
  const n = entries.length;
  if (!n) return -1;
  // Prioriza la loseta actual y se expande hacia afuera (+1, -1, +2, -2...)
  for (let d = 0; d < n; d++) {
    const right = currentIndex + d;
    if (right < n && !tilePropsLoaded[right]) return right;
    if (d > 0) {
      const left = currentIndex - d;
      if (left >= 0 && !tilePropsLoaded[left]) return left;
    }
  }
  return -1;
}

async function runProgressivePropLoader(version) {
  while (version === worldVersion) {
    const sliceStart = performance.now();
    let loadedAny = false;

    while (version === worldVersion && performance.now() - sliceStart < 10) {
      const nextIdx = findNextTileToLoad();
      if (nextIdx === -1) return;
      await populateTileProps(nextIdx, version);
      loadedAny = true;
    }

    if (!loadedAny) return;
    await yieldFrame();
  }
}

// ---------------- CONSTRUCCIÓN DEL TABLERO ----------------

async function buildWorld() {
  stopAutoPlay();
  worldVersion++;
  const version = worldVersion;

  document.getElementById('step-badge').textContent = 'ARMANDO TABLERO...';
  scene.remove(worldGroup);
  worldGroup = new THREE.Group();
  scene.add(worldGroup);

  assignPlayerColors(entries);
  const { centers, uvs } = computeBoardLayout(entries.length);
  islandCenters = centers.map((c) => new THREE.Vector3(c.x, 2.0, c.z));
  islandUV = uvs;
  pathStones = [];
  tileSlots = [];
  tileOtrosLabels = [];
  clickableHexes = [];
  tileRecipes = [];
  tilePropGroups = [];
  tilePropsLoaded = new Array(entries.length).fill(false);
  travelers = new Map();

  const meepleGeo = await getExtrudedIconGeometry('meeple', 0.30);
  if (version !== worldVersion) return;

  const personRegistry = new Map();
  personRegistry.set('__ME__', {
    key: '__ME__',
    displayName: 'Vos',
    color: ME_COLOR,
    appearances: entries.map((_, i) => i),
  });

  // Construimos solo las losetas base, caminos y slots (súper rápido)
  for (let idx = 0; idx < entries.length; idx++) {
    const entry = entries[idx];
    const key = normalizeKey(entry.game);
    const recipe = catalog[key] || fallbackRecipe(entry.game);
    const tilePos = centers[idx];

    tileRecipes.push(recipe);

    const tileGroup = new THREE.Group();
    tileGroup.position.copy(tilePos);
    tileGroup.rotation.y = BASE_YAW;
    worldGroup.add(tileGroup);

    const topTex = makeHexTileTexture(recipe, hashStr(key) + idx * 31);
    const topMat = new THREE.MeshStandardMaterial({ map: topTex, roughness: 0.78 });
    const hexMesh = new THREE.Mesh(hexGeo, [cardboardEdgeMat, topMat, cardboardEdgeMat]);
    hexMesh.position.y = HEX_HEIGHT / 2;
    hexMesh.rotation.y = Math.PI / 6;
    hexMesh.castShadow = true;
    hexMesh.receiveShadow = true;
    hexMesh.userData.tileIndex = idx;
    tileGroup.add(hexMesh);
    clickableHexes.push(hexMesh);

    const propsGroup = new THREE.Group();
    tileGroup.add(propsGroup);
    tilePropGroups.push(propsGroup);

    const frontItems = [{ key: '__ME__', type: 'person', weight: 1.0 }];
    for (const p of entry.players) {
      if (isOtros(p)) {
        frontItems.push({ key: '__OTROS__', type: 'otros', weight: 1.65 });
      } else {
        const pk = normalizeKey(p);
        frontItems.push({ key: pk, type: 'person', weight: 1.0 });
        if (!personRegistry.has(pk)) {
          personRegistry.set(pk, {
            key: pk,
            displayName: p,
            color: getPlayerColor(p),
            appearances: [],
          });
        }
        personRegistry.get(pk).appearances.push(idx);
      }
    }

    const totalWeight = frontItems.reduce((acc, it) => acc + it.weight, 0);
    const unitWidth = totalWeight <= 5.5 ? 1.4 : 7.8 / totalWeight;
    let cursorX = -(totalWeight * unitWidth) / 2;

    const slotMap = new Map();
    let otrosLabel = null;

    for (const item of frontItems) {
      const localX = cursorX + (item.weight * unitWidth) / 2;
      cursorX += item.weight * unitWidth;
      const localZ = 3.85 - Math.abs(localX) * 0.12;

      if (item.type === 'otros') {
        const { cluster, label } = createOtrosCluster(meepleGeo);
        cluster.position.set(localX, HEX_HEIGHT, localZ);
        tileGroup.add(cluster);
        otrosLabel = label;
      } else {
        const worldSlot = new THREE.Vector3(localX, HEX_HEIGHT, localZ)
          .applyAxisAngle(UP, BASE_YAW)
          .add(tilePos);
        slotMap.set(item.key, worldSlot);
      }
    }

    tileSlots.push(slotMap);
    tileOtrosLabels.push(otrosLabel);

    if (idx < entries.length - 1) {
      const nextPos = centers[idx + 1];
      const dist = tilePos.distanceTo(nextPos);
      const margin = Math.min(0.42, (HEX_RADIUS + 1.1) / Math.max(dist, 0.1));
      const stones = [];
      for (let s = 0; s < 3; s++) {
        const t = margin + (s / 2) * (1 - 2 * margin);
        const sx = tilePos.x + (nextPos.x - tilePos.x) * t;
        const sz = tilePos.z + (nextPos.z - tilePos.z) * t;
        const dot = new THREE.Mesh(pathDotGeo, pathDotMat);
        dot.position.set(sx, 0.11, sz);
        dot.castShadow = true;
        dot.receiveShadow = true;
        worldGroup.add(dot);
        stones.push(new THREE.Vector3(sx, 0.22, sz));
      }
      pathStones.push(stones);
    }
  }

  for (const [key, info] of personRegistry.entries()) {
    const group = new THREE.Group();
    group.rotation.y = BASE_YAW;

    const mat = getTokenMaterial(info.color, false);
    const mesh = new THREE.Mesh(meepleGeo, mat);
    mesh.scale.setScalar(1.36);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);

    const label = createNameSprite(info.displayName, info.color);
    label.position.set(0, 1.88, 0);
    group.add(label);

    worldGroup.add(group);

    const startTile = info.appearances[0];
    const startPos = tileSlots[startTile].get(key);
    group.position.copy(startPos);

    travelers.set(key, {
      ...info,
      appearanceSet: new Set(info.appearances),
      group,
      mesh,
      label,
      currentTileIdx: startTile,
      anim: null,
    });
  }

  const slider = document.getElementById('timeline-slider');
  slider.max = Math.max(0, entries.length - 1);
  slider.value = 0;
  document.getElementById('timeline-wrap').hidden = entries.length <= 1;

  currentIndex = 0;
  isOverview = false;
  targetYaw = BASE_YAW;

  // Cargamos las piezas 3D de la primera parada antes de mostrar y el resto en segundo plano
  await populateTileProps(0, version);
  if (version !== worldVersion) return;

  updateFocus(true);
  runProgressivePropLoader(version);
}

// ---------------- MOVIMIENTO DE MEEPLES ----------------

function getDesiredTileForActor(actor, targetIdx) {
  if (actor.key === '__ME__') return targetIdx;
  if (actor.appearanceSet.has(targetIdx)) return targetIdx;

  let lastPlayed = -1;
  for (const t of actor.appearances) {
    if (t < targetIdx) lastPlayed = t;
    else break;
  }
  if (lastPlayed !== -1) return lastPlayed;

  return actor.appearances[0];
}

function updateTravelers(targetIdx, instant = false) {
  const pathHoppers = [];

  for (const actor of travelers.values()) {
    const destTile = getDesiredTileForActor(actor, targetIdx);
    const destPos = tileSlots[destTile].get(actor.key);
    const prevTile = actor.currentTileIdx;

    if (instant) {
      actor.group.position.copy(destPos);
      actor.mesh.rotation.z = 0;
      actor.anim = null;
      actor.currentTileIdx = destTile;
      continue;
    }

    if (destTile !== prevTile) {
      const distTiles = Math.abs(destTile - prevTile);
      if (distTiles === 1) {
        pathHoppers.push({ actor, prevTile, destTile, destPos });
      } else if (distTiles <= 3) {
        actor.anim = {
          type: 'arc',
          start: actor.group.position.clone(),
          end: destPos.clone(),
          elapsed: 0,
          duration: 0.62,
          hopHeight: 3.6,
        };
      } else {
        actor.group.position.copy(destPos);
        actor.anim = {
          type: 'bounce',
          base: destPos.clone(),
          elapsed: 0,
          duration: 0.36,
          hopHeight: 0.85,
        };
      }
      actor.currentTileIdx = destTile;
    } else if (destTile === targetIdx && actor.key !== '__ME__') {
      actor.anim = {
        type: 'bounce',
        base: destPos.clone(),
        elapsed: -0.25,
        duration: 0.38,
        hopHeight: 0.72,
      };
    }
  }

  pathHoppers.sort((a, b) => (a.actor.key === '__ME__' ? -1 : b.actor.key === '__ME__' ? 1 : 0));

  pathHoppers.forEach(({ actor, prevTile, destTile, destPos }, laneIdx) => {
    const forward = destTile > prevTile;
    const edgeIdx = forward ? prevTile : destTile;
    const rawStones = pathStones[edgeIdx] || [];
    const orderedStones = forward ? rawStones : [...rawStones].reverse();

    const dir = new THREE.Vector3().subVectors(destPos, actor.group.position).setY(0).normalize();
    const perp = new THREE.Vector3(-dir.z, 0, dir.x);
    const laneOffset = laneIdx === 0 ? 0 : (laneIdx % 2 === 1 ? 1 : -1) * Math.ceil(laneIdx / 2) * 0.72;

    const waypoints = [actor.group.position.clone()];
    for (const st of orderedStones) {
      waypoints.push(st.clone().addScaledVector(perp, laneOffset));
    }
    waypoints.push(destPos.clone());

    actor.anim = {
      type: 'path',
      points: waypoints,
      elapsed: -laneIdx * 0.065,
      duration: 0.72,
      hopHeight: 1.05,
      tiltDir: forward ? -1 : 1,
    };
  });
}

function tickTravelers(dt) {
  for (const actor of travelers.values()) {
    const a = actor.anim;
    if (!a) continue;

    a.elapsed += dt;
    if (a.elapsed < 0) continue;

    const t = Math.min(1, a.elapsed / a.duration);

    if (a.type === 'path') {
      const segs = a.points.length - 1;
      const scaled = t * segs;
      const segIdx = Math.min(segs - 1, Math.floor(scaled));
      const localT = scaled - segIdx;
      const p0 = a.points[segIdx];
      const p1 = a.points[segIdx + 1];

      actor.group.position.x = p0.x + (p1.x - p0.x) * localT;
      actor.group.position.z = p0.z + (p1.z - p0.z) * localT;
      const baseY = p0.y + (p1.y - p0.y) * localT;
      actor.group.position.y = baseY + Math.sin(localT * Math.PI) * a.hopHeight;
      actor.mesh.rotation.z = Math.sin(localT * Math.PI) * 0.12 * a.tiltDir;
    } else if (a.type === 'arc') {
      const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      actor.group.position.lerpVectors(a.start, a.end, ease);
      actor.group.position.y += Math.sin(t * Math.PI) * a.hopHeight;
      actor.mesh.rotation.z = 0;
    } else if (a.type === 'bounce') {
      actor.group.position.copy(a.base);
      actor.group.position.y = a.base.y + Math.sin(t * Math.PI) * a.hopHeight;
      actor.mesh.rotation.z = 0;
    }

    if (t >= 1) {
      const finalPos = tileSlots[actor.currentTileIdx].get(actor.key);
      actor.group.position.copy(finalPos);
      actor.mesh.rotation.z = 0;
      actor.anim = null;
    }
  }
}

// ---------------- ESTADÍSTICAS Y HUD ----------------

function renderStatsPanel() {
  const soloCount = entries.filter((e) => e.players.length === 0).length;
  const counts = new Map();

  for (const e of entries) {
    for (const p of e.players) {
      if (isOtros(p)) continue;
      const k = normalizeKey(p);
      const prev = counts.get(k) || { name: p, color: getPlayerColor(p), count: 0 };
      prev.count++;
      counts.set(k, prev);
    }
  }

  const ranked = [...counts.values()].sort((a, b) => b.count - a.count);
  const topHtml = ranked.length
    ? `
      <div>
        <div class="top-list-title">Con quienes más compartiste mesa</div>
        <div class="top-list">
          ${ranked.slice(0, 6).map((r) => `
            <span class="pill">
              <span class="dot" style="background:${r.color}"></span>
              ${r.name} · ${r.count}
            </span>
          `).join('')}
        </div>
      </div>`
    : '';

  const panel = document.getElementById('stats-panel');
  panel.innerHTML = `
    <div class="stats-grid">
      <div class="stat-box">
        <div class="stat-val">${entries.length}</div>
        <div class="stat-lbl">Juegos</div>
      </div>
      <div class="stat-box">
        <div class="stat-val">${ranked.length}</div>
        <div class="stat-lbl">Compañeros</div>
      </div>
      <div class="stat-box">
        <div class="stat-val">${soloCount}</div>
        <div class="stat-lbl">Solitarios</div>
      </div>
    </div>
    ${topHtml}
  `;
}

function getTileZoom() {
  const MIN_VISIBLE_WIDTH = 20;
  return Math.min(1.0, Math.max(0.38, (frustumSize * aspect) / MIN_VISIBLE_WIDTH));
}

function updateFocus(instant = false) {
  if (!entries.length) return;

  const playersEl = document.getElementById('players-list');
  const statsEl = document.getElementById('stats-panel');
  const overviewBtn = document.getElementById('btn-overview');
  overviewBtn.classList.toggle('active', isOverview);

  if (isOverview) {
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const uv of islandUV) {
      if (uv.u < minU) minU = uv.u;
      if (uv.u > maxU) maxU = uv.u;
      if (uv.v < minV) minV = uv.v;
      if (uv.v > maxV) maxV = uv.v;
    }

    const midU = (minU + maxU) / 2;
    const midV = (minV + maxV) / 2;
    targetLookAt
      .set(0, 1.5, 0)
      .addScaledVector(U_AXIS, midU)
      .addScaledVector(V_AXIS, midV);

    const spanScreenX = (maxU - minU) + 17;
    const spanScreenY = (maxV - minV) * CAM_SIN_PITCH + 17;
    const zoomX = (frustumSize * aspect) / spanScreenX;
    const zoomY = frustumSize / spanScreenY;
    targetZoom = Math.min(0.95, Math.min(zoomX, zoomY) * 0.86);
    targetYaw = BASE_YAW;

    const sh = Math.min(130, Math.max(30, Math.max(spanScreenX, spanScreenY) * 0.65));
    dirLight.shadow.camera.left = -sh;
    dirLight.shadow.camera.right = sh;
    dirLight.shadow.camera.top = sh;
    dirLight.shadow.camera.bottom = -sh;
    dirLight.shadow.camera.updateProjectionMatrix();

    document.getElementById('step-badge').textContent = `RESUMEN DEL AÑO · ${entries.length} JUEGOS`;
    document.getElementById('game-title').textContent = 'Tu tablero anual';
    playersEl.innerHTML = '';
    renderStatsPanel();
    statsEl.hidden = false;
  } else {
    targetLookAt.copy(islandCenters[currentIndex]);
    targetZoom = getTileZoom();

    dirLight.shadow.camera.left = -28;
    dirLight.shadow.camera.right = 28;
    dirLight.shadow.camera.top = 28;
    dirLight.shadow.camera.bottom = -28;
    dirLight.shadow.camera.updateProjectionMatrix();

    const curr = entries[currentIndex];
    document.getElementById('step-badge').textContent = `PARADA ${currentIndex + 1} DE ${entries.length}`;
    document.getElementById('game-title').textContent = curr.game;
    document.getElementById('timeline-slider').value = currentIndex;
    statsEl.hidden = true;

    playersEl.innerHTML = '';
    if (!curr.players.length) {
      playersEl.innerHTML = `<span class="pill"><span class="dot" style="background:${ME_COLOR}"></span>Solitario</span>`;
    } else {
      for (const p of curr.players) {
        const span = document.createElement('span');
        span.className = 'pill';
        span.innerHTML = `<span class="dot" style="background:${getPlayerColor(p)}"></span>${p}`;
        playersEl.appendChild(span);
      }
    }

    updateTravelers(currentIndex, instant);
  }

  for (const actor of travelers.values()) {
    actor.label.visible = !isOverview && actor.currentTileIdx === currentIndex;
  }
  tileOtrosLabels.forEach((lbl, idx) => {
    if (lbl) lbl.visible = !isOverview && idx === currentIndex;
  });

  if (instant) {
    currentLookAt.copy(targetLookAt);
    currentYaw = targetYaw;
    camera.zoom = targetZoom;
    camera.updateProjectionMatrix();
  }
}

// ---------------- CONTROLES E INTERACCIÓN ----------------

function stopAutoPlay() {
  if (autoPlayTimer) {
    clearInterval(autoPlayTimer);
    autoPlayTimer = null;
    document.getElementById('btn-play').textContent = '▶ Play';
  }
}

function goTo(index) {
  if (!entries.length) return;
  isOverview = false;
  targetYaw = BASE_YAW;
  currentIndex = ((index % entries.length) + entries.length) % entries.length;
  updateFocus();
}

const goNext = () => goTo(currentIndex + 1);
const goPrev = () => goTo(currentIndex - 1);

document.getElementById('btn-next').onclick = () => { stopAutoPlay(); goNext(); };
document.getElementById('btn-prev').onclick = () => { stopAutoPlay(); goPrev(); };
document.getElementById('btn-overview').onclick = () => {
  stopAutoPlay();
  isOverview = !isOverview;
  updateFocus();
};

document.getElementById('btn-play').onclick = (e) => {
  if (autoPlayTimer) {
    stopAutoPlay();
  } else {
    isOverview = false;
    e.target.textContent = '⏸ Pausa';
    autoPlayTimer = setInterval(() => {
      if (currentIndex === entries.length - 1) {
        stopAutoPlay();
        isOverview = true;
        updateFocus();
      } else {
        goNext();
      }
    }, 2600);
  }
};

document.getElementById('timeline-slider').addEventListener('input', (e) => {
  stopAutoPlay();
  goTo(Number(e.target.value));
});

window.addEventListener('keydown', (e) => {
  if (document.getElementById('modal').classList.contains('open')) return;
  if (e.key === 'ArrowRight' || e.key === ' ') { stopAutoPlay(); goNext(); }
  if (e.key === 'ArrowLeft') { stopAutoPlay(); goPrev(); }
  if (e.key === 'Escape' && isOverview) { isOverview = false; updateFocus(); }
});

let wheelLock = false;
window.addEventListener('wheel', (e) => {
  if (wheelLock || document.getElementById('modal').classList.contains('open')) return;
  wheelLock = true;
  stopAutoPlay();
  if (e.deltaY > 0) goNext(); else goPrev();
  setTimeout(() => { wheelLock = false; }, 320);
});

let isDragging = false;
let pointerDownPos = { x: 0, y: 0 };
let lastPointerX = 0;
const raycaster = new THREE.Raycaster();
const pointerNDC = new THREE.Vector2();

renderer.domElement.addEventListener('pointerdown', (e) => {
  isDragging = true;
  pointerDownPos = { x: e.clientX, y: e.clientY };
  lastPointerX = e.clientX;
});

window.addEventListener('pointermove', (e) => {
  if (!isDragging) return;
  const dx = e.clientX - lastPointerX;
  lastPointerX = e.clientX;
  targetYaw -= dx * 0.008;
});

window.addEventListener('pointerup', (e) => {
  if (!isDragging) return;
  isDragging = false;
  const moved = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
  if (moved < 6) {
    pointerNDC.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointerNDC.y = -(e.clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(pointerNDC, camera);
    const hits = raycaster.intersectObjects(clickableHexes, false);
    if (hits.length) {
      const tileIdx = hits[0].object.userData.tileIndex;
      if (tileIdx !== undefined) {
        stopAutoPlay();
        goTo(tileIdx);
      }
    }
  }
});

const modal = document.getElementById('modal');
const csvInput = document.getElementById('csv-input');
const csvFile = document.getElementById('csv-file');
const fileStatus = document.getElementById('file-status');

document.getElementById('btn-csv').onclick = () => {
  stopAutoPlay();
  modal.classList.add('open');
};
document.getElementById('btn-cancel').onclick = () => modal.classList.remove('open');

csvFile.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  csvInput.value = await file.text();
  fileStatus.textContent = `Cargado: ${file.name}`;
});

document.getElementById('btn-apply').onclick = () => {
  const parsed = parseCSV(csvInput.value);
  if (!parsed.length) return;
  entries = parsed;
  modal.classList.remove('open');
  buildWorld();
};

window.addEventListener('resize', () => {
  aspect = window.innerWidth / window.innerHeight;
  camera.left = (-frustumSize * aspect) / 2;
  camera.right = (frustumSize * aspect) / 2;
  camera.top = frustumSize / 2;
  camera.bottom = -frustumSize / 2;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  if (isOverview) {
    updateFocus(true);
  } else {
    targetZoom = getTileZoom();
    camera.zoom = targetZoom;
    camera.updateProjectionMatrix();
  }
});

// ---------------- LOOP DE ANIMACIÓN ----------------

const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  const smooth = 1 - Math.exp(-7.5 * dt);

  currentLookAt.lerp(targetLookAt, smooth);
  currentYaw += (targetYaw - currentYaw) * smooth;
  camera.zoom += (targetZoom - camera.zoom) * smooth;
  camera.updateProjectionMatrix();

  camera.position.set(
    currentLookAt.x + Math.sin(currentYaw) * CAM_DIST,
    currentLookAt.y + CAM_HEIGHT,
    currentLookAt.z + Math.cos(currentYaw) * CAM_DIST
  );
  camera.lookAt(currentLookAt);

  dirLight.position.set(currentLookAt.x + 14, currentLookAt.y + 30, currentLookAt.z + 18);
  dirLight.target.position.copy(currentLookAt);

  rimLight.position.set(currentLookAt.x - 20, currentLookAt.y + 14, currentLookAt.z - 16);
  rimLight.target.position.copy(currentLookAt);

  tickTravelers(dt);
  renderer.render(scene, camera);
}

// ---------------- INICIALIZACIÓN ----------------

async function init() {
  try {
    const rawCatalog = await fetch('./catalog.json').then((r) => r.json());
    catalog = {};
    for (const [k, v] of Object.entries(rawCatalog)) {
      catalog[normalizeKey(k)] = v;
      if (Array.isArray(v.aliases)) {
        for (const alias of v.aliases) {
          catalog[normalizeKey(alias)] = v;
        }
      }
    }
  } catch (e) {
    console.warn('No se pudo cargar catalog.json, se usará generador fallback:', e);
    catalog = {};
  }

  try {
    const res = await fetch('./icons.json');
    if (res.ok) {
      const bundledIcons = await res.json();
      for (const [name, svg] of Object.entries(bundledIcons)) {
        svgTextCache.set(name, svg);
      }
    }
  } catch (e) {
    console.warn('No se pudo cargar icons.json, se usará Iconify en línea:', e);
  }

  let initialCsv = DEFAULT_CSV;
  const csvSource = new URLSearchParams(window.location.search).get('csv') || './recap.csv';
  try {
    const res = await fetch(csvSource);
    if (res.ok) initialCsv = await res.text();
  } catch (e) {
    console.warn('No se pudo cargar CSV, usando lista de ejemplo:', e);
  }

  csvInput.value = initialCsv;
  entries = parseCSV(initialCsv);

  try {
    await buildWorld();
    animate();
  } catch (err) {
    console.error(err);
    document.getElementById('step-badge').textContent = `ERROR: ${err.message}`;
  }
}

init();