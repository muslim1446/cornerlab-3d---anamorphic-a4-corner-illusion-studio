# CornerLab 3D — Anamorphic A4 Corner Illusion Studio

CornerLab 3D is a browser-based spatial studio for designing, inspecting, and
printing a calibrated anamorphic corner illusion, wrapped inside a playable
photoreal bedroom.

The scene is a real-time WebGL 2 engine built with **React + Vite + Three.js**:
scanned CC0 PBR surfaces, HDRI lighting, ACES filmic tone mapping, physical
fabric sheen, soft shadows, GTAO and bloom. It is not a 2D mock-up.

> **Unity note**
> The original target was a Unity build, but the Unity Editor/Hub is not
> installed in this environment. This deliverable is therefore the equivalent
> real-time 3D experience running in the browser at 60 fps on hardware WebGL.
> There is no `.unitypackage`, APK, or standalone player. The calibration and
> projection code is engine-agnostic and can be reused directly in a Unity
> hand-off (see `src/engine/rayProjector.ts`).

## The playable bedroom

The measured reference room is **4.6 × 4.2 × 2.75 m** — sky-blue walls, white
tray ceiling and cornice, oak plank floor, upholstered bed with channel
headboard, desk and cabinets, bookshelf, paneled door, wardrobe, and a black
office chair.

Play mode starts behind a **1.45 m third-person child** with an articulated
skeleton (walk, idle, jump, seated and lying poses). The child can:

- walk around the room with the left stick,
- spin the follow camera 360° with the right stick or by dragging,
- jump,
- sit on the office chair or the edge of the bed,
- lie on the bed and **lose consciousness** — the view fades to black, a
  “Lights out…” overlay appears, and **Wake up** restores the pre-sleep spot.

The character is a rigged glTF boy model (`public/assets/avatar/child.glb`,
CC0 from Grab3D). It has a 24-bone humanoid skeleton and in-place walk and run
clips. The player controller still owns the root transform and the sit, lie and
sleep blends, and the avatar class poses the bones for each state.

The bed, wardrobe, office chair and window sheers are real CC0 GLB models
(`public/assets/furniture/`), fitted to the measured footprints. Scanned Poly
Haven props dress the nightstand and the bookcase. The desk, wall cabinets,
nightstand and bookcase stay code-built, because they are fitted to the walls
and to the play anchors. See [ATTRIBUTION.md](./ATTRIBUTION.md).

## Controls

| Input | Action |
| --- | --- |
| Left joystick / `WASD` | Walk (camera-relative) |
| Right joystick / drag / arrow keys | Orbit the follow camera 360° |
| Mouse wheel | Zoom the follow camera |
| **Jump** / `Space` | Jump |
| **Sit chair** / **Sit bed** / `E` | Sit, or stand back up |
| **Sleep** / `F` | Lie on the bed, fade out, lose consciousness |
| **Wake up** / `Esc` | Wake and return to the pre-sleep spot |

**Play** is the primary mode. The camera strip above the canvas
(**Sweet Spot**, **Room View**, **Corner Seam**, **Angled View**) switches to
Inspect mode and glides to the exact calibrated pose for that preset. In
Inspect mode the same joysticks orbit the calibrated interior rig and the avatar
is hidden. Click **Play** to return to the child.

## Preserved calibration

The projection math is intentionally untouched:

- Eye: `(137.8858, -130, 137.8858)` cm
- Virtual cube centre: `(27, -72.365, 27)` cm
- Half-size: `19 cm`
- Panels: `412 × 756 mm`, `142 mm` below the ceiling
- Room datum: corner top `(0, 0, 0)`, floor `y = -2.75 m`
- Left illusion wall `x = 0`, right illusion wall `z = 0`

Do not adjust `src/engine/rayProjector.ts`, the A4 tiling engine, or the
calibrated preset poses when changing the room art. Play mode uses a separate
camera rig and cannot alter the sweet spot.

## Run locally

Prerequisites: a recent Node.js (or Bun) and a hardware-accelerated WebGL 2
browser (Chrome, Edge, Firefox, Safari).

```bash
bun install
bun run dev
```

Open `http://localhost:3000`. No API key or `.env` values are required for the
simulator, print export, or play mode.

```bash
bun run lint    # TypeScript check
bun run build   # production bundle in dist/
```

## Project map

```
src/
  engine/           calibrated projection, A4 tiling, optics, PDF renderer
  room/
    RoomBuilder.ts      room, furniture, PBR lighting
    textureLibrary.ts   scanned material setup and derived fabric maps
    roomSpec.ts         measured room, collision volumes, play anchors
    roomCamera.ts       exact inspector poses + shared camera sweep
    playerController.ts third-person movement, sit/sleep state machine
    childAvatar.ts      loads the rigged boy GLB, drives walk/sit/lie poses
    realFurniture.ts    loads the real GLB furniture and hides the old pieces
    realProps.ts        loads the scanned props (clock, encyclopedia set)
  components/
    CornerRoomCanvas.tsx Three.js runtime, joysticks, actions, fade overlay
    ControlPanel.tsx      illusion configuration
    TileSheetsView.tsx    printable A4 sheets
    OpticalAnalysisView.tsx
    InstallGuideView.tsx
    AssemblyVideoPlayer.tsx
public/textures/      Poly Haven CC0 scans + HDRIs
```

## Assets and licence

All scanned materials and HDRIs are **Poly Haven CC0**. The boy avatar is
**Grab3D CC0**. See [ATTRIBUTION.md](./ATTRIBUTION.md) for the full source list.
Software licences are listed there too.

If the room is viewed through software WebGL, shadows and post-processing are
disabled automatically; use a hardware-accelerated browser for the intended
visuals. When a wall forces the follow camera right up against the child, the
avatar hides automatically instead of clipping through the camera.
