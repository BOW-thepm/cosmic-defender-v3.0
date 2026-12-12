// Phase 2.3b: the seven cockpit identities (data only).
//
// Every number is a fraction of the screen, so one spec fits any aspect ratio:
//   x values are fractions of the half-width (0 = centre, 1 = screen edge),
//   heights are fractions of the screen height.
// Keep-out rules the shell builder enforces (and tests/e2e/cockpit.mjs checks):
//   - struts sit in the outer fifth: inner edge at x ≥ .80 (≥ .90 in the minimal layout);
//   - the canopy bow is at most 7% of the height at the centre column;
//   - the full dashboard is at most 18% of the height; the minimal lip at most 7%.
// Display pages (displays.js) are chosen so that every ship shows hull, shield,
// energy, speed, throttle, ammunition, EMP and heavy bolt somewhere on its panel.

export const LIMITS = Object.freeze({ STRUT_FULL: .80, STRUT_MINIMAL: .90, BOW: .07, DASH: .18, LIP: .07 });

/**
 * frame / dark / trim / accent: colours (frame metal, dashboard, edge trim and lamps, display accent).
 * bow: depth of the canopy bow at the centre; bowLift: how much shallower it gets at the edges; bowStyle: arc | facet | plate | flat.
 * struts: [{ x: inner edge at the top, w: width, splay: outward lean at the bottom }] (fractions of the half-width).
 * dash: dashboard height; hood: half-width of the glare shield; hoodH: hood height as a fraction of the dash.
 * slots: display widths [left, centre, right] (fractions of the half-width); pages: what each display shows.
 * lamps: annunciator lamps on the hood edge; ribs: vertical ribs on the dash face; sillPlates: armour plates on the side sills.
 */
export const COCKPITS = Object.freeze({
  viper: {
    label: 'VIPER · INTERCEPTOR', frame: '#3a4a5c', dark: '#10161e', trim: '#9fe6ff', accent: '#9fe6ff',
    bow: .045, bowLift: .02, bowStyle: 'arc',
    struts: [{ x: .86, w: .03, splay: .025 }],
    dash: .17, hood: .30, hoodH: .20, slots: [.34, .40, .34], pages: ['radarVitals', 'target', 'weapons'],
    lamps: 5, ribs: 0, sillPlates: 0,
  },
  titan: {
    label: 'TITAN · HEAVY ASSAULT', frame: '#2c3440', dark: '#0c1015', trim: '#2fbfae', accent: '#41d6c4',
    bow: .06, bowLift: .012, bowStyle: 'plate',
    struts: [{ x: .91, w: .036, splay: .008 }, { x: .968, w: .01, splay: 0 }],
    dash: .18, hood: .40, hoodH: .26, slots: [.36, .42, .36], pages: ['armour', 'battery', 'radar'],
    lamps: 3, ribs: 4, sillPlates: 3,
  },
  zeus: {
    label: 'ZEUS · COMMAND', frame: '#334051', dark: '#0f141b', trim: '#4fd6a6', accent: '#4fd6a6',
    bow: .05, bowLift: .016, bowStyle: 'flat',
    struts: [{ x: .85, w: .022, splay: .015 }, { x: .95, w: .02, splay: .01 }],
    dash: .18, hood: .62, hoodH: .16, slots: [.36, .46, .30], pages: ['status', 'mission', 'fleet'],
    lamps: 9, ribs: 0, sillPlates: 0,
  },
  wraith: {
    label: 'WRAITH · STEALTH', frame: '#1a1d24', dark: '#07080b', trim: '#5c548c', accent: '#a99cf0',
    bow: .065, bowLift: .03, bowStyle: 'facet',
    struts: [{ x: .81, w: .04, splay: .035 }],
    dash: .14, hood: .22, hoodH: .30, slots: [.30, .38, .30], pages: ['radarDim', 'quiet', 'off'],
    lamps: 2, ribs: 0, sillPlates: 0,
  },
  seraph: {
    label: 'SERAPH · ADVANCED', frame: '#3b3a48', dark: '#12111a', trim: '#ff8ab8', accent: '#ffb0d0',
    bow: .035, bowLift: .015, bowStyle: 'arc',
    struts: [{ x: .90, w: .02, splay: .025 }],
    dash: .16, hood: .26, hoodH: .18, slots: [.34, .40, .34], pages: ['energy', 'nav', 'weapons'],
    lamps: 5, ribs: 0, sillPlates: 0,
  },
  phantom: {
    label: 'PHANTOM · RECON', frame: '#2a2f38', dark: '#0d1014', trim: '#f0a94a', accent: '#f0a94a',
    bow: .05, bowLift: .02, bowStyle: 'facet',
    struts: [{ x: .83, w: .025, splay: .02 }, { x: .93, w: .022, splay: .012 }],
    dash: .17, hood: .32, hoodH: .20, slots: [.34, .40, .34], pages: ['contacts', 'threat', 'weapons'],
    lamps: 7, ribs: 2, sillPlates: 0,
  },
  nova: {
    label: 'NOVA · EXPERIMENTAL', frame: '#34303a', dark: '#120f12', trim: '#ff8800', accent: '#ffb347',
    bow: .055, bowLift: .03, bowStyle: 'arc',
    struts: [{ x: .86, w: .035, splay: .03 }],
    dash: .17, hood: .36, hoodH: .24, slots: [.34, .40, .34], pages: ['weapons', 'reactor', 'radarVitals'],
    lamps: 4, ribs: 0, sillPlates: 2,
  },
});

/** The values every cockpit must show between its three displays (tests/e2e/cockpit.mjs C5). */
export const REQUIRED_VALUES = Object.freeze(['hull', 'shield', 'energy', 'speed', 'throttle', 'ammo', 'emp', 'bolt']);

export const cockpitSpec = id => COCKPITS[id] || COCKPITS.viper;
