import * as THREE from 'three';
import { createSwordArray } from './sword-array.js';
import { ATMOS_GLSL } from '../core/atmosphere.js';
import { FX_COMMON, FX_FRAG, fxMaterial, fxMesh, instancedQuad, flush } from './common.js';

// Each stroke follows a world-space quadratic curve. A travelling crest reveals
// the white edge first, leaving two short coloured filaments behind it.
const vertex = /* glsl */`
#define WX_FOG_ADD
${ATMOS_GLSL}
attribute vec3 aStart, aBow, aEnd, aColor;
attribute vec3 aTiming;
uniform float uClock;
varying vec3 vRibbon, vLight;
varying float vDepth;
void main() {
  float age = (uClock - aTiming.x) / aTiming.y;
  float t = position.y;
  vec3 a = mix(aStart, aBow, t), b = mix(aBow, aEnd, t);
  vec3 world = mix(a, b, t);
  vec4 p = viewMatrix * vec4(world, 1.0);
  vec2 tangent = (viewMatrix * vec4(b-a, 0.0)).xy;
  vec2 side = vec2(-tangent.y, tangent.x) / max(length(tangent), .0001);
  p.xy += side * position.x * aTiming.z * (.25 + .75 * sin(3.14159*t));
  vRibbon = vec3(position.x, t, age);
  vDepth = -p.z;
  vLight = aColor * wx_applyAtmosphereT(vec3(1.), world, 0.);
  gl_Position = projectionMatrix * p;
}`;
const fragment = /* glsl */`
${ATMOS_GLSL}
${FX_COMMON}
${FX_FRAG}
varying vec3 vRibbon, vLight;
varying float vDepth;
void main() {
  float x = vRibbon.x, t = vRibbon.y, age = vRibbon.z;
  float lead = 1.95*age;
  float trail = smoothstep(-.07, .06, lead-t) * (1.-smoothstep(.04, .95, lead-t));
  float life = smoothstep(0., .08, age) * (1.-smoothstep(.67, 1., age));
  float width = max(fwidth(x)*.65, .045);
  float core = 1.-smoothstep(.0, width+.075, abs(x));
  float glow = (1.-abs(x)) * (1.-abs(x));
  float thread = 1.-smoothstep(0., width+.025, abs(abs(x)-.38-.13*sin(t*8.)));
  float head = 1.-smoothstep(.0, .13, abs(lead-t-.055));
  vec3 col = vLight * (glow*.84 + thread*.75 + head*glow*2.5) + (vLight + vec3(.52)) * core * 2.6;
  gl_FragColor = vec4(col * (life * trail * sin(t*3.14159) * fx_soft(vDepth,.14)), 1.);
}`;

const CAPACITY = 12;
const attributes = { aStart:3, aBow:3, aEnd:3, aColor:3, aTiming:3 };
const names = Object.keys(attributes);
export function createSwordLight(scene) {
  const geo = instancedQuad(CAPACITY, attributes, { rows:24 });
  const clock = { value:0 };
  const mat = fxMaterial({ vs:vertex, fs:fragment, additive:true, uniforms:{ uClock:clock } });
  mat.forceSinglePass = true;
  const mesh = fxMesh(geo, mat, { name:'fx.swordLight', order:26 });
  scene.add(mesh);
  const swords = createSwordArray(scene);
  const color = new THREE.Color(), a = new THREE.Vector3(), b = a.clone(), c = a.clone();
  const attr = geo.attributes;
  let count = 0;
  function stroke(delay, life, width, tint) {
    // Replace the stroke closest to expiry if a multi-hit fan fills the pool.
    let i = count;
    if (count < CAPACITY) count++;
    else {
      i = 0;
      for (let j=1; j<count; j++) if (expires(j) < expires(i)) i = j;
    }
    attr.aStart.setXYZ(i,a.x,a.y,a.z); attr.aBow.setXYZ(i,b.x,b.y,b.z); attr.aEnd.setXYZ(i,c.x,c.y,c.z);
    color.set(tint);
    attr.aColor.setXYZ(i,color.r,color.g,color.b);
    attr.aTiming.setXYZ(i,clock.value+delay,life,width);
    flush(geo,count,names);
  }
  function expires(i) { return attr.aTiming.getX(i) + attr.aTiming.getY(i); }
  function update(dt) {
    swords.update(dt);
    if (!count || dt <= 0) return;
    clock.value += dt;
    const before = count;
    for (let i=count-1; i>=0; i--) {
      if (expires(i) > clock.value) continue;
      --count;
      if (i !== count) for (const key of names) attr[key].copyAt(i, attr[key], count);
    }
    if (count !== before) flush(geo,count,names);
    if (!count) clock.value = 0;
  }
  // Anchor the flare to the point and direction of the confirmed hit, even on a moving victim.
  function impact(hit, tint) {
    const big = hit.heavy || hit.counter || hit.kill;
    const { pos:p, dir } = hit;
    const size = big ? 1.65 : 1.02;
    a.copy(p).addScaledVector(dir, -size);
    b.copy(p); b.y += .25;
    c.copy(p).addScaledVector(dir, size);
    stroke(0, big ? .38 : .27, big ? .17 : .105, hit.counter ? '#77ffcb' : tint);
    if (big) {
      a.set(p.x - dir.z*.9, p.y-.94, p.z + dir.x*.9);
      b.copy(p);
      c.set(p.x + dir.z*.9, p.y+.94, p.z - dir.x*.9);
      stroke(.035,.31,.1,'#ffcb69');
    }
  }
  function trace(track, matrix, life) {
    a.copy(track.a).applyMatrix4(matrix);
    b.copy(track.b).applyMatrix4(matrix);
    c.copy(track.c).applyMatrix4(matrix);
    stroke(track.delay,life,life > .6 ? .165 : .13,track.color);
  }
  function cast(plan, pos, yaw) {
    swords.begin(plan);
    swords.release(pos,yaw,trace);
  }
  return {
    impact, cast, update, prepare:swords.begin, gather:swords.gather, cancel:swords.clear,
    clear() { swords.clear(); count = geo.instanceCount = clock.value = 0; },
  };
}
