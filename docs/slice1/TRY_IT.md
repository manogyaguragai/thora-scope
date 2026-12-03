# Slice 1 — try it yourself (drive the grasp with the app's grasper)

These are the same steps the check `tests/e2e/slice1-drive.spec.ts` performs (window 1280 × 720).

## Start
1. `npm run dev`, then open **http://localhost:5173/?slice=s1&mode=explore&view=scope&step=2**
   (Explore mode, scope view, step 2: the lung is already down on one-lung ventilation).
   Wait for the loading screen to finish.

## Grasp and reflect the middle lobe
2. Press **2**: the lung grasper.
3. Press **C** (Insert via: inferior port). The toast says the grasper went in through the inferior port.
4. **Click once** on the middle lobe: the large pink lobe that fills the left half of the view
   (the check clicks at x 420, y 360). The grasper travels onto that spot; wait about a second.
5. **Press and hold** the left mouse button on the same spot. The jaws close on the lobe and a read-out appears at the
   top: `Middle lobe reflection 0.00 (limit 0.30)`.
6. Keeping the button down, **drag straight up about 300 px, slowly (about 3 s)**. The lobe lifts away from the hilum
   and the read-out climbs. At 0.30 it stops and the warning reads "Reflection limit reached: the lobe will not turn
   further away from the hilum." If the lobe surface stretches too far first, the warning reads "Tissue stretched too
   much: …" and the pull stops there.
7. **Let go of the mouse button.** The grasper keeps holding the lobe where it is (G instead parks it holding in its port).
8. Press **Shift+G** (Release). The jaws open, the lobe eases back over about a third of a second and settles; the
   read-out goes away.

## Reset
- Grasp again: repeat from step 4 (the grasper is still in the inferior port).
- Take the grasper out: **Esc**. Reset the scope view: **R**. Full reset: reload the page.

## Notes
- The inferior port's pivot is widened to 85° with `?slice=s1` (75° otherwise): the blockout lobe's visible face sits
  75–82° off that port's axis.
- The drag moves the jaw in the view plane through the grasp point, 3 × the cursor travel
  (`slice1Config.drive.dragGain`), so the scope's close view does not need a whole screen of drag.
