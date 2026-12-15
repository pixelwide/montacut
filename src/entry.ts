if (import.meta.env.MODE === 'toss') {
  const { start } = await import('./platform/toss');
  start();
} else if (import.meta.env.MODE === 'native') {
  const { start } = await import('./platform/native');
  start();
} else {
  const { start } = await import('./platform/web');
  start();
}
