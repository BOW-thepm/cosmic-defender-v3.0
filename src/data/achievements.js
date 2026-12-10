import { LS } from '../core/storage.js';

// Medals — ids are persisted in cd_v3.achs, so they must never change.
export const ACHS=[
  {id:'firstblood',ico:'🩸',name:'FIRST BLOOD',   desc:'Destroy your first enemy',              chk:g=>g.kills>=1},
  {id:'combo5',    ico:'🔥',name:'ON FIRE',        desc:'Reach ×5 combo',                       chk:g=>g.bestCombo>=5},
  {id:'combo8',    ico:'🌋',name:'UNSTOPPABLE',    desc:'Reach maximum ×8 combo',               chk:g=>g.bestCombo>=8},
  {id:'wave5',     ico:'🌊',name:'WAVE RIDER',     desc:'Survive to Wave 5',                    chk:g=>g.wave>5},
  {id:'wave10',    ico:'💫',name:'DEEP SPACE',     desc:'Survive to Wave 10',                   chk:g=>g.wave>10},
  {id:'wave15',    ico:'🏆',name:'GALACTIC LEGEND',desc:'Survive to Wave 15',                   chk:g=>g.wave>15},
  {id:'kills50',   ico:'⚔️',name:'SOLDIER',        desc:'50 kills in one run',                  chk:g=>g.kills>=50},
  {id:'kills100',  ico:'💀',name:'ANNIHILATOR',    desc:'100 kills in one run',                 chk:g=>g.kills>=100},
  {id:'boss1',     ico:'😤',name:'BOSS SLAYER',    desc:'Defeat your first boss',               chk:g=>g.bossKills>=1},
  {id:'boss5',     ico:'👑',name:'KING OF CHAOS',  desc:'5 bosses total (cumulative)',          chk:()=>LS.get('totalBossKills',0)>=5},
  {id:'score10k',  ico:'💎',name:'HIGH SCORER',    desc:'Score 10,000 in one run',              chk:g=>g.score>=10000},
  {id:'flawless',  ico:'🛡',name:'UNTOUCHABLE',    desc:'Clear a wave without taking damage',   chk:g=>g.flawlessWaves>=1},
];
