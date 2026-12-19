// Asset loading with caching. Poly Haven CC0 assets live in public/assets/ph (see tools/fetch-assets.mjs,
// public/assets/ph/manifest.json). STABLE API:
//   await loadManifest()
//   await loadTexture(url, { srgb=false, repeat=true, anisotropy=8 })    -> THREE.Texture
//   await loadPBR(id, { repeat=true })   -> { map, normalMap, armMap }   (arm = AO/Roughness/Metalness packed R/G/B)
//   await loadModel(id)                  -> THREE.Group (a fresh clone each call; geometry/materials shared)
//   setRendererForAssets(renderer)       -> enables max anisotropy detection
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { getQuality } from './quality.js';
import { FLOW_TEXTURES } from './flow-textures.js';

const BASE = import.meta.env?.BASE_URL ?? '/';
let manifest = null;
let maxAniso = 8;
const texCache = new Map();
const modelCache = new Map();
const texLoader = new THREE.TextureLoader();
const gltfLoader = new GLTFLoader();

// Static gzip variants need no server configuration or JavaScript decoder.
export async function loadGLTF(url, loader = gltfLoader) {
  if (!url.endsWith('.gz')) return loader.loadAsync(url);
  if (typeof DecompressionStream !== 'function') return loader.loadAsync(url.slice(0, -3));
  const response = await fetch(url);
  if (!response.ok) throw new Error(`model request failed (${response.status})`);
  let data = await response.arrayBuffer();
  const header = new Uint8Array(data, 0, Math.min(data.byteLength, 2));
  // A host may already have decoded Content-Encoding: gzip.
  if (header[0] === 0x1f && header[1] === 0x8b) {
    data = await new Response(new Response(data).body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  }
  return loader.parseAsync(data, THREE.LoaderUtils.extractUrlBase(url));
}

export function setRendererForAssets(renderer) {
  maxAniso = Math.min(16, renderer.capabilities.getMaxAnisotropy());
}

export async function loadManifest() {
  if (!manifest) manifest = (async () => {
    const response = await fetch(`${BASE}assets/ph/manifest.json`);
    if (!response.ok) throw new Error(`asset manifest request failed (${response.status})`);
    const data = await response.json();
    const preset = globalThis.window?.__app?.quality?.name ?? getQuality();
    if (preset === 'low') {
      for (const [id, entry] of Object.entries(data.textures ?? {})) {
        if (entry.normal && entry.arm && FLOW_TEXTURES[id]) Object.assign(entry, FLOW_TEXTURES[id]);
      }
    } else if (preset === 'high') {
      for (const entry of Object.values(data.textures ?? {})) {
        if (entry.source) Object.assign(entry, entry.source);
        delete entry.packed;
      }
      for (const entry of Object.values(data.models ?? {})) if (entry.source) Object.assign(entry, entry.source);
    }
    return data;
  })().catch(error => { manifest = null; throw error; });
  return manifest;
}

export function loadTexture(url, { srgb = false, repeat = true, anisotropy = 8, flipY = true } = {}) {
  const key = `${url}|${srgb}|${repeat}|${flipY}`;
  if (!texCache.has(key)) {
    texCache.set(key, texLoader.loadAsync(url.startsWith('http') || url.startsWith('/') ? url : BASE + url).then(t => {
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = Math.min(anisotropy, maxAniso);
      t.flipY = flipY;
      t.needsUpdate = true;
      return t;
    }).catch(error => { texCache.delete(key); throw error; }));
  }
  return texCache.get(key);
}

export async function loadPBR(id, { repeat = true, arm = true } = {}) {
  const m = (await loadManifest()).textures[id];
  if (!m) throw new Error(`unknown texture set ${id}`);
  const [map, normalMap, armMap] = await Promise.all([
    m.diffuse ? loadTexture(m.diffuse, { srgb: true, repeat }) : null,
    m.normal ? loadTexture(m.normal, { repeat }) : null,
    arm && m.arm ? loadTexture(m.arm, { repeat }) : null,
  ]);
  return { map, normalMap, armMap };
}

export async function loadModel(id) {
  if (!modelCache.has(id)) {
    modelCache.set(id, (async () => {
      const m = (await loadManifest()).models[id];
      if (!m) throw new Error(`unknown model ${id}`);
      const gltf = await gltfLoader.loadAsync(BASE + m.gltf);
      return gltf.scene;
    })().catch(error => { modelCache.delete(id); throw error; }));
  }
  const src = await modelCache.get(id);
  return src.clone(true);
}

