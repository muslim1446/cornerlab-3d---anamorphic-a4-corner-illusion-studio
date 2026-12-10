# Asset attribution

The room surfaces and lighting in CornerLab 3D use scanned assets from
[Poly Haven](https://polyhaven.com). All Poly Haven assets are released under the
[CC0 1.0 public-domain dedication](https://creativecommons.org/publicdomain/zero/1.0/):
they may be used, modified and redistributed without permission or payment.

Attribution is not required by the licence, but is provided here so the source
of every scan is traceable.

## PBR material scans (2K JPG: diffuse, ARM, OpenGL normal)

| Material | Files | Source |
| --- | --- | --- |
| Painted plaster wall | `public/textures/wall/painted_plaster_wall_*_2k.jpg` | https://polyhaven.com/a/painted_plaster_wall |
| Plastered wall 04 (ceiling) | `public/textures/ceiling/plastered_wall_04_*_2k.jpg` | https://polyhaven.com/a/plastered_wall_04 |
| Wooden floor 01 (oak boards) | `public/textures/floor/wooden_floor_01_*_2k.jpg` | https://polyhaven.com/a/wooden_floor_01 |
| Jogging melange (bedding) | `public/textures/bedding/jogging_melange_*_2k.jpg` | https://polyhaven.com/a/jogging_melange |
| Leather white (headboard, chair) | `public/textures/leather/leather_white_*_2k.jpg` | https://polyhaven.com/a/leather_white |
| Rough linen (throws, accent fabric) | `public/textures/linen/rough_linen_*_2k.jpg` | https://polyhaven.com/a/rough_linen |

## HDR environments

| Environment | File | Source |
| --- | --- | --- |
| Autumn Park (window view / reflection probe) | `public/textures/hdri/autumn_park_2k.hdr` | https://polyhaven.com/a/autumn_park |
| Studio Small 08 (material preview IBL) | `public/textures/hdri/studio_small_08_1k.hdr` | https://polyhaven.com/a/studio_small_08 |

## Characters

| Model | File | Source | Licence |
| --- | --- | --- | --- |
| Teenager (rigged boy, walk + run clips) | `public/assets/avatar/child.glb` | https://grab3d.com/models/characters/teen-character/ | CC0 1.0 |

## Furniture models

Real models stand in for the code-built pieces. Each one is fitted to the
measured footprint in `src/room/roomSpec.ts`, so collision and play anchors hold.
Every model below is CC0 1.0 (public domain), from [Mint](https://mint.gg):

| Model | File | Source |
| --- | --- | --- |
| Double bed with headboard | `public/assets/furniture/double-bed-with-headboard.glb` | https://mint.gg/free-3d-models/double-bed-with-headboard |
| Bedroom wardrobe | `public/assets/furniture/bedroom-wardrobe.glb` | https://mint.gg/free-3d-models/bedroom-wardrobe |
| Office desk chair | `public/assets/furniture/office-desk-chair.glb` | https://mint.gg/free-3d-models/office-desk-chair |
| White sheer curtains | `public/assets/furniture/white-sheer-curtains.glb` | https://mint.gg/free-3d-models/white-sheer-curtains |

## Dressing props

Scanned CC0 models from [Poly Haven](https://polyhaven.com):

| Model | File | Source |
| --- | --- | --- |
| Alarm clock | `public/assets/props/alarm_clock_01/` | https://polyhaven.com/a/alarm_clock_01 |
| Encyclopedia set | `public/assets/props/book_encyclopedia_set_01/` | https://polyhaven.com/a/book_encyclopedia_set_01 |

## Software

- [Three.js](https://threejs.org) — MIT licence. Renderer, PBR materials, post-processing.
- [React](https://react.dev) — MIT licence. UI and state.
- [Vite](https://vite.dev) — MIT licence. Development server and build.
- [Lucide](https://lucide.dev) — ISC licence. Interface icons.
- [jsPDF](https://github.com/parallax/jsPDF) — MIT licence. A4 sheet export.
