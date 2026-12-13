// Communications caption (Phase 2.3c-5): one small element, speaker label over the line. It fades
// in with the transmission and out a moment after it. Placement is in cockpit.css (.sx-comms),
// clear of the reticle, objective panel, instruments and touch controls.
export function createSubtitles(root) {
  const el = document.createElement('div');
  el.className = 'sx-comms';
  el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite');
  el.innerHTML = '<b class="sx-comms-k"></b><span class="sx-comms-t"></span>';
  root.appendChild(el);
  const k = el.firstChild, t = el.lastChild;
  let hideT = 0;
  return {
    el,
    show(label, text) {
      clearTimeout(hideT);
      k.textContent = label; t.textContent = text;
      el.classList.add('on');
    },
    /** Fade out after `ms` (a newer show() cancels it). */
    hideAfter(ms) { clearTimeout(hideT); hideT = setTimeout(() => el.classList.remove('on'), ms); },
    hide() { clearTimeout(hideT); el.classList.remove('on'); },
    visible: () => el.classList.contains('on'),
    text: () => (el.classList.contains('on') ? t.textContent : ''),
    remove() { clearTimeout(hideT); el.remove(); },
  };
}
