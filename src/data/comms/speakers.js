// Communications speakers (Phase 2.3c-5). The Captain is the player's commanding officer in every
// world; later worlds add local officers, station operators and other pilots as new entries here.
export const SPEAKERS = Object.freeze({
  captain: { id: 'captain', label: 'COMMAND', role: 'Commanding officer' },
});

// The player's callsign is the ship class. Each one is its own recording, played ahead of (or after)
// the lines that address the pilot, so one line recording serves every ship.
export const CALLSIGNS = Object.freeze({
  viper: 'Viper', titan: 'Titan', zeus: 'Zeus', wraith: 'Wraith', seraph: 'Seraph', phantom: 'Phantom', nova: 'Nova',
});
export const callsignKey = shipId => 'cs.' + (CALLSIGNS[shipId] ? shipId : 'viper');
export const callsignName = shipId => CALLSIGNS[shipId] || CALLSIGNS.viper;
