let activeGraphiteViews = 0;

export function acquireActiveGraphiteView(): number {
  activeGraphiteViews += 1;
  return activeGraphiteViews;
}

export function releaseActiveGraphiteView(): number {
  activeGraphiteViews = Math.max(0, activeGraphiteViews - 1);
  return activeGraphiteViews;
}

export function hasActiveGraphiteViews(): boolean {
  return activeGraphiteViews > 0;
}
