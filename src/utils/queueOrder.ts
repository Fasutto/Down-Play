export interface QueueOrderTask {
  id: string;
  status: string;
}

export function movePendingTaskToTop<T extends QueueOrderTask>(
  tasks: readonly T[],
  taskId: string,
): T[] {
  const index = tasks.findIndex((task) => task.id === taskId);
  if (index <= 0 || tasks[index]?.status !== 'pending') {
    return [...tasks];
  }

  let insertAt = -1;
  for (let i = 0; i < index; i += 1) {
    if (tasks[i].status === 'pending') {
      insertAt = i;
      break;
    }
  }
  if (insertAt === -1 || insertAt === index) {
    return [...tasks];
  }

  const next = [...tasks];
  const [moved] = next.splice(index, 1);
  next.splice(insertAt, 0, moved);
  return next;
}

export function movePendingTaskStep<T extends QueueOrderTask>(
  tasks: readonly T[],
  taskId: string,
  direction: -1 | 1,
): T[] {
  const index = tasks.findIndex((task) => task.id === taskId);
  if (index === -1 || tasks[index]?.status !== 'pending') {
    return [...tasks];
  }

  let swapIndex = -1;
  for (let i = index + direction; i >= 0 && i < tasks.length; i += direction) {
    if (tasks[i].status === 'pending') {
      swapIndex = i;
      break;
    }
  }
  if (swapIndex === -1) {
    return [...tasks];
  }

  const next = [...tasks];
  const tmp = next[index];
  next[index] = next[swapIndex];
  next[swapIndex] = tmp;
  return next;
}
