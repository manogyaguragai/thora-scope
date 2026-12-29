// All on-screen wording of the bullectomy.
export type Tone = '' | 'warn' | 'bad';

export const TITLE = 'VATS right bullectomy';

export const STEPS = [
  'Grasp the apex',
  'Lift the bullae',
  'First firing',
  'Second firing',
  'Lift the wedge clear',
] as const;

/** Short replies to an action that cannot be done yet. */
export const MESSAGES = {
  openFirst: 'Open the stapler first',
  graspFirst: 'Grasp and lift the apex first',
  liftHigher: 'Lift the apex higher so the stapler fits under the bullae',
  reload: 'Pull the stapler right back to load a new cartridge',
  passFurther: 'Pass the jaws further across the lung',
  tooClose: 'Too close to the bullae: staple healthy lung below them',
  tooLow: 'Too low: this takes more lung than needed',
  liftClear: 'Lift the wedge clear of the lung',
  keepHold: 'Keep hold: the wedge is partly cut',
  moveOntoLung: 'Move the jaws onto the lung just below the bullae',
  loaded: 'New cartridge loaded',
} as const;

/** Running guidance under the picture. */
export const GUIDE = {
  pullBad: 'Too much pull: the lung could tear',
  pullWarn: 'Gently: ease the pull',
  scope: 'Move to look around. The wheel moves the scope in and out',
  closing: 'Closing',
  sliderBack: 'Slider returning',
  fired: 'Fired. Open the jaws',
  firing: 'Firing: staples and cuts as the slider moves',
  keepHolding: 'Keep holding to finish firing',
  closed: 'Closed. Hold to fire',
  grasperFirst: 'Take the grasper first and lift the apex',
  goodGrasp: 'Good position. Close the jaws',
  approach: 'Bring the grasper onto the lung just below the bullae',
  lift: 'Lift the apex upwards',
  liftFirst: 'Lift the apex higher with the grasper first',
  lifted: 'Lifted. Take the stapler',
  holdSteady: 'Hold steady. Take the stapler',
  holdReload: 'Hold steady. Pull the stapler back to reload',
  inPosition: 'In position. Close the jaws',
  passStapler: 'Pass the stapler from the right along the glowing line',
} as const;

export const KEYS: readonly (readonly [string, string])[] = [
  ['Mouse', 'steer the tool'],
  ['Click or Space', 'use the tool, hold to fire'],
  ['Wheel', 'tool or scope in and out'],
  ['1 2 3', 'grasper, stapler, scope'],
  ['L', 'labels'],
  ['R', 'start again'],
];
