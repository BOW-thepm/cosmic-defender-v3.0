// Ship-select screen: vessel list, dossier, 3D preview and thumbnails.
// (Stage 2: faithful port; renderer management is reworked in a later commit.)
import * as THREE from 'three';
import { G, ui } from '../core/state.js';
import { LS } from '../core/storage.js';
import { SHIPS } from '../data/ships.js';
import { createPreviewMesh, createThumbMesh } from '../render/meshes/ships.js';
import { showToast } from './overlays.js';

let _pAF=null,_pR=null;
export function isLocked(s){ return s.unlock===0?false:s.unlock>=100?LS.get('totalKills',0)<s.unlock:LS.get('bestWave',0)<s.unlock; }
export function lockLabel(s){ return s.unlock>=100?s.unlock+' KILLS':'WAVE '+s.unlock; }

export function buildShipSelect(){
  const list=document.getElementById('vs-list');
  if(!list) return;
  list.innerHTML='';

  // Kill any old thumbnail renderers
  if(window._thumbRenderers){
    window._thumbRenderers.forEach(r=>{try{r.dispose();}catch(e){}});
  }
  window._thumbRenderers=[];
  window._thumbAFs=window._thumbAFs||[];
  window._thumbAFs.forEach(id=>cancelAnimationFrame(id));
  window._thumbAFs=[];

  SHIPS.forEach((s,i)=>{
    const locked=isLocked(s);
    const el=document.createElement('div');
    el.className='vsl-item'+(i===ui.si?' vsl-sel':'')+(locked?' vsl-locked':'');

    // Mini canvas container instead of emoji icon
    el.innerHTML=`
      <div class="vsl-thumb" id="vsl-thumb-${i}" style="width:54px;height:44px;flex-shrink:0;position:relative;overflow:hidden;"></div>
      <div class="vsl-info">
        <div class="vsl-name">${s.name}</div>
        <div class="vsl-sub">${s.sub}</div>
        <div class="vsl-tier" style="color:${s.tierCol};border-color:${s.tierCol}55">${s.tier}</div>
      </div>
      ${locked?`<div class="vsl-lock">🔒 ${lockLabel(s)}</div>`:''}`;

    el.onclick=()=>{
      if(locked){showToast('🔒 Requires '+lockLabel(s));return;}
      ui.si=i; G.sel=i;
      document.querySelectorAll('.vsl-item').forEach((e,j)=>e.classList.toggle('vsl-sel',j===i));
      _renderDetail(i);
    };
    list.appendChild(el);
  });

  // Boot mini renderers after DOM paint
  requestAnimationFrame(()=>{
    SHIPS.forEach((s,i)=>_initThumb(i));
  });

  _renderDetail(ui.si);
}

function _initThumb(idx){
  const wrap=document.getElementById('vsl-thumb-'+idx);
  if(!wrap) return;
  const s=SHIPS[idx];
  const w=wrap.clientWidth||54, h=wrap.clientHeight||44;

  const cv=document.createElement('canvas');
  cv.style.cssText='position:absolute;inset:0;width:100%;height:100%;';
  wrap.appendChild(cv);

  const pr=new THREE.WebGLRenderer({canvas:cv,antialias:true,alpha:true});
  pr.setSize(w,h); pr.setPixelRatio(Math.min(devicePixelRatio,2)); pr.setClearColor(0x000000,0);
  window._thumbRenderers.push(pr);

  const sc=new THREE.Scene();
  const cam=new THREE.PerspectiveCamera(50,w/h,.1,50);
  cam.position.set(0,.8,3.2); cam.lookAt(0,0,0);
  sc.add(new THREE.AmbientLight(0x223355,4));
  const col=new THREE.Color(s.col);
  const pl=new THREE.PointLight(col,5,10); pl.position.set(1,2,2); sc.add(pl);
  sc.add(new THREE.PointLight(0xffffff,.8,8));

  // Build a compact version of the ship mesh
  const mesh=createThumbMesh(idx); sc.add(mesh);

  let t=Math.random()*Math.PI*2; // random start angle so not all sync
  function lp(){
    const af=requestAnimationFrame(lp);
    window._thumbAFs.push(af);
    t+=0.018;
    mesh.rotation.y=t*.7;
    mesh.position.y=Math.sin(t*.9)*.06;
    pr.render(sc,cam);
  }
  lp();
}

