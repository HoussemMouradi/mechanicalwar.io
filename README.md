# mechanical war.io

A Counter-Strike-style multiplayer office shooter that runs directly in the browser and deploys as a static GitHub Pages site. AUTO vs DJB, one office, first team to 30 eliminations.

## Demolition district

The fight now extends through the office gates into a 152 × 112 m industrial yard. Look for gold markers on the radar: a hatchback in the west garage and a bulldozer, loader and car outside each end of the office. Approach on foot with empty hands, then press **E** to enter or exit. Drive with **WASD** or arrows, brake with **Space**, hold **LMB** to lift the tool. On touch use **USE**, the stick, **JUMP** and **FIRE**.

Shoot, ram or blast through cover. Blast pressure breaks furniture nearby and throws loose items farther out. Press **M** to throw a Molotov. Red radar squares mark fuel cylinders: leave room for the secondary blast. Broken structures and furniture return after 120 seconds of match simulation; occupied locations wait until clear. The ground and perimeter remain solid. The host runs damage, vehicle movement, fire and repairs; fragments and character breakup are local visuals.

### Raptors in the yard

![A crested raptor beside the freight containers outside the office](docs/yard-raptors.jpg)

*Staged in the game on High with the HUD hidden.*

Six raptors patrol the yard in solo practice, online and on LAN. Both departments are fair game. Amber arrows on the radar show which way they face. A ring means one has picked a target. Aim at a raptor to see its health.

- Gunfire and blasts outside draw nearby raptors. Break line of sight and move away from your last known position.
- Watch the jaw and listen for a snarl. Step sideways as it lunges or duck back inside the office. A committed bite can miss.
- Aim for the head, throw a chair, set a fire or ram one at speed. A stopped vehicle can take bite damage.
- A raptor kill appears in the feed. A death to a raptor counts as a death. Neither awards team points. Downed raptors return after 30 seconds if a safe spot is available.

### Driving, blasts and movement

![An RPG shatters a concrete barricade and spins a hatchback into the road](docs/blast-physics.jpg)

*Staged in the yard on High with the HUD hidden.*

- **Slide around a corner.** Turn at speed, tap **Space** to lock the hatchback’s rear wheels, then release to recover grip. Hard slides leave tire marks. The loader steers from the rear. Steer a stopped bulldozer to pivot on its tracks.
- **Make a second impact.** Fire an RPG near one end of a parked car to swing it into an opponent. You earn the runover point. A centered blast pushes it straight and a heavier machine moves less.
- **Use cover.** Crouch behind low concrete. A wall can shield you from the hit that destroys it. Glass and wood absorb only part of the pressure. Blasts carry your momentum through a jump and can knock a live grenade back without resetting its fuse.
- **Bank a throw.** Steel returns a harder bounce than wood. Chairs roll, heavy desks skid to a stop and spinning discs glide. Loose objects can tip off a narrow ledge.

### Ramming and crushing

![A bulldozer buckles the lower container under a loaded stack](docs/freight-impact.jpg)

*Staged in the yard with the HUD hidden.*

- **Breach cover.** Shots and collisions dent freight containers from the struck side. Watch the radar footprint shrink. Collapse the bottom container to bring down the one above it. The falling stack stops the blade until the steel folds flat. The folded steel stays on the ground until repairs.
- **Clear a path.** A slow nudge can tip a chair or slide a desk. A hard hit separates the seat, back and base or tears the worktop off its legs. Loose equipment flies in the direction of the strike.
- **Run down opponents.** Aim the nose or rear of a moving vehicle at an opponent. Direct impacts deal more damage than glancing blows. Survivors get knocked back. A lethal hit earns the driver a kill and a team point, including the winning point. Teammates are protected.

### How cover breaks

| Concrete barrier | Steel siding |
| --- | --- |
| ![Concrete fractures into rough chunks that retain the painted stripes](docs/concrete-fracture.jpg) | ![A warehouse sheet folds along the struck area and falls](docs/steel-buckle.jpg) |

*Staged impacts in the yard with the HUD hidden.*

