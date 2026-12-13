// Lines for every Harrow mission: the pilot's own ship. Shield depletion and critical hull are
// separate warnings (src/comms/missions/player.js).
import { L } from './lines.js';

export const SHARED = [
  L('shields.down', { mission: '*', p: 5, ttl: 4, cooldown: 45 }, [
    ['shields.down', '{cs}, your shields are down.'],
    ['shields.down.2', '{cs}, shields are down. Careful out there.'],
  ]),
  L('hull.critical', { mission: '*', p: 3, ttl: 4, cooldown: 45, essential: true }, [
    ['hull.critical', '{cs}, Command. Your hull is critical. Watch yourself out there.'],
    ['hull.critical.2', "{cs}, you're badly hit. Ease off if you need to, but keep them busy."],
  ]),
  L('ship.destroyed', { mission: '*', p: 1, ttl: 6, once: true, end: true, group: 'end', essential: true }, [
    ['ship.destroyed', "Command to all stations. We've lost contact with {cs}."],
  ]),
];
