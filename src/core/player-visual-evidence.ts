interface RenderedPlayer {
  getBoundingClientRect(): { width: number; height: number };
  checkVisibility?(options?: CheckVisibilityOptions): boolean;
}

/** A nonempty layout box alone is not evidence that a video is rendered. */
export function renderedPlayerArea(player: RenderedPlayer): number {
  try {
    const { width, height } = player.getBoundingClientRect();
    const area = width * height;
    if (width <= 0 || height <= 0 || !Number.isFinite(area)) return 0;
    if (
      player.checkVisibility?.({
        opacityProperty: true,
        visibilityProperty: true,
        contentVisibilityAuto: true,
      }) === false
    )
      return 0;
    return area;
  } catch {
    // A detached or incompletely initialized player cannot establish display evidence.
    return 0;
  }
}
