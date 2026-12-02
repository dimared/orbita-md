// Runs in an opaque sandbox. Only the parent can hand this frame a rendering port.
window.addEventListener('message', function connect(event) {
  if (event.source !== parent || !event.ports[0]) return;
  window.removeEventListener('message', connect);
  const channel = event.ports[0];
  let pending = Promise.resolve();
  channel.onmessage = ({data, ports}) => {
    const reply = ports[0];
    pending = pending.then(async () => {
      try {
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          suppressErrorRendering: true,
          htmlLabels: false,
          theme: data.dark ? 'dark' : 'default',
        });
        const {svg} = await mermaid.render('orbita-diagram', data.source);
        const image = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;
        reply.postMessage({svg, width: image.viewBox?.baseVal.width});
      } catch (error) {
        reply.postMessage({error: String(error.message || error)});
      } finally {
        reply.close();
      }
    });
  };
  channel.postMessage('ready');
});
