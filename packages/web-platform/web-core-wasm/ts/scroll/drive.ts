// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// A smooth scroll whose target moves while it runs, one axis at a time.
//
// A browser starts each `scrollTo({behavior: 'smooth'})` from rest, so a
// target that moves every frame, as a list cell's does while the cells above
// it take their real size, would keep the scroll at the start of its ease:
// measured in Chrome, a scroll over 48,000 px asked for again at every flush
// had gone 15,700 after 10 seconds. From the first new target on, the scroll
// is therefore written frame by frame. The
// curve is a critically damped spring.

const STIFFNESS = 15;

export class Drive {
  position: number;
  #speed: number;
  #target: number;

  /** `speed` is in px per second. */
  constructor(position: number, speed: number, target: number) {
    this.position = position;
    this.#speed = speed;
    this.#target = target;
  }

  aim(target: number): void {
    this.#target = target;
  }

  /** The content moved by `by` under the scroll. */
  shift(by: number): void {
    this.position += by;
    this.#target += by;
  }

  /** Moves on by `seconds` and says whether it is within `near` px of its target, where it then stands. */
  step(seconds: number, near: number): boolean {
    const left = this.position - this.#target;
    const limit = STIFFNESS * Math.abs(left);
    // A speed away from the target is dropped, and one that would cross it is not kept whole.
    const speed = this.#speed * left < 0
      ? Math.min(Math.max(this.#speed, -limit), limit)
      : 0;
    const slope = speed + STIFFNESS * left;
    const decay = Math.exp(-STIFFNESS * seconds);
    const rest = (left + slope * seconds) * decay;
    this.#speed = (speed - STIFFNESS * slope * seconds) * decay;
    const landed = Math.abs(rest) < near;
    this.position = landed ? this.#target : this.#target + rest;
    return landed;
  }
}