function _renderDetail(idx){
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
        <div class="vsd-shipname" style="color:${s.col};text-shadow:0 0 20px ${s.col}44">${s.name}</div>
        <div class="vsd-sub">${s.sub} · ${s.tier}</div>
      </div>
      <div class="vsd-code-block">
        <div class="vsd-code">${s.code}</div>
        <div class="vsd-status">STATUS: <b>${locked?'<span style="color:#ff4455">LOCKED</span>':'CLEARED'}</b></div>
      </div>
    </div>
    <div class="vsd-viewer fa d1" id="vsd-v">
      <div class="vsd-orbit"></div>
    </div>
    <div class="vsd-quote fa d1">${s.quote}</div>
    <div class="vsd-stats fa d2">
      ${bar('SPEED',s.sp,'#00f5ff')}
      ${bar('FIREPOWER',s.fp,'#ff00e5')}
      ${bar('HULL',s.hu,'#00ff88')}
      ${bar('SHIELD',s.sh,'#4488ff')}
      ${bar('AGILITY',s.ag,'#ffd700')}
      ${bar('ENERGY',s.en,'#ff8800')}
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
  if(lb){ lb.dataset.locked=locked?'true':'false'; lb.style.opacity=locked?'.3':'1'; lb.style.pointerEvents=locked?'none':'all'; }

  setTimeout(()=>_initPreview(idx),50);
}

export function stopShipSelect(){
  if(_pAF){cancelAnimationFrame(_pAF);_pAF=null;}
  if(_pR){try{_pR.dispose();}catch(e){} _pR=null;}
  // Also kill all list thumbnails
  if(window._thumbAFs){window._thumbAFs.forEach(id=>cancelAnimationFrame(id));window._thumbAFs=[];}
  if(window._thumbRenderers){window._thumbRenderers.forEach(r=>{try{r.dispose();}catch(e){}});window._thumbRenderers=[];}
}

function _initPreview(idx){
  const wrap=document.getElementById('vsd-v'); if(!wrap) return;
  wrap.querySelectorAll('canvas').forEach(c=>c.remove());
  stopShipSelect();
  const w=wrap.clientWidth||400, h=wrap.clientHeight||195;
  if(w<10||h<10) return;

  const cv=document.createElement('canvas');
  cv.style.cssText='position:absolute;inset:0;width:100%;height:100%;';
  wrap.appendChild(cv);

  const pr=new THREE.WebGLRenderer({canvas:cv,antialias:true,alpha:true});
  pr.setSize(w,h); pr.setPixelRatio(Math.min(devicePixelRatio,2)); pr.setClearColor(0x000000,0);
  _pR=pr;

  const sc=new THREE.Scene();
  const cam=new THREE.PerspectiveCamera(44,w/h,.1,100);
  cam.position.set(0,1.5,5); cam.lookAt(0,0,0);
  sc.add(new THREE.AmbientLight(0x223355,4));
  const col=new THREE.Color(SHIPS[idx].col);
  const pl=new THREE.PointLight(col,4.5,15); pl.position.set(2,3,3); sc.add(pl);
  const pl2=new THREE.PointLight(0xffffff,1,10); pl2.position.set(-3,1,2); sc.add(pl2);

  const mesh=createPreviewMesh(idx); sc.add(mesh);
  let t=0;
  function lp(){
    _pAF=requestAnimationFrame(lp);
    t+=0.016;
    mesh.rotation.y=t*.55;
    mesh.position.y=Math.sin(t*.8)*.1;
    pr.render(sc,cam);
  }
  lp();
}

