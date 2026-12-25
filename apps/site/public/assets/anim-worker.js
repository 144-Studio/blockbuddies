// v1.6: makes the kit's animated files off the main thread (anim-kit.js), so a page never stalls while a GIF or WebP is
// encoded. { id, hash, file } → { id, bytes } or { id, error }.
//   file: an animated name (pad-thinking-128.gif …) or still:<variant>-<mode>-<size>.png, the loop's frame 0 (= the
//   still) as a PNG, for the preview's reduced-motion source.
//   v1.6.1: slack:pad-speaking-128.gif, the Slack-safe speaking GIF (≤50 frames; = /r/1.9.1 for a prebuilt hash).
//   Not cached by prefix collisions: the key carries the slack: prefix.
import { animBytes } from './anim-kit.js';
import { frameOptions, draw } from '../vendor/anim.js';
import { Raster } from '../vendor/raster.js';
import { encodePNG } from '../vendor/encode.js';
import { genome } from '../vendor/genome.js';
import { slackGIF, FILE as SLACK_FILE } from '../vendor/anim-slack.js';

self.onmessage = ({ data: { id, hash, file } }) => {
  try {
    let bytes;
    const still = /^still:(pad|tile)-([a-z-]+)-(\d+)\.png$/.exec(file);
    if (file === `slack:${SLACK_FILE}`) bytes = slackGIF(genome(hash));
    else if (still) {
      const [, variant, mode, px] = still, g = genome(hash), c = new Raster(+px, +px);
      draw(c, g, frameOptions(mode, 0, +px, variant, 25), mode);
      bytes = encodePNG(c.rgba(), +px, +px);
    } else bytes = animBytes(hash, file);
    self.postMessage({ id, bytes }, [bytes.buffer]);
  } catch (e) { self.postMessage({ id, error: String((e && e.message) || e) }); }
};
