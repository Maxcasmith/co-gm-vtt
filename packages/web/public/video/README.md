# World drawn — part 1

A silent 20-second illustrated opening: blue pigment blooms, a snowy mountain is
inked and coloured, then distant ridges, hills, a river, trees and a settlement
appear. The last two seconds return to parchment for the next loop.

The base colour is #f1dfbe, matching --parchment. Paper grain and the vignette are
also layered over the film by Home.css. Home uses a fixed, viewport-filling video
with object-fit: cover. The prompt and navigation remain interactive above it.
Reduced-motion visitors get a still; the background has a play/pause control.

Open /video/preview.html on the existing web dev server to view the film alone.
Regenerate from the repository root with:

    node packages/web/scripts/render-world-intro.mjs

Requires the workspace's sharp installation and ffmpeg on PATH. The renderer
writes intermediate JPEG frames under /tmp and encodes H.264 with no audio track.
