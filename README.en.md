[日本語](README.md) | **English**

# WADACHI (轍) — Dune Off-Road

A dune rally game for the browser where the tracks you leave become the terrain. *Wadachi* is Japanese for "wheel rut".

**▶ Play in your browser: https://kumi0708.github.io/dune-physics-lab/?lang=en**

Made for desktop browsers. You need a keyboard or a gamepad. Switch between English and Japanese on the title or pause screen.

[Open the shader renderer](https://kumi0708.github.io/dune-physics-lab/?view=shader&lang=en) / [Open both side by side](https://kumi0708.github.io/dune-physics-lab/?view=split&lang=en)

![Polygon renderer on the left, shader renderer on the right](docs/images/split-en.jpg)

The same drive is drawn in two ways. You can switch between them or put them side by side.

- **Polygon renderer**: builds the scene from 3D models, as most games do. Uses three.js.
- **Shader renderer**: no 3D models and no images. The car, dunes, sky and dust are all drawn from formulas.

| Polygon renderer | Shader renderer |
| --- | --- |
| ![The car in the polygon renderer](docs/images/mesh.jpg) | ![The car in the shader renderer](docs/images/shader.jpg) |

## How to play

![Rally screen: rear-wheel cross-section and road book at bottom left, course map at top right, speedometer at bottom right](docs/images/play-en.jpg)

- **Rally**: visit eight checkpoints in order, for two laps against the clock. The ruts from lap one are still there on lap two.
- **Free drive**: no time limit. Change how the sand behaves in the physics lab (L key).

| Key | Action |
| --- | --- |
| W A S D / arrows | Accelerate, brake (reverse), steer |
| Space | Handbrake |
| Q / E | Lower / raise tyre pressure |
| G / F | Traction control / differential lock |
| C / V | Camera / sand view (compaction, slope, flow) |
| B | Renderer (polygon → shader → side by side) |
| T | Time of day (morning, noon, evening) |
| R | Recover the car (adds 5 seconds in a rally) |
| L / M / Esc | Physics lab / mute / pause |

Gamepads with the standard layout also work (RT accelerate, LT brake, A handbrake, X recover, Y camera).

If you get stuck, do not keep your foot down. Lower the tyre pressure, back out, then climb with some speed.

## Overview

There is only one simulation. Both renderers draw its result, so the car and the ruts stay as they are when you switch.

![The physics result is drawn in five stages by each renderer](docs/images/pipeline-en.svg)

## Sand physics

The dunes cover about 614 m × 614 m and are stored as roughly 9.4 million heights, 20 cm apart. The simulation does not follow single grains. Each point holds three values: ground height S, thickness of flowing sand R, and volume lost to packing C.

![Three ways the sand moves: sink and compact, slide, dig and throw](docs/images/sand-en.svg)

Spinning the car on the spot digs rings like these. The ridges and slides are simulated terrain, not a painted pattern.

| Appearance | Compaction (yellow is firmer) | Slope (brighter is steeper) |
| --- | --- | --- |
| ![Sand dug up by spinning](docs/images/ruts.jpg) | ![Compaction view](docs/images/ruts-compaction.jpg) | ![Slope view](docs/images/ruts-slope.jpg) |

### Sink and compact

Sand withstands more pressure the more it is packed and the deeper it lies below its surroundings.

```math
p_y = \left( p_0 + h\,C + b\,d \right) \cdot s
```

$p_0$ is the strength of loose sand, $C$ the compaction, $d$ the depth below the surroundings, and $s$ the share of support left on a slope. A rut gets firmer with each pass because $C$ remains. Moisture raises $p_0$.

### Slide

Each point is compared with its eight neighbours. Sand starts to slide above 36° and keeps flowing until the slope eases to 31.5°. Because the two angles differ, a slope holds for a while and then gives way at once (a simplified BCRE model). Only 32 × 32 blocks that are moving are computed; quiet areas sleep.

### Dig and throw

A spinning tyre scoops sand out. The thrown clumps keep their volume along a ballistic arc and raise the ground where they land, so the total amount of sand does not change as you drive. Wind slowly fills the ruts.

## Vehicle physics

The body has six degrees of freedom and four independently sprung wheels, computed 300 times a second. Each tyre's contact patch is split into 9 × 3 points. The sand's push and shear are found at each point and added up.

```math
\tau = \left( c + \sigma \tan\varphi \right)\left( 1 - e^{-j/K} \right)
```

$\sigma$ is the normal pressure, $c$ the cohesion, $\varphi$ the friction angle, and $j$ the distance the sand has sheared (the Janosi–Hanamoto equation). More slip gives more force, but only up to a limit. Beyond it, the wheel just digs.

None of the following is a fixed rule such as "go slower on sand". It comes from the forces between tyre and sand:

- Rolling resistance that grows as the car sinks
- Lower tyre pressure spreading the contact patch, so the car sinks less
- Digging in when you keep the throttle down
- Walls of a deep rut pushing on the side of the tyre, which makes it hard to climb out

## How the shader renderer works

A single triangle covers the screen. For each pixel, a ray is marched into the scene to find the colour (ray marching). There is no vertex data, no 3D model and no image file.

![A ray advances by the distance to the nearest surface](docs/images/raymarch-en.svg)

### The car is a distance formula

The car is one formula that returns the distance to its body from any point in space (an SDF). It combines boxes, cylinders and a surface built from a table of cross-sections. Below are slices of the actual formula: orange is inside the car, and the lines are 10 cm apart.

![Slices of the car's distance function: centre of the body on the left, through the wheels on the right](docs/images/sdf.jpg)

The left slice runs through the centre of the body, the right one through the wheels. Paint, race number and lettering are formulas too, not images.

### The dunes are a height formula

Layers of noise from an integer hash form dunes that are gentle on the windward side and steep on the lee side. The same formula also exists in JavaScript so the shape matches the physics, and a test checks the difference. The ripples combine a fine wave with a larger one about 1 m apart, and fade out smoothly at the distance where they become too small to resolve.

### Four stages

| ① Distance pass | ② Main pass |
| --- | --- |
| At 1/8 size, find how far a ray can go without touching the dunes (brighter is nearer) | March on from there for each pixel and draw sand, car and sky |

![Top left: distance pass. Top right: main pass. Bottom left: dust. Bottom right: final image](docs/images/passes.jpg)

| ③ Dust | ④ Final image |
| --- | --- |
| At half resolution, integrate density and light along the ray | Blend with the previous frame to remove noise, then apply motion blur, bloom and colour |

| What | How |
| --- | --- |
| Sky and haze | Atmospheric scattering integrated along the ray |
| Shadows | A second ray toward the sun; how closely it passes the car or a dune sets the darkness |
| Ruts | The amount of sand moved by the physics is added to the dune formula |
| Dust | A set of blobs broken up with noise, integrated along the ray |

Changing the sun's angle changes the sky, haze, shadows and bounced light together.

![From left: morning, noon, evening](docs/images/times.jpg)

### What does not come from formulas

The renderer receives the car's position and orientation, wheel motion, camera, sun direction, target position, dust blob positions, and the amount of sand the physics has moved. That last one is passed as a small data grid covering about 150 m × 150 m around the car. The gauges are HTML, and the sand and car physics are JavaScript.

For speed, the dune formula is solved once on a grid on the GPU at startup, and the rays use that copy for their coarse steps. The internal resolution adjusts itself to the time each frame takes.

### Differences from the polygon renderer

| Ruts, polygon renderer | Ruts, shader renderer |
| --- | --- |
| ![Ruts in the polygon renderer](docs/images/ruts.jpg) | ![Ruts in the shader renderer](docs/images/ruts-shader.jpg) |

- Flying grains and checkpoint flags are not drawn. A pillar of light marks the target instead.
- The sand view (V key) is available only in the polygon renderer.
- Fine details of the car are simplified.

It needs WebGL 2 with floating-point rendering. Without it, the game falls back to the polygon renderer.

## How the polygon renderer works

| What | How |
| --- | --- |
| Terrain | A quadtree mesh that gets finer near the camera (CDLOD). It reads the physics heights directly, and only changed blocks are sent to the GPU |
| Tyre marks | Tread relief stamped at 1.25 cm resolution over about 51 m around the car |
| Sand texture | Ripples and grain are synthesised at startup with Fourier transforms; no external images |
| Light | A computed scattering sky lights the sand, car and dust consistently |
| Finish | Ambient occlusion, airborne dust, motion blur, bloom and filmic colour (ACES) |

## Comparing the renderers

Switch with the buttons on the title screen or the B key. In side-by-side mode, drag the centre line to move the boundary. You can also open a mode directly by URL.

| End of URL | View |
| --- | --- |
| none | Polygon renderer |
| `?view=shader` | Shader renderer |
| `?view=split` | Side by side |

Add `?lang=en` or `?lang=ja` to choose the language (use `?view=shader&lang=en` for both). Otherwise the game uses your last choice, then your browser's language.

## Run it locally

```bash
npm install
npm run dev
```

Open the URL it prints. `npm test` runs the tests, and `npm run build` creates the files to publish in `dist/`. Pushing to `main` publishes to GitHub Pages once the tests and build pass.

## Layout

| Path | Contents |
| --- | --- |
| `src/sand/` | Dune generation, sand simulation, thrown sand |
| `src/vehicle/` | Vehicle physics |
| `src/render/` | Polygon renderer: sky and light, sand, car, dust, screen effects |
| `src/shader/` | Shader renderer: formulas and passes |
| `src/game/` | Course, race logic, gauges, input, sound, on-screen text in both languages (`i18n.js`) |
| `test/` | Tests for the physics, the dune formula and the on-screen text |

## License

Released under the [MIT License](LICENSE). You may use, modify and redistribute the code, text and images free of charge, including commercially.

- **Condition**: include the copyright and permission notice from `LICENSE` in copies or substantial portions.
- **Warranty**: none. The author is not liable for problems arising from its use.

Third-party work, such as three.js and the Barlow Condensed typeface, stays under its own license. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the list and full texts.
