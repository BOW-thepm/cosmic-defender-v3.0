// Procedural audio — WebAudio synthesis, no audio files. Ported verbatim.
import { $ } from '../core/utils.js';

let audioCtx=null,mGain=null,bgGain=null,musicOn=true,bgTimer=null,bgLevel=.28,ducked=false;
export function initAudio(){
  if(audioCtx) return;
  try{
    audioCtx=new(window.AudioContext||window.webkitAudioContext)();
    mGain=audioCtx.createGain(); mGain.gain.value=.72; mGain.connect(audioCtx.destination);
    bgGain=audioCtx.createGain(); bgGain.gain.value=.28; bgGain.connect(mGain);
    startMusic();
  }catch(e){console.warn('Audio init failed');}
}
function _n(f,st,dur,vol,type='sine'){
  if(!audioCtx) return;
  const o=audioCtx.createOscillator(),g=audioCtx.createGain();
  o.type=type; o.frequency.value=f;
  g.gain.setValueAtTime(0,st); g.gain.linearRampToValueAtTime(vol,st+.022); g.gain.exponentialRampToValueAtTime(.0001,st+dur);
  o.connect(g); g.connect(bgGain); o.start(st); o.stop(st+dur+.02);
}
function startMusic(){
  if(!audioCtx||!musicOn) return;
  const bpm=126,b=60/bpm,bar=b*4;
  const mel=[220,246,261,330,294,246,220,196,220,246,330,392,349,294,261,220];
  const bass=[55,55,65,65,73,73,82,55];
  let t=audioCtx.currentTime+.1;
  function lp(){
    if(!musicOn) return;
    mel.forEach((f,i)=>{_n(f,t+i*b*.5,b*.42,.046,'triangle');if(i%4===0)_n(f*2,t+i*b*.5,b*.18,.02,'sine');});
    bass.forEach((f,i)=>_n(f,t+i*b*.5,b*.46,.072,'sawtooth'));
    [220,277,330,392].forEach((f,j)=>_n(f,t+j*.04,bar*.9,.03,'sine'));
    [440,550,660,880,660,550].forEach((f,i)=>_n(f,t+bar+i*b*.33,b*.28,.016,'square'));
    t+=bar*2; bgTimer=setTimeout(lp,(bar*2-.32)*1000);
  }
  lp();
}
function stopMusic(){clearTimeout(bgTimer);}
export function toggleMusic(){
  if(!audioCtx) initAudio();
  musicOn=!musicOn;
  const mb=$('mbtn'); if(mb) mb.textContent=musicOn?'♪':'🔇';
  bgLevel=musicOn?.22:0;
  if(musicOn){bgGain.gain.value=bgLevel*(ducked?DUCK:1);startMusic();}
  else{bgGain.gain.value=0;stopMusic();}
}
export function playSFX(type){
  if(!audioCtx) return;
  const t=audioCtx.currentTime;
  ({
    shoot(){const o=audioCtx.createOscillator(),g=audioCtx.createGain();o.type='square';o.frequency.setValueAtTime(940,t);o.frequency.exponentialRampToValueAtTime(220,t+.09);g.gain.setValueAtTime(.058,t);g.gain.exponentialRampToValueAtTime(.001,t+.09);o.connect(g);g.connect(mGain);o.start(t);o.stop(t+.1);},
    explode(){const buf=audioCtx.createBuffer(1,Math.floor(audioCtx.sampleRate*.3),audioCtx.sampleRate);const d=buf.getChannelData(0);for(let i=0;i<d.length;i++)d[i]=(Math.random()*2-1)*Math.exp(-i/(audioCtx.sampleRate*.062));const s=audioCtx.createBufferSource(),g=audioCtx.createGain();s.buffer=buf;g.gain.value=.16;s.connect(g);g.connect(mGain);s.start(t);},
    hit(){const o=audioCtx.createOscillator(),g=audioCtx.createGain();o.type='sawtooth';o.frequency.setValueAtTime(360,t);o.frequency.exponentialRampToValueAtTime(90,t+.13);g.gain.setValueAtTime(.08,t);g.gain.exponentialRampToValueAtTime(.001,t+.13);o.connect(g);g.connect(mGain);o.start(t);o.stop(t+.14);},
    powerup(){[440,554,660,880].forEach((f,i)=>{const o=audioCtx.createOscillator(),g=audioCtx.createGain();o.type='sine';o.frequency.value=f;g.gain.setValueAtTime(0,t+i*.07);g.gain.linearRampToValueAtTime(.08,t+i*.07+.04);g.gain.exponentialRampToValueAtTime(.001,t+i*.07+.14);o.connect(g);g.connect(mGain);o.start(t+i*.07);o.stop(t+i*.07+.15);});},
    achieve(){[660,784,880,1046,1318].forEach((f,i)=>{const o=audioCtx.createOscillator(),g=audioCtx.createGain();o.type='sine';o.frequency.value=f;g.gain.setValueAtTime(0,t+i*.09);g.gain.linearRampToValueAtTime(.07,t+i*.09+.04);g.gain.exponentialRampToValueAtTime(.001,t+i*.09+.18);o.connect(g);g.connect(mGain);o.start(t+i*.09);o.stop(t+i*.09+.2);});},
    boss(){[55,55,55].forEach((f,i)=>{const o=audioCtx.createOscillator(),g=audioCtx.createGain();o.type='sawtooth';o.frequency.value=f;g.gain.setValueAtTime(0,t+i*.2);g.gain.linearRampToValueAtTime(.18,t+i*.2+.1);g.gain.exponentialRampToValueAtTime(.001,t+i*.2+.5);o.connect(g);g.connect(mGain);o.start(t+i*.2);o.stop(t+i*.2+.55);})}
  })[type]?.();
}

export const getAudioContext = () => audioCtx;

// Phase 2.3c-5: the music steps down to about two thirds while the Captain speaks, and comes back
// smoothly afterwards. Sound effects are unaffected.
const DUCK=.67;
export function duckMusic(on){
  ducked=!!on;
  if(!audioCtx||!bgGain) return;
  const t=audioCtx.currentTime,g=bgGain.gain;
  g.cancelScheduledValues(t); g.setValueAtTime(g.value,t);
  g.setTargetAtTime(bgLevel*(ducked?DUCK:1),t,ducked?.08:.25);
}
export const musicLevel = () => ({ level: bgGain ? bgGain.gain.value : 0, base: bgLevel, ducked });
