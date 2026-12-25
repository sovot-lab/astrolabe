/** Raw RDB axes 1=-X, 2=+X, 3=-Y, 4=+Y, 5=-Z, 6=+Z; anything else points up. */
export function classicActionAxisVector(axis: number): [number, number, number] {
  switch (axis) {
    case 1: return [-1, 0, 0];
    case 2: return [1, 0, 0];
    case 3: return [0, -1, 0];
    case 4: return [0, 1, 0];
    case 5: return [0, 0, -1];
    case 6: return [0, 0, 1];
    default: return [0, 1, 0];
  }
}

/** Rotation (0x08) and Open Door (0x12) turn a model; Lock (0x10) and Unlock (0x11) only change its lock. */
export function isClassicRotateAction(actionFlag: number): boolean {
  return actionFlag === 0x08 || actionFlag === 0x12;
}
