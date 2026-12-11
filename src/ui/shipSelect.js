// Ship-select screen: vessel list, dossier, 3D preview and thumbnails.
//
// Rendering uses two long-lived WebGL renderers for the whole session instead
// of eight short-lived contexts per visit: one draws the dossier viewer, the
// other renders each list thumbnail and copies it into a small 2D canvas.
// Meshes and scenes are built once per ship and reused; leaving the screen
// only stops the animation loop.
import * as THREE from 'three';
import { G, ui } from '../core/state.js';
import { LS } from '../core/storage.js';
import { SHIPS } from '../data/ships.js';
import { createPreviewMesh, createThumbMesh } from '../render/meshes/ships.js';
import { showToast } from './overlays.js';
import { LIVERY, reducedMotion } from '../render/theme.js';
import { getPreviewRenderer } from '../render/previewRenderer.js';

const THUMB_W = 54, THUMB_H = 44;
let detailR = null, thumbR = null, raf = 0;
let detail = null;            // { scene, cam, light, meshes[], t, idx }
const thumbs = [];            // per ship: { scene, cam, mesh, t, ctx }

export function isLocked(s){ return s.unlock===0?false:s.unlock>=100?LS.get('totalKills',0)<s.unlock:LS.get('bestWave',0)<s.unlock; }
export function lockLabel(s){ return s.unlock>=100?s.unlock+' KILLS':'WAVE '+s.unlock; }

export function buildShipSelect(){
  const list=document.getElementById('vs-list');
  if(!list) return;
  stopShipSelect();
  list.innerHTML='';

  SHIPS.forEach((s,i)=>{
    const locked=isLocked(s);
    const el=document.createElement('div');
    el.className='vsl-item'+(i===ui.si?' vsl-sel':'')+(locked?' vsl-locked':'');
    el.innerHTML=`
      <div class="vsl-thumb" id="vsl-thumb-${i}" style="width:${THUMB_W}px;height:${THUMB_H}px;flex-shrink:0;position:relative;overflow:hidden;"></div>
      <div class="vsl-info">
        <div class="vsl-name">${s.name}</div>
        <div class="vsl-sub">${s.sub}</div>
        <div class="vsl-tier" style="color:${LIVERY[s.id].accent};border-color:${LIVERY[s.id].accent}55">${s.tier}</div>
      </div>
      ${locked?`<div class="vsl-lock">🔒 ${lockLabel(s)}</div>`:''}`;

    el.onclick=()=>{
      if(locked){showToast('🔒 Requires '+lockLabel(s));return;}
      ui.si=i; G.sel=i; LS.set('lastShip',s.id);
      document.querySelectorAll('.vsl-item').forEach((e,j)=>e.classList.toggle('vsl-sel',j===i));
      renderDetail(i);
    };
    list.appendChild(el);
    attachThumb(i, el.querySelector('.vsl-thumb'));
  });

  renderDetail(ui.si);
  raf=requestAnimationFrame(animate);
}

export function stopShipSelect(){
  if(raf){ cancelAnimationFrame(raf); raf=0; }
}

// ── Renderers (created once) ──
function dpr(){ return Math.min(devicePixelRatio,2); }

function getThumbRenderer(){
  if(!thumbR){
    thumbR=new THREE.WebGLRenderer({antialias:true,alpha:true,preserveDrawingBuffer:true});
    thumbR.setPixelRatio(dpr()); thumbR.setSize(THUMB_W,THUMB_H,false); thumbR.setClearColor(0x000000,0);
  }
  return thumbR;
}

function getDetailRenderer(){
  if(!detailR) detailR=getPreviewRenderer();
  return detailR;
}

// ── Thumbnails ──
function thumbScene(idx){
  if(thumbs[idx]) return thumbs[idx];
  const s=SHIPS[idx], sc=new THREE.Scene();
  const cam=new THREE.PerspectiveCamera(50,THUMB_W/THUMB_H,.1,50);
  cam.position.set(0,1.1,3.1); cam.lookAt(0,0,0);
  sc.add(new THREE.HemisphereLight(0x6a8ab0,0x0a0d12,1.2));
  const pl=new THREE.DirectionalLight(0xffe6c8,1.8); pl.position.set(1,2,2); sc.add(pl);
  sc.add(new THREE.PointLight(new THREE.Color(LIVERY[s.id].accent),2,8));
  const mesh=createThumbMesh(idx); sc.add(mesh);
  thumbs[idx]={scene:sc,cam,mesh,t:Math.random()*Math.PI*2,ctx:null};
  return thumbs[idx];
}

function attachThumb(idx, wrap){
  const th=thumbScene(idx);
  const cv=document.createElement('canvas');
  cv.width=Math.round(THUMB_W*dpr()); cv.height=Math.round(THUMB_H*dpr());
  cv.style.cssText='position:absolute;inset:0;width:100%;height:100%;';
  wrap.appendChild(cv);
  th.ctx=cv.getContext('2d'); th.drawn=false;
}

// ── Dossier viewer ──
function detailScene(){
  if(detail) return detail;
  const sc=new THREE.Scene();
  const cam=new THREE.PerspectiveCamera(44,1,.1,100);
  cam.position.set(0,1.05,3.25); cam.lookAt(0,-.1,0);
  sc.add(new THREE.HemisphereLight(0x6a8ab0,0x0a0d12,1.1));
  const key=new THREE.DirectionalLight(0xffe6c8,1.9); key.position.set(2,3,3); sc.add(key);
  const light=new THREE.PointLight(0x2fbfae,3,12); light.position.set(-3,1,-2); sc.add(light);
  detail={scene:sc,cam,light,meshes:[],t:0,idx:-1};
  return detail;
}

