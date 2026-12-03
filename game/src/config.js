// Every number the game is tuned with, in one place. The circuit shape, the
// cars, the look of the place and the feel of the handling.

export const CIRCUIT = {
  name: 'Vulture Mesa',
  region: 'Sable Reach, high desert',
  halfWidth: 5.6,
  kerbWidth: 1.35,
  samples: 560,
  // Closed loop of control points in metres: x across, y up, z along. The
  // first point is the start line, out on the long southern straight, so the
  // grid and the gantry have room.
  controlPoints: [
    [64, 0.0, -116],
    [142, 0.4, -98],
    [188, 1.2, -50],
    [192, 1.8, 8],
    [152, 1.6, 48],
    [96, 0.8, 46],
    [74, 0.2, 6],
    [98, 0.0, -32],
    [40, 0.0, -46],
    [-32, 0.3, -20],
    [-86, 0.8, -6],
    [-142, 1.2, 26],
    [-198, 0.8, 10],
    [-200, 0.2, -58],
    [-172, 0.0, -104],
    [-58, 0.0, -114],
  ],
};

export const RACE = {
  laps: 3,
  countdownSeconds: 3.4,
  // The grid sits this many samples behind the start line, and the rows are
  // this many samples apart.
  gridOffset: 14,
  gridSpacing: 5,
  fieldSize: 4,
};

// The light comes from the west-south-west and sits low, so the mesas throw
// long shadows across the sand.
export const LIGHT = {
  direction: [-0.46, 0.52, -0.72],
  colour: [1.0, 0.86, 0.66],
  ambientSky: [0.42, 0.5, 0.68],
  ambientGround: [0.3, 0.24, 0.2],
  fogColour: [0.76, 0.68, 0.62],
  fogDensity: 0.00002,
  zenith: [0.22, 0.3, 0.58],
  horizon: [0.86, 0.7, 0.56],
  below: [0.42, 0.33, 0.27],
};

export const PALETTE = {
  asphalt: [0.17, 0.17, 0.19],
  asphaltEdge: [0.24, 0.24, 0.26],
  paint: [0.92, 0.92, 0.9],
  paintDim: [0.62, 0.62, 0.6],
  kerbRed: [0.72, 0.16, 0.13],
  kerbWhite: [0.9, 0.88, 0.84],
  sand: [0.62, 0.5, 0.34],
  sandDark: [0.5, 0.4, 0.28],
  rock: [0.44, 0.34, 0.33],
  rockLight: [0.56, 0.45, 0.42],
  concrete: [0.58, 0.57, 0.55],
  tyre: [0.11, 0.11, 0.12],
  shrub: [0.27, 0.33, 0.21],
  shrubDark: [0.19, 0.24, 0.16],
  stem: [0.3, 0.23, 0.15],
  window: [0.87, 0.76, 0.48],
  sandShadow: [0.33, 0.26, 0.18],
  gantry: [0.2, 0.21, 0.24],
  gantryTrim: [0.86, 0.5, 0.12],
  smoke: [0.72, 0.68, 0.62],
  glass: [0.16, 0.22, 0.3],
};

export const CAR_STYLE = {
  // length, width, height, noseLength, tailLength, wheelbase, trackWidth
  length: 4.3,
  width: 1.92,
  height: 1.12,
  noseLength: 1.15,
  tailLength: 0.95,
  wheelRadius: 0.35,
  wheelWidth: 0.26,
  wheelbase: 2.62,
  // The wheels run inside the arches, so the track is narrower than the
  // body and every wheel is the same distance from the centre line.
  trackWidth: 1.52,
};

export const DRIVERS = [
  {
    id: 'vulture',
    name: 'Vulture',
    number: 7,
    colour: [0.92, 0.42, 0.1],
    trim: [0.08, 0.09, 0.12],
    player: true,
    skill: 1.0,
  },
  {
    id: 'cinder',
    name: 'Cinder',
    number: 12,
    colour: [0.14, 0.5, 0.62],
    trim: [0.9, 0.86, 0.3],
    player: false,
    skill: 0.965,
  },
  {
    id: 'halcyon',
    name: 'Halcyon',
    number: 23,
    colour: [0.35, 0.78, 0.36],
    trim: [0.1, 0.12, 0.16],
    player: false,
    skill: 0.945,
  },
  {
    id: 'ridgeback',
    name: 'Ridgeback',
    number: 31,
    colour: [0.74, 0.2, 0.42],
    trim: [0.88, 0.88, 0.9],
    player: false,
    skill: 0.925,
  },
];

// The handling model is a dynamic bicycle model, so these are the numbers a
// car designer would look at: masses, powers and tyre stiffness.
export const HANDLING = {
  mass: 1150,
  inertia: 1450,
  wheelbase: 2.62,
  frontAxleShare: 0.47,
  enginePower: 66000,
  brakePower: 23000,
  reversePower: 4200,
  drag: 0.4,
  rolling: 11,
  topSpeed: 55,
  maxSteer: 0.58,
  steerSpeedFalloff: 0.055,
  grip: 1.62,
  gripSand: 0.44,
  handbrakeGrip: 0.22,
  frontStiffness: 74000,
  rearStiffness: 88000,
  yawDamping: 2.1,
  driftThreshold: 0.19,
};

export const CAMERA = {
  chaseDistance: 7.6,
  chaseHeight: 2.75,
  lookAhead: 8.5,
  fov: 62,
  fovSpeedGain: 0.15,
  near: 0.25,
  far: 900,
};

export const FIXED_STEP = 1 / 60;
