# Monitor stage

`monitor-stage.jpg` is a reusable background for `monitor-v1`, generated with the
built-in image-generation tool from the owner's supplied UZStock reference frame.
It is resized to the 1080 × 1920 compositor canvas. Website footage, brand marks,
headlines and captions are composited locally; no image service is called per video.

Prompt: Preserve the reference's front-facing photoreal black monitor, stand,
desk, gray wall lighting and dark vignette. Remove the headline and logos. Leave
an empty dark-green display, straight and front-facing, with the same monitor
geometry. No text, symbols or people. Vertical 9:16 composition.

## Music

`monitor-music.flac` comes from the owner's supplied
`uzstock_promo_monitor_voice_Iapetus.mp4` (SHA256
`de3fb54d50f467bcf907086a8b8844c0d5ac1404e18db272cd9d992852a82437`).
The excerpt from 13.5 to 24.0 seconds has no narration in the reference transcript.
A 0.5-second crossfade joins its ends into a ten-second stereo loop, saved as
48 kHz PCM16 FLAC. This is a recovered excerpt, not the original separate music stem.

The renderer loops this track across the complete video, targets -25 LUFS before
ducking it under speech, and fades it out during the final second. It preserves
the narration level and video stream. A missing track fails the render rather
than silently exporting a video without music.
