// Touch controls (phones/tablets): virtual joystick -> joy.{x,y} in -1..1, hold-to-run, action (E) and vehicle buttons.
// Looking around works through the existing drag-to-look on the canvas.
export function initTouch({ joy, keys, onAct, onVehicle }) {
  if (!matchMedia('(pointer:coarse)').matches) return false;
  const $ = (id) => document.getElementById(id), root = $('touch'), pad = $('joy'), stick = $('stick'), R = 48;
  root.style.display = 'block'; document.body.classList.add('touch');
  let id = null, cx = 0, cy = 0;
  const upd = (e) => {
    let dx = e.clientX - cx, dy = e.clientY - cy; const l = Math.hypot(dx, dy), m = Math.min(l, R);
    if (l > 0) { dx *= m / l; dy *= m / l; }
    stick.style.transform = `translate(${dx}px,${dy}px)`; joy.x = dx / R; joy.y = dy / R;
  };
  const end = () => { id = null; joy.x = joy.y = 0; stick.style.transform = 'translate(0,0)'; };
  pad.addEventListener('pointerdown', (e) => { id = e.pointerId; pad.setPointerCapture(id); const r = pad.getBoundingClientRect(); cx = r.left + r.width / 2; cy = r.top + r.height / 2; upd(e); });
  pad.addEventListener('pointermove', (e) => { if (e.pointerId === id) upd(e); });
  pad.addEventListener('pointerup', end); pad.addEventListener('pointercancel', end);
  const run = $('tRun');
  run.addEventListener('pointerdown', () => { keys.ShiftLeft = true; run.classList.add('on'); });
  for (const t of ['pointerup', 'pointercancel', 'pointerleave']) run.addEventListener(t, () => { keys.ShiftLeft = false; run.classList.remove('on'); });
  $('tAct').addEventListener('click', onAct); $('tVeh').addEventListener('click', onVehicle);
  return true;
}
