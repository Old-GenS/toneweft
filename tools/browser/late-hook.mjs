// Page code that records how far ahead every note is booked, in `window.__late`: n (notes), late (booked
// in the past) and min (the smallest lead, in seconds). Shared by the late and stall checks.
export const LATE_HOOK = `(() => {
  window.__late = { n: 0, late: 0, min: 1 };
  // AudioBufferSourceNode has its own start(), so hook it too, or buffer playback (strings,
  // noise) goes unchecked. A bare start() (looped beds that fade in from silence) is not a note.
  for (const proto of [AudioScheduledSourceNode.prototype, AudioBufferSourceNode.prototype]) {
    const start = proto.start;
    proto.start = function (when, ...rest) {
      if (when !== undefined) {
        const lead = when - this.context.currentTime;
        const s = window.__late; s.n++; if (lead < 0) s.late++; if (lead < s.min) s.min = lead;
      }
      return start.call(this, when, ...rest);
    };
  }
})()`;
