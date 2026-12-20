import test from 'node:test';
import assert from 'node:assert/strict';
import { movePendingTaskStep, movePendingTaskToTop } from '../src/features/queue/domain/queueOrder.ts';

test('movePendingTaskToTop moves pending task before other pending tasks while keeping active downloads ahead', () => {
  const list = [
    { id: 'd1', status: 'downloading' },
    { id: 'p1', status: 'pending' },
    { id: 'c1', status: 'completed' },
    { id: 'p2', status: 'pending' },
    { id: 'p3', status: 'pending' },
  ];

  const moved = movePendingTaskToTop(list, 'p3');
  assert.deepEqual(
    moved.map((t) => t.id),
    ['d1', 'p3', 'p1', 'c1', 'p2'],
  );

  // Non-pending tasks remain unchanged
  assert.deepEqual(
    movePendingTaskToTop(list, 'd1').map((t) => t.id),
    list.map((t) => t.id),
  );
});

test('movePendingTaskStep swaps a pending task with its previous or next pending neighbor', () => {
  const list = [
    { id: 'd1', status: 'downloading' },
    { id: 'p1', status: 'pending' },
    { id: 'c1', status: 'completed' },
    { id: 'p2', status: 'pending' },
    { id: 'p3', status: 'pending' },
  ];

  assert.deepEqual(
    movePendingTaskStep(list, 'p2', -1).map((t) => t.id),
    ['d1', 'p2', 'c1', 'p1', 'p3'],
  );
  assert.deepEqual(
    movePendingTaskStep(list, 'p1', 1).map((t) => t.id),
    ['d1', 'p2', 'c1', 'p1', 'p3'],
  );
  // Boundary no-ops
  assert.deepEqual(
    movePendingTaskStep(list, 'p1', -1).map((t) => t.id),
    list.map((t) => t.id),
  );
  assert.deepEqual(
    movePendingTaskStep(list, 'p3', 1).map((t) => t.id),
    list.map((t) => t.id),
  );
});
