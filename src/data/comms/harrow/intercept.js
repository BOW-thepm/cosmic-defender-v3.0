// Operation Intercept: two groups running dark; identify each and stop both before the refinery
// perimeter (missions.js). Triggers: src/comms/missions/intercept.js.
import { L } from './lines.js';

const m = 'intercept';
export const INTERCEPT = [
  L('intercept.deploy', { mission: m, p: 6, ttl: 8, once: true, essential: true }, [
    ['intercept.deploy', '{cs}, we have unidentified contacts beyond the Harrow perimeter. Intentions unknown. Investigate and identify them.'],
    ['intercept.deploy.2', '{cs}, Command. Something is running dark outside the perimeter. Find it and identify it.'],
  ]),
  L('intercept.contact.1', { mission: m, p: 4, ttl: 6, once: true, essential: true }, [
    ['intercept.contact.1', 'Command is tracking an intermittent signal. Your sensors have the approximate position. Close the distance.'],
  ]),
  L('intercept.closing', { mission: m, p: 5, ttl: 4 }, [
    ['intercept.closing', "Signal's firming up. You're close."],
    ['intercept.closing.2', "You're closing on it. Eyes open."],
  ]),
  L('intercept.ident.1', { mission: m, p: 4, ttl: 6, once: true, essential: true }, [
    ['intercept.ident.1', "Contact confirmed. Hostile formation identified. They're moving towards the refinery. Intercept immediately."],
  ]),
  L('intercept.contact.2', { mission: m, p: 4, ttl: 6, once: true }, [
    ['intercept.contact.2', '{cs}, Command has a second signal. Same pattern as the first. Check your sensors.'],
  ]),
  L('intercept.ident.2', { mission: m, p: 4, ttl: 6, once: true }, [
    ['intercept.ident.2', 'Second group confirmed hostile. Bombers at the core again.'],
  ]),
  L('intercept.bombers', { mission: m, p: 4, ttl: 4, group: 'intercept.bombers', cooldown: 40 }, [
    ['intercept.bombers', 'Those bombers are maintaining their course. Do not let them cross the refinery perimeter.'],
    ['intercept.bombers.2', "Their bombers haven't turned. Stop them before the perimeter."],
  ]),
  // Chosen from the state of the other group: not on the scope yet / on the scope / identified.
  L('intercept.down', { mission: m, p: 5, ttl: 5, once: true, pick: 'context' }, [
    ['intercept.down.wait', "One group down. Stand by, we're still listening."],
    ['intercept.down.scope', 'One group down. The other contact is still on your scope.'],
    ['intercept.down.finish', 'One group down. Finish off the other.'],
  ]),
  L('intercept.imminent', { mission: m, p: 1, ttl: 3, cooldown: 30, essential: true }, [
    ['intercept.imminent', "{cs}, they're almost at the perimeter. Stop them now."],
  ]),
  L('intercept.success', { mission: m, p: 2, ttl: 6, once: true, end: true, group: 'end', essential: true }, [
    ['intercept.success', 'Threat eliminated. Harrow traffic control confirms the perimeter is secure. Well done.'],
  ]),
  L('intercept.fail', { mission: m, p: 1, ttl: 6, once: true, end: true, group: 'end', essential: true }, [
    ['intercept.fail', "Hostile contacts have crossed the perimeter. Disengage. We'll review the engagement."],
  ]),
];
