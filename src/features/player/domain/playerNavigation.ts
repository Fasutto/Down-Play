import type { DownloadTask } from '../../../shared/types';

export function getWrappedIndex(currentIndex: number, delta: -1 | 1, total: number): number {
  if (total <= 0) return -1;
  if (currentIndex < 0 || currentIndex >= total) return 0;
  return (currentIndex + delta + total) % total;
}

export function getAdjacentTask(
  items: DownloadTask[],
  currentTask: DownloadTask | null,
  delta: -1 | 1
): DownloadTask | null {
  if (!currentTask || items.length <= 1) return null;
  const currentIndex = items.findIndex(
    (item) => item.id === currentTask.id || (currentTask.filePath && item.filePath === currentTask.filePath)
  );
  if (currentIndex === -1) return null;
  const nextIndex = getWrappedIndex(currentIndex, delta, items.length);
  return nextIndex >= 0 ? items[nextIndex] : null;
}
