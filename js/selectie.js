// Fingers on the list: a long press starts selecting, a drag over the tick boxes ticks a run of rows.
// Everywhere else the list scrolls as usual.

const PRESS_MS = 450;     // shorter than the menu of the phone itself
const SLACK = 10;         // a finger never lies quite still
const EDGE = 56;          // this close to the edge the list scrolls along with the drag

/**
 * list: the scrolling element; strip: the column of tick boxes inside it (its CSS has touch-action none).
 * rowAt(clientY): number of the row there, or -1; active(): is selecting on?
 * start(row): a drag starts at this row (it also switches selecting on); move(row): the drag is now at this row.
 * Returns a function that stops everything that is going on.
 */
export function selectGestures({ list, strip, rowAt, active, start, move }) {
  let press = null;       // a finger that may become a long press: {id, x, y, timer}
  let drag = null;        // {id, y, from, moved, frame}
  let swallow = false;    // the click that belongs to a long press does not open the article
  let touch = false;

  const dropPress = () => { if (press) clearTimeout(press.timer); press = null; };
  const dropDrag = () => { if (drag) cancelAnimationFrame(drag.frame); drag = null; };

  function begin(id, y) {
    const row = rowAt(y);
    if (row < 0) return;
    drag = { id, y, from: y, moved: false, frame: 0 };
    start(row);
  }

  function step() {
    if (!drag) return;
    const box = list.getBoundingClientRect();
    const over = drag.y < box.top + EDGE ? drag.y - box.top - EDGE : drag.y > box.bottom - EDGE ? drag.y - box.bottom + EDGE : 0;
    if (over) list.scrollTop += Math.max(-16, Math.min(16, over / 4));
    move(rowAt(Math.max(box.top + 1, Math.min(box.bottom - 1, drag.y)), true));
    drag.frame = over ? requestAnimationFrame(step) : 0;
  }

  list.addEventListener('pointerdown', (e) => {
    swallow = false;
    touch = e.pointerType !== 'mouse';
    dropPress();
    if (!e.isPrimary || e.button) return;
    if (e.target === strip) {
      strip.setPointerCapture(e.pointerId);
      begin(e.pointerId, e.clientY);
    } else if (!active()) {
      const { pointerId: id, clientX: x, clientY: y } = e;
      press = { id, x, y, timer: setTimeout(() => { press = null; swallow = true; if (navigator.vibrate) navigator.vibrate(15); begin(id, y); }, PRESS_MS) };
    }
  });

  const onMove = (e) => {
    if (press && e.pointerId === press.id && Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLACK) dropPress();
    if (!drag || e.pointerId !== drag.id) return;
    drag.y = e.clientY;
    if (Math.abs(drag.y - drag.from) > SLACK) drag.moved = true;
    if (drag.moved && !drag.frame) step();
  };
  const onEnd = () => { dropPress(); dropDrag(); };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onEnd);
  window.addEventListener('pointercancel', onEnd);

  list.addEventListener('scroll', dropPress);
  // after a long press the finger may go on down the list: that ticks rows, it does not scroll
  list.addEventListener('touchmove', (e) => { if (drag && e.cancelable) e.preventDefault(); }, { passive: false });
  list.addEventListener('contextmenu', (e) => { if (touch) e.preventDefault(); });
  list.addEventListener('click', (e) => { if (swallow) { swallow = false; e.preventDefault(); e.stopPropagation(); } }, true);

  return () => {
    onEnd();
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onEnd);
    window.removeEventListener('pointercancel', onEnd);
  };
}
