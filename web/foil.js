/* foil seals and cards shift colour with the pointer, like the strip on a banknote */
export function foil() {
  addEventListener('pointermove', e => { const r = document.documentElement.style; r.setProperty('--mx', (e.clientX / innerWidth).toFixed(3)); r.setProperty('--my', (e.clientY / innerHeight).toFixed(3)); }, { passive: true });
}