function showPreview(idx){
  const wrap=document.getElementById('vsd-v'); if(!wrap) return;
  const w=wrap.clientWidth||400, h=wrap.clientHeight||195;
  if(w<10||h<10) return;
  const r=getDetailRenderer(), d=detailScene();
  r.setPixelRatio(dpr()); r.setSize(w,h,false);
  d.cam.aspect=w/h; d.cam.updateProjectionMatrix();
  wrap.appendChild(r.domElement);
  if(d.idx>=0&&d.meshes[d.idx]) d.scene.remove(d.meshes[d.idx]);
  if(!d.meshes[idx]) d.meshes[idx]=createPreviewMesh(idx);
  d.scene.add(d.meshes[idx]);
  d.light.color.set(LIVERY[SHIPS[idx].id].accent);
  d.idx=idx; d.t=0;
}

function animate(){
  raf=requestAnimationFrame(animate);
  const d=detail;
  if(d&&d.idx>=0&&detailR&&detailR.domElement.isConnected){
    d.t+=0.016;
    const m=d.meshes[d.idx];
    m.rotation.y=d.t*.55; m.position.y=Math.sin(d.t*.8)*.1;
    detailR.render(d.scene,d.cam);
  }
  // Every thumbnail turns, but only two are redrawn per frame, in turn (each one
  // updates every few frames: smooth at 54 px, a fraction of the cost of seven
  // renders and copies per frame). With reduced motion they rest in a fixed
  // three-quarter view and are drawn once.
  const r=getThumbRenderer(), src=r.domElement, still=reducedMotion(), now=performance.now();
  const live=thumbs.filter(th=>th&&th.ctx&&th.ctx.canvas.isConnected);
  const draw=th=>{
    r.render(th.scene,th.cam);
    th.ctx.clearRect(0,0,th.ctx.canvas.width,th.ctx.canvas.height);
    th.ctx.drawImage(src,0,0,th.ctx.canvas.width,th.ctx.canvas.height);
  };
  if(still){
    for(const th of live) if(!th.drawn){ th.mesh.rotation.y=THUMB_REST; th.mesh.position.y=0; draw(th); th.drawn=true; }
    return;
  }
  for(let k=0;k<Math.min(THUMBS_PER_FRAME,live.length);k++){
    const th=live[(thumbTurn++)%live.length];
    const t=th.t+now/1000*1.1;
    th.mesh.rotation.y=t*.7; th.mesh.position.y=Math.sin(t*.9)*.06;
    draw(th); th.drawn=false;
  }
}
let thumbTurn=0;
const THUMBS_PER_FRAME=2;
const THUMB_REST=-.62;

function renderDetail(idx){
  const s=SHIPS[idx], locked=isLocked(s);
  const d=document.getElementById('vs-detail'); if(!d) return;

  const bar=(lbl,val,col)=>`<div class="vsd-stat">
    <div class="vsd-stat-lbl">${lbl}</div>
    <div class="vsd-stat-row">
      <div class="vsd-stat-bar"><div class="vsd-stat-fill" style="width:${val}%;background:${col}"></div></div>
      <div class="vsd-stat-val">${val}</div>
    </div></div>`;

  d.innerHTML=`
    <div class="vsd-title-row">
      <div>
        <div class="vsd-shipname" style="color:var(--steel-100);border-left:3px solid ${LIVERY[s.id].accent};padding-left:.6rem">${s.name}</div>
        <div class="vsd-sub">${s.sub} · ${s.tier}</div>
      </div>
      <div class="vsd-code-block">
        <div class="vsd-code">${s.code}</div>
        <div class="vsd-status">STATUS: <b>${locked?'<span style="color:#ff5a4f">LOCKED</span>':'CLEARED'}</b></div>
      </div>
    </div>
    <div class="vsd-viewer fa d1" id="vsd-v">
      <div class="vsd-orbit"></div>
    </div>
    <div class="vsd-quote fa d1">${s.quote}</div>
    <div class="vsd-stats fa d2">
      ${bar('SPEED',s.sp,'#9fe6ff')}
      ${bar('FIREPOWER',s.fp,'#2fbfae')}
      ${bar('HULL',s.hu,'#4fd6a6')}
      ${bar('SHIELD',s.sh,'#6fbcff')}
      ${bar('AGILITY',s.ag,'#f0a94a')}
      ${bar('ENERGY',s.en,'#f08f3c')}
    </div>
    <div class="vsd-tags fa d2">
      <span class="vsd-tag tt">◆ ${s.tags[0]}</span>
      <span class="vsd-tag tw">✕ ${s.wpn}</span>
      <span class="vsd-tag ts">HP ${s.hp}</span>
      <span class="vsd-tag ts">SH ${s.ms}</span>
      <span class="vsd-tag ts">RoF ${s.rof}/s</span>
    </div>`;

  // Lock msg + launch btn
  const lm=document.getElementById('vs-lock-msg');
  const lt=document.getElementById('vs-lock-txt');
  const lb=document.getElementById('launch-btn');
  if(lm) lm.style.display=locked?'flex':'none';
  if(lt&&locked) lt.innerHTML=`Requires <b style="color:var(--o)">${lockLabel(s)}</b> to access this vessel`;
  if(lb){ lb.dataset.locked=locked?'true':'false'; lb.style.opacity=locked?'.3':'1'; lb.style.pointerEvents=locked?'none':''; }

  showPreview(idx);
}

/** Number of WebGL renderers owned by this screen (for QA). */
export const shipSelectRendererCount = () => (detailR?1:0)+(thumbR?1:0);
