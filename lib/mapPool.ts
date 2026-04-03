/**
 * Run async work over `items` with at most `concurrency` tasks in flight.
 * Preserves result order. If any task throws, the overall promise rejects.
 */
export async function mapPool<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>,
  onProgress?: (completed: number, total: number) => void,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  let completed = 0;
  const total = items.length;

  async function worker() {
    while (true) {
      const i = next++;
      if (i >= total) return;
      results[i] = await fn(items[i], i);
      completed++;
      onProgress?.(completed, total);
    }
  }

  const n = Math.min(Math.max(1, concurrency), total);
  await Promise.all(Array.from({ length: n }, () => worker()));
  return results;
}
