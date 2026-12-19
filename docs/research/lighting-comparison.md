# Lighting comparison against period screenshots (2026-12-11)

This compares Octabrix's Classic'08 renders with screenshots of the reference sandbox game from 2007–2009. The
screenshots came from community wiki pages and YouTube thumbnails and frames. They are third-party
images, used only as visual reference: they are not stored in this repo, and nothing was traced or
sampled from them. Our renders come from `client/scripts/screenshot.mjs`, with
`SHOTS='env_|overview|house|ground'`.

## What the period shots show

| Observation | Seen in (by subject) | What we changed |
|---|---|---|
| Lit faces are *brighter* than the paint colour and clip slightly (a red arm reads bright red-pink; the field is a vivid yellow-green) | 2008 baseplate with character; Happy Home sign; Crossroads | Day sun raised from 0.70 to 0.78, sky ambient from 0.52 to 0.60, ground ambient from 0.40 to 0.46. Top faces now land near 1.1× paint |
| Default sky: streaky pink-white clouds on lavender-blue, a bright pale horizon, no visible sun disc | 2008 baseplate; Happy Home sign; Crossroads | A procedural streaky cloud layer (fbm) in the sky shader, with pink-white tops and lavender shade. The sun glow is weaker |
| Baseplates are a bright yellow-green, and from mid-distance the studs read as *light* dots | 2008 baseplate; Happy Home sign | Baseplates back to Grass (75,151,75). Stud tops and chamfers are brighter, and the dark halo is weaker |
| Hard, sharp-edged shadows from towers onto the ground, darkening by a fairly mild factor | 2007 Crossroads tower | Already matched: modulative shadows with ShadowColor (179,179,184) |
| Faint seams between bricks on walls and roofs | Happy Home close-up | First a thin dark edge rim; replaced the same day (on request) by **soft bevels**. These are shader-only: within 0.07 studs of an edge the normal tilts outward up to 45° and that strip is re-lit, so seams read as soft light/dark lines. On by default in Classic'08, toggled from View |
| Changing the sky (a sunset skybox) barely tints the light: the green field stays green | 2007 trailer sunset; Sword Fights on the Heights sunset skybox | The sunset light is much less orange: sun (0.82,0.66,0.50), near-neutral ambient |
| Space and star skies still have normal-brightness lighting on parts | 2007 trailer star sky | Space ambient raised to 0.42/0.30 |
| Overcast: a grey cloud deck with soft light | 2007 trailer overcast skybox; 2009 Explore towers | Overcast now has a 0.95 grey cloud deck |
| 2006 shots have soft blob shadows, not stencil shadows | 2006 Crossroads overview | Noted only. That is the pre-2007 renderer, outside the Classic'08 target |

## Remaining differences (known)

- **Shadow edges near the camera.** In the headless (software) renders, shadow edges right beside
  the camera still show slight stair-stepping. Period stencil shadows were geometrically exact.
- **White tops clip to plain white.** The emboss on white studs mostly disappears. Period shots show
  the same tendency, but a slightly lower sun on white parts may be closer. Not changed yet.
- **Characters.** The period figures are part of the look; our octagonal figure isn't built yet (M2).
- **Real skyboxes.** Period places used painted cube maps; ours is a procedural placeholder until
  Sky Lab exists.
- **Morning and night.** I found no confident period references for these, so they remain our own
  presets.
