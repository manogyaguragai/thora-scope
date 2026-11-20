import { describe, expect, test } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import { PortOccupancy, seatedJaw, segmentSeatAxis } from '../../src/sim/portOccupancy';
import { jawPose } from '../../src/sim/actions/staple';
import { instrumentGeom } from '../../src/scene/instruments.config';

// T987b: placement and fire judge the same jaws (seated, articulated within the bend cone) against the same live
// axis, so a placement the check accepts is one that fires. Place = prospective seat from the stapler's pose before
// the snap; fire = the seat made, after the frame loop's jawPose has rewritten the tool pose (several frames). The
// judged jaws are the ones jawPose draws for one of its two least-roll signs.
const ASUP = { id: 'port_anterosuperior_3ICS', pleura: { x: -0.0305, y: 0.0613, z: 0.0878 } };
const LOBE = 'lung_middle_lobe_right';
const VEIN = 'middle_lobe_vein';
const R = 0.004;
const FRAMES = 5;
const MAX_OFF_SEG_DEG = 5; // the shaft runs to the tip, not the segment mid (jaw heel offset)

let seed = 7;
const rnd = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
const rndUnit = (): Vector3 => new Vector3(rnd(), rnd(), rnd()).normalize();
const rndQuat = (): Quaternion => new Quaternion().setFromAxisAngle(rndUnit(), Math.PI * rnd()).normalize();

/** Verdict from jaws seated on (centre, seatAxis), judged against `live`. */
function verdict(o: PortOccupancy, tid: string, c: Vector3, seat: Vector3, live: Vector3): string {
  const jaw = seatedJaw(ASUP.pleura, c, seat, R, new Vector3(), live);
  return o.canFire('stapler', tid, ASUP.id, null, c, jaw, live);
}
/** The drawn jaws (frame loop from tool pose `q`) are one of jawPose's two solutions: the judged one or its mirror. */
function drawnMatches(c: Vector3, seat: Vector3, live: Vector3, q: Quaternion): boolean {
  const judged = seatedJaw(ASUP.pleura, c, seat, R, new Vector3(), live);
  const drawn = new Vector3();
  jawPose('stapler', ASUP.pleura, c, seat, R, new Vector3(), q, drawn);
  const flip = seat.clone().negate();
  const alt = new Vector3();
  jawPose('stapler', ASUP.pleura, c, flip, R, new Vector3(), q, alt);
  return (
    drawn.angleTo(judged) < 1e-6 ||
    alt.angleTo(judged) < 1e-6 ||
    drawn.dot(live) ** 2 >= judged.dot(live) ** 2
  );
}
/** The frame loop: jawPose writes the tool pose each frame (engaged stapler). */
function settle(c: Vector3, seat: Vector3, q: Quaternion): Quaternion {
  const pos = new Vector3();
  const out = new Vector3();
  for (let k = 0; k < FRAMES; k++) jawPose('stapler', ASUP.pleura, c, seat, R, pos, q, out);
  return q;
}
const deg = (o: PortOccupancy, tid: string, jaw: Vector3, live?: Vector3): number =>
  o.approachDeg(tid, ASUP.id, undefined, jaw, live);

