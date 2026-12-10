// Run upgrades offered after each cleared wave.
export const UPGRADES=[
  {ico:'🔥',name:'OVERDRIVE',   desc:'+25% fire rate',          apply:g=>{g.fBonus*=.75;}},
  {ico:'🛡',name:'SHIELD REGEN',desc:'2× shield regen speed',   apply:g=>{g.sRegen*=2;}},
  {ico:'💥',name:'PIERCING',    desc:'Bullets pierce 1 extra',  apply:g=>{g.pierce=true;}},
  {ico:'📦',name:'EXT. MAG',    desc:'+5 ammo capacity',        apply:g=>{g.maxAmmo+=5;g.ammo=Math.min(g.ammo+5,g.maxAmmo);}},
  {ico:'⚡',name:'AFTERBURNER', desc:'+20% move speed',         apply:g=>{g.spdBonus*=1.2;}},
  {ico:'✨',name:'SCORE BOOST', desc:'+50% score multiplier',   apply:g=>{g.sMult+=.5;}},
  {ico:'❤️',name:'HULL REPAIR', desc:'Restore 25% hull',        apply:g=>{g.hp=Math.min(g.maxHp,g.hp+Math.round(g.maxHp*.25));}},
];
