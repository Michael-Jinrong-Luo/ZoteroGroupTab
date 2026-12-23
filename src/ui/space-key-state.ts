/**
 * Tracks whether the Space key is being held in a window. Used by group pills
 * and sidebar headers as a "solo expand" modifier while clicking a collapsed
 * group (Space + click). Listener is passive: Space keeps its normal behavior
 * when the user is not clicking a group.
 */
export interface SpaceKeyState {
  isHeld(): boolean;
  dispose(): void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element) {
    return false;
  }
  const tag = String(element.tagName ?? "").toLowerCase();
  return tag === "input" || tag === "textarea" || tag === "select" || element.isContentEditable === true;
}

export function observeSpaceKey(win: Window): SpaceKeyState {
  let held = false;
  const onKeyDown = (event: Event): void => {
    const keyboard = event as KeyboardEvent;
    if (keyboard.code === "Space" || keyboard.key === " ") {
      if (!isEditableTarget(event.target)) {
        held = true;
      }
    }
  };
  const onKeyUp = (event: Event): void => {
    const keyboard = event as KeyboardEvent;
    if (keyboard.code === "Space" || keyboard.key === " ") {
      held = false;
    }
  };
  const onBlur = (): void => {
    held = false;
  };
  win.addEventListener("keydown", onKeyDown, true);
  win.addEventListener("keyup", onKeyUp, true);
  win.addEventListener("blur", onBlur);
  return {
    isHeld: () => held,
    dispose(): void {
      win.removeEventListener("keydown", onKeyDown, true);
      win.removeEventListener("keyup", onKeyUp, true);
      win.removeEventListener("blur", onBlur);
      held = false;
    },
  };
}
