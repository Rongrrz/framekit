import { assertPositiveFinite } from '#internal/validation.js';

/** Optional physical and settling behavior for a spring. */
export type SpringOptions = Readonly<{
  /** Pull toward the goal. Higher values feel faster and firmer. */
  tension?: number;
  /** Resistance to motion. Lower values allow more overshoot. */
  friction?: number;
  /** Inertia of the animated value. Higher values respond more slowly. */
  mass?: number;
  /** Component distance and speed at which the spring snaps exactly to its goal. */
  precision?: number;
  /** Component speed below which the spring can be considered at rest. */
  restVelocity?: number;
}>;

export type ResolvedSpringOptions = Required<SpringOptions>;

export type SpringSolution = { value: number; velocity: number };

export const defaultSpringOptions: ResolvedSpringOptions = {
  tension: 170,
  friction: 26,
  mass: 1,
  precision: 0.001,
  restVelocity: 0.0625,
};

const dampingRatioTolerance = 1e-4;

export function resolveSpringOptions(
  options: SpringOptions,
  fallback: ResolvedSpringOptions,
): ResolvedSpringOptions {
  const precision = options.precision ?? fallback.precision;
  const inferredRestVelocity = precision * (1000 / 16);

  const restVelocityFallback =
    options.precision === undefined ? fallback.restVelocity : inferredRestVelocity;

  const resolved: ResolvedSpringOptions = {
    tension: options.tension ?? fallback.tension,
    friction: options.friction ?? fallback.friction,
    mass: options.mass ?? fallback.mass,
    precision,
    restVelocity: options.restVelocity ?? restVelocityFallback,
  };

  assertPositiveFinite(resolved.tension, 'Spring tension');
  assertPositiveFinite(resolved.friction, 'Spring friction');
  assertPositiveFinite(resolved.mass, 'Spring mass');
  assertPositiveFinite(resolved.precision, 'Spring precision');
  assertPositiveFinite(resolved.restVelocity, 'Spring rest velocity');

  return resolved;
}

export function solveSpring(
  value: number,
  velocity: number,
  goal: number,
  deltaTime: number,
  options: ResolvedSpringOptions,
  solution: SpringSolution = { value, velocity },
): SpringSolution {
  if (deltaTime === 0) {
    solution.value = value;
    solution.velocity = velocity;

    return solution;
  }

  const displacement = value - goal;
  const massRoot = Math.sqrt(options.mass);
  const tensionRoot = Math.sqrt(options.tension);
  const angularFrequency = tensionRoot / massRoot;
  const dampingRatio = options.friction / (massRoot * tensionRoot) / 2;

  // Underdamped springs oscillate while their amplitude decays.
  if (dampingRatio < 1 - dampingRatioTolerance) {
    const dampedFrequency = angularFrequency * Math.sqrt(1 - dampingRatio ** 2);
    const decay = Math.exp(-dampingRatio * angularFrequency * deltaTime);
    const cosine = Math.cos(dampedFrequency * deltaTime);
    const sine = Math.sin(dampedFrequency * deltaTime);

    const sineCoefficient =
      (velocity + dampingRatio * angularFrequency * displacement) / dampedFrequency;

    const nextDisplacement = decay * (displacement * cosine + sineCoefficient * sine);

    const nextVelocity =
      decay *
      (-dampingRatio * angularFrequency * (displacement * cosine + sineCoefficient * sine) +
        -displacement * dampedFrequency * sine +
        sineCoefficient * dampedFrequency * cosine);

    solution.value = goal + nextDisplacement;
    solution.velocity = nextVelocity;

    return solution;
  }

  // Overdamped springs return without oscillating as two exponential terms.
  if (dampingRatio > 1 + dampingRatioTolerance) {
    const rootSum = 1 + Math.sqrt(1 - (1 / dampingRatio) ** 2);
    // Use reciprocal roots so the slow rate survives heavy damping.
    const slowRate = -angularFrequency / dampingRatio / rootSum;
    const fastRate = -angularFrequency * dampingRatio * rootSum;
    const fastCoefficient = (velocity - slowRate * displacement) / (fastRate - slowRate);
    const slowTerm = (displacement - fastCoefficient) * Math.exp(slowRate * deltaTime);
    const fastTerm = fastCoefficient * Math.exp(fastRate * deltaTime);

    solution.value = goal + slowTerm + fastTerm;
    solution.velocity = slowRate * slowTerm + fastRate * fastTerm;

    return solution;
  }

  // At critical damping, both exponential roots are equal.
  const decay = Math.exp(-angularFrequency * deltaTime);
  const coefficient = velocity + angularFrequency * displacement;
  solution.value = goal + decay * (displacement + coefficient * deltaTime);
  solution.velocity = decay * (velocity - angularFrequency * coefficient * deltaTime);

  return solution;
}
