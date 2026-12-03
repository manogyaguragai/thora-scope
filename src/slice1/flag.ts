// Slice 1 flag (T1100): `?slice=s1` loads the slice-1 blockout over the base scene. The repo has no generic dev-flag
// system; URL params (`?tune`, `?perf`, `?debug`) are the convention. Tiny module: main.ts imports it statically.

/** The slice id named by `?slice=` in `search` (null when absent or empty). */
export function sliceParam(search: string): string | null {
  const v = new URLSearchParams(search).get('slice');
  return v ? v.trim().toLowerCase() : null;
}

/** True when the URL asks for slice 1 (`?slice=s1`). */
export function isSlice1(search: string = location.search): boolean {
  return sliceParam(search) === 's1';
}
