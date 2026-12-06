import { describe, expect, it } from "vitest";
import { EXERCISES, getExercise, requiredBreakPlan } from "./exercises";
import { COUNTER_SPECS, DETECTION_FPS } from "./rep-counters";

const EXPECTED = {
  drepy: "squat",
  "kliky-o-zed": "wallPushup",
  vypony: "calfRaise",
} as const;

describe("camera exercise wiring", () => {
  it("marks exactly the three exercises with real counters", () => {
    const actual = Object.fromEntries(EXERCISES.filter((exercise) => exercise.counter).map((exercise) => [exercise.id, exercise.counter]));
    expect(actual).toEqual(EXPECTED);
  });

  it("connects every marked exercise to its own implemented counter", () => {
    for (const [id, kind] of Object.entries(EXPECTED)) {
      expect(getExercise(id).counter).toBe(kind);
      expect(COUNTER_SPECS[kind as keyof typeof COUNTER_SPECS].kind).toBe(kind);
    }
  });

  it("keeps every other exercise in mirror-only manual mode", () => {
    for (const exercise of EXERCISES) {
      if (!(exercise.id in EXPECTED)) expect(exercise.counter).toBeUndefined();
    }
  });

  it("uses a mirror-only safe fallback for a legacy required rule", () => {
    const plan = requiredBreakPlan({ exerciseId: "kliky", exerciseTarget: 10 });
    expect(plan.replaced).toBe(true);
    expect(getExercise(plan.exerciseId).counter).toBeUndefined();
  });

  it("caps pose detection at 15 frames per second", () => {
    expect(DETECTION_FPS).toBe(15);
  });
});
