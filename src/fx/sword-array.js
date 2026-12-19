import * as THREE from 'three';
import { LAYERS } from '../core/globals.js';

// A faceted blade with a raised central ridge, swept quillons and a pierced pommel.
// Vertex brightness describes the bevels without another light or environment map.
function bladeGeometry() {
  const xyz = [], colors = [];
  function face(a,b,c,k) {
    xyz.push(...a,...b,...c);
    for (let j=0;j<3;j++) colors.push(k,k,k);
  }
  function plate(x0,x1,y0,y1,w0,w1,k) {
    const l=[x0-w0,y0,0], r=[x0+w0,y0,0], u=[x1-w1,y1,0], v=[x1+w1,y1,0];
    face(l,r,u,k); face(u,r,v,k);
  }
  for (const side of [-1,1]) {
    const base = [side*.068,0,0], edge = [side*.035,.92,0], tip = [0,1.22,0];
    for (const z of [-1,1]) {
      const h = [0,0,z*.035], m = [0,1,z*.024], k = side > 0 ? .29 : .066;
      face(h,base,edge,k); face(h,edge,m,k); face(m,edge,tip,2.3*k);
    }
    plate(side*.067,side*.034,0,.92,.009,.006,2.6);
    plate(side*.066,side*.187,-.048,.02,.067,.035,1.7);
    plate(side*.187,side*.239,.02,.109,.035,.003,2.9);
    plate(0,side*.056,-.414,-.35,.011,.012,2.1);
    plate(side*.056,0,-.35,-.292,.012,.011,2.1);
  }
  plate(0,0,.04,1.1,.007,.003,2.2);
  plate(0,0,-.31,0,.023,.03,.6);
  plate(0,0,-.12,.013,.015,.074,2.1);
  plate(0,0,.013,.164,.074,0,2.1);
  for (let i=0;i<4;i++) plate(0,0,-.29+i*.04,-.278+i*.04,.034,.034,2.4);
  // Long and short rays intersect only at the point of the sword.
  face([-.115,1.22,0],[0,1.205,0],[.115,1.22,0],4);
  face([0,1.36,0],[-.012,1.2,0],[.012,1.2,0],4);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3));
  geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  return geo;
}

const up = new THREE.Vector3(0,1,0);
const clamp = THREE.MathUtils.clamp;

export function createSwordArray(scene) {
  const material = new THREE.MeshBasicMaterial({
    vertexColors:true, transparent:true, side:THREE.DoubleSide, blending:THREE.AdditiveBlending,
    depthWrite:false, toneMapped:false, forceSinglePass:true,
  });
  const mesh = new THREE.InstancedMesh(bladeGeometry(),material,7);
  mesh.name = 'fx.swordArray';
  mesh.layers.set(LAYERS.TRANSPARENT);
  mesh.frustumCulled = mesh.visible = false;
  mesh.renderOrder = 27;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(mesh);
  const tracks = Array.from({length:7}, () => ({
    a:new THREE.Vector3(), b:new THREE.Vector3(), c:new THREE.Vector3(), color:new THREE.Color(),
  }));
  const sword = new THREE.Object3D(), dir = new THREE.Vector3(), tmp = dir.clone(), color = new THREE.Color();
  const aim = new THREE.Quaternion();
  const gold = new THREE.Color('#ffbb49');
  let age = 0, flying = false, lifetime = 0;

  // Charge follows the animated actor. At release we lock to world space so the
  // player's next movement cannot pull an airborne sword back towards them.
  function begin(plan) {
    mesh.count = plan.union ? 7 : plan.empowered ? 5 : 3;
    mesh.visible = true;
    age = 0; flying = false;
    lifetime = plan.union ? .68 : .51;
    for (let i=0;i<mesh.count;i++) {
      const s = tracks[i], u = 2*i/(mesh.count-1)-1;
      s.u = u; s.delay = Math.abs(u)*.055;
      s.color.set(plan.color);
      if (plan.union && i%2 === 0) s.color.copy(gold);
      if (plan.path === 'guard') {
        const angle = i/mesh.count*Math.PI*2, r = plan.radius*.8;
        s.a.set(Math.sin(angle)*1.48,1.12,Math.cos(angle)*1.48);
        s.b.set(Math.sin(angle+1.2)*r,2.3,Math.cos(angle+1.2)*r);
        s.c.set(Math.sin(angle+2)*r,.16,Math.cos(angle+2)*r);
      } else {
        const fan = plan.path === 'flow';
        s.a.set(u*2,1.05+(1-u*u)*.88,.12+.4*Math.abs(u));
        s.b.set(u*(fan ? 3.8 : 4.6),1.15+(1-u*u)*(plan.union ? 4.4 : 2.8),1.7);
        s.c.set(u*(fan ? 3.8 : .15),1.02,fan ? 8.5 : 10);
      }
    }
  }
  function place(pos,yaw) {
    mesh.position.copy(pos); mesh.rotation.y = yaw;
  }
  function release(pos,yaw,trace) {
    place(pos,yaw);
    mesh.updateMatrix();
    age = 0; flying = true;
    for (let i=0;i<mesh.count;i++) trace(tracks[i],mesh.matrix,lifetime);
  }
  function pose(windup) {
    for (let i=0;i<mesh.count;i++) {
      const {a,b,c,u,delay,color:tint} = tracks[i];
      const rise = clamp((windup-.12*Math.abs(u))/.72,0,1);
      const t = flying ? clamp((age-delay)*1.95/lifetime,0,1) : 0;
      const size = (1-(1-rise)**3)*(1-THREE.MathUtils.smoothstep(t,.74,1));
      sword.position.lerpVectors(a,b,t).lerp(tmp.lerpVectors(b,c,t),t);
      sword.position.y -= (1-rise)*.62;
      dir.set(a.x*.28,1,a.z*.18).normalize();
      sword.quaternion.setFromUnitVectors(up,dir);
      if (flying) {
        dir.subVectors(b,a).lerp(tmp.subVectors(c,b),t).normalize();
        sword.quaternion.slerp(aim.setFromUnitVectors(up,dir),THREE.MathUtils.smoothstep(t,0,.29));
      }
      sword.scale.set(.88*size,size*(1+.32*Math.sin(t*Math.PI)),size);
      sword.updateMatrix();
      mesh.setMatrixAt(i,sword.matrix);
      mesh.setColorAt(i,color.copy(tint).multiplyScalar(size*(1+.6*Math.sin(t*Math.PI))));
    }
    mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = true;
  }
  // Allocate instanceColor before the renderer compiles the first frame.
  mesh.setColorAt(0,gold);
  return {
    begin,
    gather(pos,yaw,progress) {
      if (!mesh.visible || flying) return;
      place(pos,yaw); pose(progress);
    },
    release,
    update(dt) {
      if (!mesh.visible || !flying || dt <= 0) return;
      age += dt;
      if (age > lifetime/1.95+.055) { mesh.visible = false; return; }
      pose(1);
    },
    clear() { mesh.visible = false; flying = false; },
  };
}
