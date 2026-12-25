// Timers in a worker are not throttled as hard as on the main thread.
let id = null;
onmessage = ({ data }) => {
  clearInterval(id);
  if (data === 'start') id = setInterval(() => postMessage(0), 25);
};
