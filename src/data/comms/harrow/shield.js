// Operation Shield: four raids on Harrow refinery (missions.js). Every line names only what the
// mission data and the live state confirm; see src/comms/missions/shield.js for the triggers.
import { L } from './lines.js';

const m = 'shield';
export const SECTOR_IDS = ['A', 'C', 'D', 'E', 'F'];   // the sectors the Shield raids aim at

const sector = s => (s === 'F'
  ? [['shield.sector.F', 'Refinery control reports damage to Sector F, the tank farm. Break off those attackers.'],
     ['shield.sector.F.2', 'The tank farm is taking fire. Get those raiders off it.']]
  : [['shield.sector.' + s, `Refinery control reports damage to Sector ${s}. Break off those attackers.`],
     ['shield.sector.' + s + '.2', `Sector ${s} is taking fire. Get those raiders off the station.`]]);

export const SHIELD = [
  L('shield.deploy', { mission: m, p: 6, ttl: 8, once: true, essential: true }, [
    ['shield.deploy', '{cs}, this is Command. Welcome to Harrow. Unidentified contacts are approaching the perimeter. Keep that refinery operational.'],
    ['shield.deploy.2', '{cs}, Command. The refinery is running at full capacity, and we have contacts inbound. Keep her that way.'],
  ]),
  L('shield.contact', { mission: m, p: 4, ttl: 6, once: true, essential: true }, [
    ['shield.contact', 'Command to {cs}. Multiple contacts approaching the refinery. Intercept before they reach the perimeter.'],
  ]),
  // Wave 2: three fighters from the north on Sector D (process & heat rejection), three escort drones.
  L('shield.wave.2', { mission: m, p: 4, ttl: 6, once: true }, [
    ['shield.wave.2', "Fighters inbound from the north, with an escort. They're heading for the process block."],
  ]),
  // Wave 3: bombers from opposite sides on Sector A (receiving, the berth) and Sector E (crew habitat).
  L('shield.wave.3', { mission: m, p: 4, ttl: 6, once: true }, [
    ['shield.wave.3', 'Two groups, from opposite sides. Bombers going for the berth and the crew habitat.'],
  ]),
  // Wave 4, the last and the largest: two bombers on Sector C (fractionation).
  L('shield.wave.4', { mission: m, p: 4, ttl: 6, once: true }, [
    ['shield.wave.4', "More contacts inbound. They're concentrating their attack on the refinery. Stay alert."],
    ['shield.wave.4.2', 'Last wave, and the biggest yet. Bombers are going for fractionation.'],
  ]),
  L('shield.break', { mission: m, p: 5, ttl: 5 }, [
    ['shield.break', "That's the last of them for now. The next group is already forming up."],
    ['shield.break.2', 'Wave cleared. Use the break, more are on the way.'],
    ['shield.break.3', "Good. Reset and stand by. There's another group coming."],
  ]),
  L('shield.clean', { mission: m, p: 7, ttl: 5, once: true }, [
    ['shield.clean', 'Not a scratch on her. Nicely done.'],
  ]),
  ...SECTOR_IDS.map(s => L('shield.sector.' + s, { mission: m, p: 3, ttl: 4, group: 'shield.sector', cooldown: 30, essential: true }, sector(s))),
  L('shield.critical', { mission: m, p: 1, ttl: 4, once: true, essential: true }, [
    ['shield.critical', "{cs}, the refinery can't take much more. Stop those raiders now."],
  ]),
  L('shield.success.high', { mission: m, p: 2, ttl: 6, once: true, end: true, group: 'end', essential: true }, [
    ['shield.success.high', 'Excellent work, pilot. The refinery is secure. Harrow control reports all sectors operational.'],
  ]),
  L('shield.success.low', { mission: m, p: 2, ttl: 6, once: true, end: true, group: 'end', essential: true }, [
    ['shield.success.low', "Excellent work, pilot. The refinery is secure. Harrow reports heavy damage, but she's still running."],
  ]),
  L('shield.fail', { mission: m, p: 1, ttl: 6, once: true, end: true, group: 'end', essential: true }, [
    ['shield.fail', "{cs}, we've lost the installation. Disengage. We'll regroup and reassess."],
  ]),
];
