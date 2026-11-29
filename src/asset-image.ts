import {privateFetch} from './browser-access';

export function loadAssetImage(image: HTMLImageElement, url: string) {
  if (!url.startsWith('/api/assets?')) {
    if (url) image.src = url; else image.removeAttribute('src');
    return () => {};
  }
  const controller = new AbortController();
  let objectUrl = '';
  image.removeAttribute('src');
  void (async () => {
    const result = await privateFetch(url, {signal: controller.signal});
    if (!result.ok) return;
    const blob = await result.blob();
    if (controller.signal.aborted) return;
    objectUrl = URL.createObjectURL(blob);
    image.src = objectUrl;
  })().catch(() => { /* Keep the alternative text available. */ });
  return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
}
