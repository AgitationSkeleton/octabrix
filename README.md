<p align="center"><img src="docs/media/logo.png" alt="OCTABRIX, spelled in bricks" width="820"></p>

**Octabrix** is a brick-building and battle game with a deliberate mid-2000s look: octagonal
studs, saturated plastic, fixed-function-style lighting and painted skies. Build a level, then
play in it: alone, or online with friends in a room you host.

**Play it in your browser: https://octabrix.viosarcade.xyz**, or get the app for Windows, macOS,
Linux, Android or old Windows (XP through 8) from the [releases](../../releases). On iPhone and
iPad, open the website in Safari and use Share > Add to Home Screen.

<p align="center">
  <img src="docs/media/ctf.png" alt="Twin Forts, a Capture the Flag map: the red and blue bases" width="49%">
  <img src="docs/media/build.png" alt="The castle level in the editor, with its tools" width="49%">
  <img src="docs/media/explore.png" alt="A player on the tropical island at sunset" width="49%">
  <img src="docs/media/skies.png" alt="Six of the eighteen skies over the castle" width="49%">
</p>

## What's in it

- **Building:** eight tools (move, copy, delete, place, paint, stretch, surfaces, lock) plus
  Configure, on a fine grid where bricks can lie on their side or upside down. Undo and redo.
- **Special bricks:** lava, water, spawns, item pickups, teleporters, jump pads, health pads,
  vehicle seats, flag stands; cars, planes and boats that drive, fly and sail.
- **Characters:** zombies, skeletons, bots and NPCs that find their way around and fight.
- **Fighting:** swords, a cutlass, beam sabers with stances and acrobatics, a blaster and a rocket
  launcher. Loose bricks get knocked about and blasted apart.
- **Game modes:** free play, combat, team deathmatch and Capture the Flag for two to four teams.
- **Scripts:** levels can carry Lua scripts (the familiar game-scripting model: parts, players,
  humanoids, tools, leaderstats, remote events, GUIs) for tycoons, factories, morphs, custom
  weapons, vehicles and NPCs. The level browser keeps Brick-Built and Scripted levels apart.
  Scripts run sandboxed in a worker: no web, no files.
- **AI agents:** an MCP server (`tools/mcp/server.mjs`) lets Claude Code, Codex or any MCP client
  build and script levels in the running game, once the player allows it in the game.
- **Online:** host a room and share its code; up to 16 players, bots for empty slots. Safe Chat
  (phrases only), no accounts.
- **Controls:** keyboard and mouse, gamepads and touch, all rebindable. First person and an
  over-the-shoulder view.

No logins, no shop.

## Building it yourself

The game is a TypeScript + three.js client (`client/`) with Rapier physics. Lobbies, rooms and
shared levels are served by the public Octabrix server.

```
cd client
npm install
npm run dev          # http://localhost:5180
npm run build        # client/dist
```


The apps wrap the same build: `platforms/desktop` (Electron), `platforms/android` (Capacitor) and
`platforms/xp` (a small launcher with the Supermium browser, for Windows XP to 8). The release
workflow (`.github/workflows/release.yml`) builds all of them from a version tag.

## Credits

- Icons: [Silk](http://www.famfamfam.com/lab/icons/silk/) by Mark James,
  [CC BY 2.5](https://creativecommons.org/licenses/by/2.5/) (`client/public/icons/silk/ATTRIBUTION.md`).
- Sounds: CC0 recordings listed in `client/public/sounds/CREDITS.md`.
- Music: four original pieces; licensed modules credited in `client/public/music/curated/CREDITS.md`.
- Flags: see `client/public/icons/flags/CREDITS.md`.
- The Windows XP build includes [Supermium](https://github.com/win32ss/supermium) (BSD-3-Clause).

The code is under the MIT licence (`LICENSE`).