- **Concrete** chips and cracks where you hit it. Harder blows break it into more pieces near the strike. Heavy chunks tumble a shorter distance, and broken edges stay on the adjoining wall.
- **Steel** dents before it gives way. A failed panel folds and slides as a connected sheet. Striking a freight container high or low changes where it creases.
- **Wooden crates** split along the grain into lighter boards with staggered ends.

Cracks and dents are shared with players joining the match. Concrete and siding still block movement and shots until they break. Fragments are local effects and cannot deal damage.

### Vehicle damage

![The hatchback's hood buckles as its windshield, lights and grille break away](docs/vehicle-crash.jpg)

*Staged impact in the yard with the HUD hidden.*

Glance off a wall and you may get away with a dent. Hit it head-on and the hood folds, the windshield shatters and the grille, lights and bumper can fly off. Side hits can knock off mirrors. A hard enough crash can bend a bulldozer blade or snap teeth off a loader bucket.

The host tracks each side separately. Repeated hits deepen a dent, and the lighter vehicle takes more of the hit in a collision. Everyone sees the same damage, including players who join later. Wrecks keep their damage until a replacement arrives.

## Overdrive

![Skylit atrium, showroom and 206 Plus in the first-person view](docs/overdrive.jpg)

*Staged in the game with the HUD hidden. The same [hatchback](docs/garage.jpg) sits in the AUTO garage.*

The **206 Plus** is the gold and cyan pickup in the middle of the atrium.
Follow the diamond on the radar to the illuminated counter. Press **E** or tap
**USE**. The first shot launches a miniature Peugeot 206+ that grows in flight.
Reload for one more car. Each crash kicks nearby loose objects across the room.

The host simulates flight, checks cover and awards damage. At 240 maximum damage
and a 9 m radius, the 206 Plus has the strongest area effect in the game.
Teammates are immune and self-damage is reduced to a quarter. Using both cars,
dropping or exchanging the launcher, dying or leaving starts a 45-second restock
timer. It returns only to the central counter. The lobby model is a preview.

Each side counter carries an RPG, a frag grenade and a smoke grenade. Reception
also has an RPG. The 206 Plus replaces the central AK-47 pickup. The two outer
AK-47 pickups remain.

## Play

1. Type a callsign, pick a department (**AUTO** or **DJB**) and an operative.
2. Press **PLAY**. There is exactly one room: the first player in becomes the host, everyone else walks straight in.

**RH** (Ressources Humaines) is listed too. It is not a playable department. Try it anyway.

### Checking multiplayer

Refresh all tabs after an update. With two people in the same public match the
badges below the radar read **V11 · HOST · 2/16** and **V11 · ONLINE · 2/16**.
Press **Tab** to check both callsigns. **OFFLINE · SOLO** means local practice.
If the connection fails, choose **Retry** to try again or **Practice alone**
to play solo. A guest only shows ONLINE after receiving the host's match state.

### Playing together on a trusted LAN

Use this option if the office network blocks WebRTC or PeerJS. It runs a
separate match, so everyone needs the LAN link, including the first player.

1. On one PC with Node.js 22 or newer, run `play-lan.cmd` on Windows.
   On other systems run `npm ci --omit=dev --ignore-scripts` followed by
   `node scripts/serve.cjs --lan`. The first install needs internet access.
2. Copy the printed network URL, including the entire `#lan=` fragment.
   Open it on every device on the same network. The 127.0.0.1 link works
   only on the PC running the launcher.
3. Press **Play**. The first browser hosts and the other players join it.
   Keep the launcher open. If the host browser leaves, the remaining
   browsers elect a replacement. Stop the launcher with Ctrl+C.

The launcher uses HTTP and WebSockets on TCP port 4173. Use it on a trusted
network with device-to-device connectivity. Keep the link within the group
and avoid forwarding the port to the internet. Restarting the launcher
generates a fresh link. Normal `npm start` still listens only on loopback.

### Operative preview

![The Office character selector with the IT Guy and 206 Plus](docs/operative-preview.jpg)

Drag the operative to turn them, or focus the preview and use the arrow keys.
**Home** resets the view. Use the arrows next to **Preview** to browse all eleven
weapon models. Preview choices stay in the menu. Everyone still starts with
the pistol and knife.

### Operatives

| Operative | Look |
| --- | --- |
| The Manager | Bald, glasses, tie, synergy |
| Vape Guy | Backwards cap, stubble, vape pen (clouds included) |
| The Intern | Messy hair, backpack, lanyard |
| IT Guy | Ponytail, beard, headset, shorts |
| Sales Bro | Slick hair, sunglasses, gold watch |
| Coffee Lady | Bun, earrings, coffee on the vest |

### Controls

| Key | Action |
| --- | --- |
| WASD / ZQSD | Move (layout-independent) |
| Shift | Walk (silent footsteps) |
| Ctrl / C | Crouch; crouch mid-jump to tuck your legs and land on desks |
| Space | Jump on foot, brake in a vehicle |
| Mouse | Aim / fire, right-click scopes the AWP |
| E | Pick up weapons, armor, helmets or supplies; grab an office prop |
| H / B | Use first aid (or bandage) / energy drink; press again to cancel |
| F / X / M | Throw a frag / smoke grenade / Molotov |
| LMB with a prop | Hold to charge, release to throw it at someone |
| R / G / V | Reload / drop / emote |
| 1-4, wheel | Primary, pistol, knife, held prop |
| Tab | Scoreboard |
| Esc | Pause and settings |

Touch devices get a floating move stick, drag-to-look and FIRE / JUMP / DUCK / R / USE / SWAP / SCOPE buttons, plus HEAL / BOOST / FRAG / SMOKE with inventory counts.

### Weapons and props

Knife (backstabs kill), Glock-18, MP5, UMP-45, Nova, AK-47, M4A4, SCAR-L, AWP, RPG-7 and 206 Plus, each with its own damage, head multiplier, spray recoil, spread, reload, move speed and procedural sound. Floor weapons are spread through the office (AWP in the CEO office, M4 in the server room, RPG at reception...).

### Throwing office equipment

![Holding a reflective 206 Plus disc at the workstations](docs/disc.jpg)

Look at a **disc**, **office chair**, **potted plant** or **workstation** and press **E** or tap **USE**. Aim at an exposed part of the desk to grab it. Aim directly at the CD or another small item to pick it up separately. Try the café for an extra CD.

Tap the left mouse button or **FIRE** for a short toss. Hold to build power and release to throw. Press **G** or tap **USE** to put an object down. Discs spin and glide. You move more slowly with heavy furniture.

All 32 open-plan desks move individually. Loose items fall when you lift a desk, and it becomes cover again wherever it lands. Lamps and drawer units move with the desk. Dividers and built-in counters stay fixed.

| Office chair | Floor plant |
| --- | --- |
| ![Carrying a chair by the armrests](docs/chair.jpg) | ![Carrying a tall plant](docs/plant.jpg) |
| **Workstation** | **Mid-throw** |
| ![Lifting a workstation](docs/desk.jpg) | ![The desk in flight](docs/throw.jpg) |

You can also carry and throw keyboards, mugs, staplers, phones, laptops, monitors, extinguishers, bins and printers.

## Tactical survival update

![Office update with SCAR-L, armor and supplies](docs/tactical-office.png)

Scavenged equipment in offline practice, captured before the atrium redesign.

The office keeps its AUTO vs DJB team-deathmatch format. Both spawn areas have basic supplies; better combat vests sit in the contested office. Look at a floor item and press **E**. Items restock after 30–55 seconds, depending on type. Everyone respawns with 100 HP, a pistol and a knife; armor and supplies must be scavenged again.

| Item | Effect |
| --- | --- |
| Patrol vest | Absorbs 30% of body damage; 100 durability |
| Combat vest | Absorbs 40% of body damage; 150 durability |
| Ballistic helmet | Absorbs 50% of head damage; 80 durability |
| Bandages | Pack of 3; each heals 20 HP after a 3-second use, up to 75 HP |
| First aid kit | 5-second use restores health to 75 HP |
| Energy drink | 3-second use adds 40 boost; boost drains by 1 per second and gradually heals up to 100 HP |
| Frag grenade | 3-second fuse, bouncing trajectory, 7 m blast radius; walls block damage, teammates are immune, self-damage is reduced |
| Smoke grenade | 2-second fuse, 4.5 m cloud radius lasting 16 seconds; conceals player models and labels, bullets still pass through |

Armor loses durability by the damage it absorbs; knives bypass armor. First aid and bandages cannot heal above 75 HP. Boost heals 1 HP per second, rising to 1.5 HP per second above 60 boost. Carry limits: 8 bandages, 3 first-aid kits, 4 energy drinks, 3 frags and 3 smoke grenades. Moving more than 0.6 m from the use position, taking damage, firing or throwing cancels medical/boost use without consuming the item. **H** prefers first aid when available. **G** remains weapon/prop drop.

The v11 room synchronizes raptor encounters, demolition, driving, fires, throw orientation and blast impulses. Everyone joining a match should refresh to the same build. Host migration resets the pack, destruction, vehicles, fire, survival items, cars in flight and the 206 Plus to a fresh match state.

## Character and office graphics

![In-game office, AUTO and DJB operatives and first-person gloves](docs/office-match.jpg)

*High preset with the HUD hidden. Three character rigs were staged in offline practice.*

Skylights cast the truss pattern across the main floor. The side rooms retain
their lower ceilings. Look for overhead inspection lights in the garage, oak
baffles in the lounge and planted walls above the workstations. Desks have
articulated lamps, cable runs, computer cases, mouse pads, paperwork and filing drawers. The [café](docs/cafe.jpg) has a timber canopy and pendant lights. The server room has rack indicators and overhead cable trays. Remote players
wear their scavenged helmets and armor while those items have durability.

![Workstation furniture and equipment](docs/workstations.jpg)

The six operatives have sculpted faces, painted features, individual hair and
accessories, woven uniforms, team patches, gloves and boots. Rigs share geometry
but keep independent joints and held objects. The head pivot remains at its
original height for hit testing. Faces have fixed expressions.

All eleven weapon models use original surface finishes, contour details and markings.
The first-person pose uses a damped spring for kick and recovery. Separate meshes
animate the exchange, with a second hand following the movement and synchronized
sound cues. Other players see the exchange and a brief firing reaction too.

![First-person exchange animation halfway through a reload](docs/reload.jpg)

![The support glove tracks the RPG reload model](docs/launcher.jpg)

The view model adjusts the sleeve between the moving wrist and an off-screen elbow after each animation update. The RPG hand follows the rotating replacement during the reload. The disc, desk plant and floor plant have dedicated glove poses. Medium
and higher presets render a separate shadow map for the hands and held model.
The office adds daylight through the blinds, team wayfinding, engineering displays and a garage car built from the same model as the 206 Plus. Repeated furniture uses
instanced rendering and simpler models in the distance. Contact shadows move with the furniture and disappear from the floor when it's picked up.

The lobby uses two local images rendered from these assets. `assets/office.jpg`
shows the map and `assets/portraits.webp` contains the six neutral portraits in
character order, three across and two down. The large model is rendered live.

### Creature art and sound

The raptor mesh, skeleton and animations are original. The raptors use four [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) assets from OpenGameArt.

- [Reptile Skin](https://opengameart.org/content/reptile-skin) by RooMan93, a seamless bearded dragon photograph converted to WebP.
- [Small Dino Raspy Calls](https://opengameart.org/content/small-dino-raspy-calls) by CaveboyTup.
- [CC0 Deep Monster Roar](https://opengameart.org/content/cc0-deep-monster-roar) by trazzz123.
- [Monster Sound Effects Pack](https://opengameart.org/content/monster-sound-effects-pack) by Ogrebane.

The alert, bite wind-up and death calls mix trimmed, pitch-shifted and equalized samples from these sound effects, normalized and encoded as mono MP3s.

## Rendering settings

The office now uses physical surface detail instead of deriving relief from paint color:
carpet fibers and seams, wood pores, concrete aggregate and joints, recessed ceramic
grout, and brushed metal. Normal/roughness maps are deterministic, generated once,
shared across materials, and require no texture downloads. Ceramic checker colors
no longer incorrectly change the height of the tiles.

High and Ultra add subtle screen-space ambient occlusion around desk legs, frames
and room corners. Glass, smoke and floor decals are excluded from the depth pass;
first-person hands/weapons and the HUD are drawn after AO and bloom to stay crisp.
Beyond ten meters, most pickups use a single mesh with baked vertex colors.
The reflective center aisle projects the skylight grid onto its surface, so it
does not require another camera. It does not reflect passing characters.
A small generated office reflection environment adds cool window bands and warm
ceiling-strip highlights on metal, glass and weapons. It is baked once at startup.

- Low: all material upgrades, baked contact shadows, no dynamic shadows/postprocessing
- Medium: materials and dynamic shadows, native antialiasing, no AO/postprocessing
- High: half-resolution 16-sample AO, restrained HDR bloom, up to 8x anisotropy
- Ultra: 32-sample AO at 75% resolution, up to 16x anisotropy; AO width/height capped at 1600

Physical render pixels are capped per preset (1.6/2.4/3.6/6 megapixels), including
on resize, to avoid unexpectedly large retina/4K buffers. Composer targets use the
same resolution as the drawing buffer; DPR is no longer applied twice to effect
passes at startup. GPUs without WebGL2/float color-buffer support fall back to the
direct renderer rather than attempting the HDR/AO pipeline. Quality changes still
apply on the next match.

## Architecture

The game loads Three.js 0.160 and [cannon-es 0.20.0](https://github.com/pmndrs/cannon-es) through an ES module import map and ships a local copy of PeerJS 1.5.4. See the [cannon-es](vendor/cannon-es-LICENSE.txt) and [PeerJS](vendor/peerjs-LICENSE.txt) MIT licenses.

- `src/driving.js` integrates steering, tire grip, planar motion and yaw. Off-center hits transfer both linear and angular momentum. Vehicles can skid and spin but stay upright. `src/tire-marks.js` batches local skid marks and contact shadows.
- `src/movement.js` sweeps an upright cylinder through cover and vehicle hulls. Player steering, landing and wall feedback run locally.
- `src/pressure.js` samples cover at detonation. The host resolves damage, points and impulses. Local debris uses the same falloff without sending fragments over the network.
- `src/demolition.js` tracks damage, support, dents and repairs. `src/crumple.js` folds the textured shells. Players and shots use the same reduced cover boxes.
- `src/crash.js` deforms the models in `src/fleet.js` from four impact levels per vehicle. The driving and shooting collision boxes stay fixed. Loose parts and glass are local effects.
- `src/fracture.js` clips impact-centred Voronoi cells for concrete, splits timber and bends steel. Cannon-es uses an irregular prism per chunk and a convex hull per folded sheet.
- `src/rubble.js` runs up to 36 nearby rigid fragments at a fixed 60 Hz with cannon-es. The fragments interact with the floor, nearby cover and one another. They are cosmetic and expire after 9–12 seconds.

- `src/main.js` wires the menu, loading, pause and settings overlays.
- `src/menu.js` renders the menu, the 3D character preview and the RH gag.
- `src/game.js` handles rendering, input, movement, combat, the viewmodel, network apply and the HUD loop.
- `src/touch.js` implements the mobile controls.
- `src/host.js` is the host-authoritative match state: validation, damage, pickups, prop physics, scoring and snapshots.
- `src/net.js` manages the single fixed room: host election, guest connections, retries and host migration.
- `src/lan.js` and `scripts/lan.cjs` route the same game messages over LAN WebSockets when launched with `--lan`.
- `src/world.js` builds the office map (desks, colliders you can stand on, lighting, radar data). It uses `src/textures.js` for procedural canvas textures and materials, and `src/geometry.js` for static batching helpers.
- `src/studio.js` builds the workstations, disc art, plant textures and room details.
- `src/atrium.js` builds the skylight and planted walls, and calculates aisle reflections and first-person daylight.
- `src/motors.js` models the hatchback and showroom branding. All models and surface artwork are generated locally with Three.js and Canvas.
- `src/motion.js` computes recoil and first- and third-person poses.
- `src/weapons.js` and `src/gloves.js` build weapons and first-person arms.
- `src/characters.js` and `src/heads.js` build the character rigs, clothing and faces.
- `src/props.js` builds and instances throwable props. `src/prop-physics.js` simulates tumbling and settling. `src/contacts.js` sweeps both props and grenades against the map and oriented vehicle hulls.
- `src/graphics.js` owns the office reflection stage, quality-scaled AO and render pixel budgets.
- `src/hunters.js` runs patrols, navigation and bites on the host. `src/wildlife.js` interpolates animal poses and uses the same aiming volumes as the host. `src/raptor.js` builds and animates each skinned mesh.
- `src/fx.js` and `src/audio.js` provide effects, synthesized sound and positional creature calls.
- `src/survival.js` defines supply balance, spawn locations, grenade physics and cover intersection. `src/supplies.js` builds loot models and bounded tactical smoke.
- `src/hud.js` draws the CS-style HUD: radar, kill feed, scoreboard and damage indicators.
- `src/config.js` holds teams, characters, weapons, props, quality presets and saved settings.

If the host leaves, the remaining players reconnect and one of them takes over as host automatically. A failed network connection offers a retry or solo practice. An absent PeerJS runtime still allows offline practice.

## Local development

```bash
npm ci
npx playwright install chromium
npm test
npm start
```

`npm test` runs module syntax checks, host-authority tests and Playwright gameplay tests against a mocked PeerJS broker and a real loopback LAN server in separate browser contexts. Coverage includes existing movement/props/multiplayer, armor, healing/boost, grenade physics and cover, smoke lifetime, late joins and the 206 Plus pickup, flight, impacts and restocking. Animation tests check both wrists throughout the RPG reload, cancellation and recoil recovery at different frame rates. Pickup tests cover quick taps, charging, drops near walls, equipment falling from desks and another player joining mid-throw. Browser tests use pinned local copies of Three.js and cannon-es, so CDN outages do not affect the results. Production still uses the static import map. Graphics regressions additionally cover all
four presets, high-DPI resize, scope/FOV projection, smoke/transparency preservation,
mobile controls, material-map caching, and render budgets. The pull-request workflow
runs assets/authority, physics, wildlife, gameplay and graphics in parallel and retains `game-test-results-*` for seven days, including matched-camera
before/after office and kitchen screenshots when a PR base commit is available.
Screenshots are review evidence, not pixel-perfect golden-image assertions.
Gameplay tests retain real input/network/HUD checks but skip repeated GPU draws after
match startup, then render again after tactical scenarios; graphics tests independently
submit full frames. Prop/reload timers
are advanced through the production simulation functions rather than wall-clock
sleeps, so slow software rendering cannot decide whether a gameplay test passes.

If Chromium is already installed in a constrained development environment, set
`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to its executable path. Otherwise use the pinned
Playwright browser installation above.

To play locally, double-click `play-local.cmd` (Windows), or run the command below. Opening `index.html` directly from disk does not work: browsers block ES modules on `file://` pages.

```bash
npm start
```

Then open `http://127.0.0.1:4173` (open two tabs to play against yourself).

## Deployment

GitHub Pages can serve the repository root directly; all local assets use relative paths. A network connection is required on first load for Three.js and cannon-es. Public matches use PeerJS and WebRTC. The LAN launcher serves both modules locally and relays match messages without the public broker.

When publishing CSS or JavaScript changes, update the `?v=` release key throughout `index.html` (stylesheet, module entry point, and local import-map entries). Keep every local module in that map; `npm test` checks that the release keys agree. This prevents a fresh page from reusing incompatible cached assets. HUD icons also have intrinsic dimensions so a missing or stale stylesheet cannot enlarge them over the game. If an already-open tab shows the old HUD after deployment, reload with Ctrl+Shift+R (Cmd+Shift+R on macOS).

## Known limitations

- WebRTC may fail on restrictive networks without a dedicated TURN relay.
- The host performs sanity validation (weapon ownership, damage caps, range, cadence), but a dedicated server would still be needed for real anti-cheat.
- Procedural audio starts only after a user interaction because of browser autoplay policies.
