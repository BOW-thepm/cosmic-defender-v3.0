// Operation Convoy: escort HTV Kessel from the traffic berth to the outer transfer buoy; four
// ambushes are set off by her progress (missions.js). Triggers: src/comms/missions/convoy.js.
import { L } from './lines.js';

const m = 'convoy';
export const CONVOY = [
  L('convoy.deploy', { mission: m, p: 6, ttl: 8, once: true, essential: true }, [
    ['convoy.deploy', "{cs}, you're escorting the HTV Kessel. Keep the corridor clear and get her safely to the transfer buoy."],
    ['convoy.deploy.2', '{cs}, Command. Kessel is loaded and waiting at the berth. Stay with her all the way to the buoy.'],
  ]),
  L('convoy.undock', { mission: m, p: 5, ttl: 6, once: true }, [
    ['convoy.undock', 'HTV Kessel is clearing the berth. Form up and prepare to move.'],
  ]),
  L('convoy.ambush.1', { mission: m, p: 4, ttl: 6, once: true, essential: true }, [
    ['convoy.ambush.1', "Hostiles on the convoy route, ahead of the Kessel. Protect her. We can't afford to lose that cargo."],
  ]),
  L('convoy.ambush.2', { mission: m, p: 4, ttl: 6, once: true }, [
    ['convoy.ambush.2', 'Contacts coming in on the flank. Fighters going for the tanker.'],
  ]),
  L('convoy.ambush.3', { mission: m, p: 4, ttl: 6, once: true }, [
    ['convoy.ambush.3', "Bombers coming up astern. They'll go straight for the Kessel."],
  ]),
  L('convoy.ambush.4', { mission: m, p: 4, ttl: 6, once: true }, [
    ['convoy.ambush.4', '{cs}, one more group, waiting at the buoy. Get her through.'],
  ]),
  L('convoy.damage', { mission: m, p: 3, ttl: 4, cooldown: 25, essential: true }, [
    ['convoy.damage', 'Command to {cs}. Kessel is taking damage. Get those attackers off the tanker.'],
    ['convoy.damage.2', "Kessel's under fire. Clear them off her."],
    ['convoy.damage.3', "The tanker's taking hits. Break up that attack."],
  ]),
  L('convoy.slowed', { mission: m, p: 3, ttl: 5, once: true }, [
    ['convoy.slowed', "Kessel reports engine damage. She's slowing down. Keep them off her."],
  ]),
  L('convoy.critical', { mission: m, p: 1, ttl: 4, once: true, essential: true }, [
    ['convoy.critical', "{cs}, Kessel's hull is failing. One more run and we lose her."],
  ]),
  L('convoy.clear', { mission: m, p: 5, ttl: 5 }, [
    ['convoy.clear', "Route's clear for now. Stay with her."],
    ['convoy.clear.2', "That's the last of that group. Keep your eyes open."],
  ]),
  L('convoy.half', { mission: m, p: 5, ttl: 6, once: true }, [
    ['convoy.half', "Kessel's halfway to the buoy. Keep that corridor clear."],
  ]),
  L('convoy.buoy', { mission: m, p: 5, ttl: 6, once: true }, [
    ['convoy.buoy', 'Transfer buoy in sight. Nearly there.'],
  ]),
  L('convoy.success.high', { mission: m, p: 2, ttl: 6, once: true, end: true, group: 'end', essential: true }, [
    ['convoy.success.high', 'Good work. Kessel has reached the transfer buoy. Convoy operation complete.'],
  ]),
  L('convoy.success.low', { mission: m, p: 2, ttl: 6, once: true, end: true, group: 'end', essential: true }, [
    ['convoy.success.low', "Kessel's made the buoy. She's battered, but the cargo's intact. Good work."],
  ]),
  L('convoy.fail', { mission: m, p: 1, ttl: 6, once: true, end: true, group: 'end', essential: true }, [
    ['convoy.fail', "We've lost the convoy. Return to Harrow."],
  ]),
];