describe('T987b stapler place verdict == fire verdict', () => {
  test('fissure segments: random segments around the lobe, random tool poses', () => {
    const o = new PortOccupancy([ASUP]);
    for (let i = 0; i < 60; i++) {
      const mid = new Vector3(-0.05, 0.06, 0.03).addScaledVector(rndUnit(), 0.02);
      const dir = rndUnit();
      const normal = rndUnit();
      normal.addScaledVector(dir, -normal.dot(dir)).normalize(); // the guide's normal is ⟂ its segment
      const place = verdict(o, LOBE, mid, segmentSeatAxis(ASUP.pleura, mid, dir, new Vector3()), normal);
      const seat = segmentSeatAxis(ASUP.pleura, mid, dir, new Vector3()); // seat() at the snap
      settle(mid, seat, rndQuat());
      expect(verdict(o, LOBE, mid, seat, normal), `pose ${i}`).toBe(place);
      expect(drawnMatches(mid, seat, normal, rndQuat()), `pose ${i} drawn`).toBe(true);
    }
  });

  test('vessel seats (live cut axis): random axes and tool poses', () => {
    const o = new PortOccupancy([ASUP]);
    const c = new Vector3(-0.04, 0.045, 0.005);
    const verdicts = new Set<string>();
    for (let i = 0; i < 60; i++) {
      const axis = rndUnit();
      const place = verdict(o, VEIN, c, axis, axis);
      settle(c, axis, rndQuat());
      expect(verdict(o, VEIN, c, axis, axis), `pose ${i}`).toBe(place);
      expect(drawnMatches(c, axis, axis, rndQuat()), `pose ${i} drawn`).toBe(true);
      verdicts.add(place);
    }
    expect(verdicts.has('ok')).toBe(true);
  });

  test('segment-2 case: shaft nearly along the segment, segment 45.7° out of the stale lobe plane → fires', () => {
    const o = new PortOccupancy([ASUP]);
    const mid = new Vector3(-0.045, 0.058, 0.03);
    const shaft = mid
      .clone()
      .sub(new Vector3(ASUP.pleura.x, ASUP.pleura.y, ASUP.pleura.z))
      .normalize();
    // Segment 20° off the shaft (inside the bend cone); a stale plane normal 90 − 45.7° from it.
    const side = new Vector3(0, 1, 0).cross(shaft).normalize();
    const dir = shaft.clone().applyAxisAngle(side, (20 * Math.PI) / 180);
    const stale = dir
      .clone()
      .applyAxisAngle(shaft.clone().cross(dir).normalize(), ((90 - 45.7) * Math.PI) / 180);
    const live = side.clone().addScaledVector(dir, -side.dot(dir)).normalize();
    const seat = segmentSeatAxis(ASUP.pleura, mid, dir, new Vector3());
    const jaw = seatedJaw(ASUP.pleura, mid, seat, R, new Vector3(), live);
    expect(jaw.angleTo(dir) * (180 / Math.PI), 'jaws along the segment').toBeLessThan(MAX_OFF_SEG_DEG);
    expect(deg(o, LOBE, jaw, stale), 'stale axis (the old bug)').toBeGreaterThan(40);
    expect(deg(o, LOBE, jaw, live)).toBeLessThan(MAX_OFF_SEG_DEG);
    expect(verdict(o, LOBE, mid, seat, live)).toBe('ok');
  });

  test('T1010 (QA T987b): a deliberately off-axis vein stapler pose (jaws along the vein) is refused', () => {
    const o = new PortOccupancy([ASUP]);
    const c = new Vector3(-0.04, 0.045, 0.005);
    const axis = new Vector3(1, 0.3, -0.2).normalize();
    const seated = verdict(o, VEIN, c, axis, axis);
    const along = o.canFire('stapler', VEIN, ASUP.id, null, c, axis.clone(), axis);
    expect(deg(o, VEIN, axis.clone(), axis)).toBeGreaterThan(45);
    expect(along).not.toBe('ok');
    expect(seated, 'the seated (crossing) jaws on the same axis fire').toBe('ok');
  });

  test('a segment beyond the bend cone keeps the articulation at the limit (no loosening)', () => {
    const mid = new Vector3(-0.045, 0.058, 0.03);
    const shaft = mid
      .clone()
      .sub(new Vector3(ASUP.pleura.x, ASUP.pleura.y, ASUP.pleura.z))
      .normalize();
    const side = new Vector3(0, 1, 0).cross(shaft).normalize();
    const dir = shaft.clone().applyAxisAngle(side, (80 * Math.PI) / 180);
    const seat = segmentSeatAxis(ASUP.pleura, mid, dir, new Vector3());
    const q = new Quaternion();
    const jaw = new Vector3();
    jawPose('stapler', ASUP.pleura, mid, seat, R, new Vector3(), q, jaw);
    const bend = jaw.angleTo(new Vector3(0, 0, 1).applyQuaternion(q));
    expect(bend).toBeLessThanOrEqual(instrumentGeom.stapler.maxArticulation + 1e-6);
  });
});
