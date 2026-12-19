## Octabrix 1.1.4

### Phones and tablets
- The editor reaches everything the desktop menu bar has: Menu > Editor Menus lists File, Edit, Insert, View, Script and Help as buttons (New, Open, Save to My Levels, Publish and the rest).
- The tool in use shows its options straight away: the Painter its colours, the Placer its bricks and colours, the Mover, Stretcher and Lock their modes. All the tools fit on the tool bar.
- The Turn button says what it does for the tool (Turn, Mode, Surface, Colour), and the building row only shows buttons that work for the tool in use (the Painter's Group is now Pick).
- Windows fit what they hold and sit in the middle of the screen, never bigger than it; the pause menu no longer has empty space around it or runs off the edge.
- Text no longer grows with the phone's font-size setting in the Android app, which was cutting off labels and spilling out of buttons.

## Octabrix 1.1.3

### Phones and tablets
- Menus make better use of the screen: a compact title bar, content centred, shadows at the edges (and a scroll bar) where a page scrolls, and a button bar along the bottom with buttons sized for thumbs.
- Play Online's lobby list fills the page; the game menu sits in the middle of the screen.
- Level Settings and Host Settings keep OK and Cancel in view.
- Build a Level held sideways shows the templates three to a row, so the size and colour options come into view.
- The scoreboard sits under the button row even when that row wraps or the controls are sized up.

### Saber
- Alt attack is now called Kick (the double saber's kicks and kata, with both blades lit); on touch its button only shows then.
- The Spin button and its key are gone.

## Octabrix 1.1.2

### Phones and tablets
- The hotbar sits centred along the bottom, between the stick and the buttons; health is on its own at the top left; nothing covers the status bar any more.
- The buttons form a thumb arc: Jump in the corner, Attack above and to its left, the saber's Alt, Spin and Style above them.
- Attack shows only when you hold something.
- A building tool's options (brick, colour, mode) sit under the health bar, clear of the stick.
- The editor camera is a piloted first-person view: drag one finger to look around where you are, the stick flies the way you look, pinch to move forward or back.
- Taps near the buttons reach the hotbar again.

## Octabrix 1.1.1

- The game's music and sounds now play alongside whatever you are already listening to (a music app, a video, a stream) instead of pausing it, on phones especially. On iPhone and iPad the game follows the silent switch.
- The game goes quiet while another app or tab is in front, and picks up again when you come back.

## Octabrix 1.1.0: level scripts

### Scripted levels
- Levels can now carry Lua scripts. A level with scripts is a **Scripted** level; one without is **Brick-Built**, and Browse Levels can show either kind (or both).
- Scripts use the familiar game-scripting model: `game`, `workspace`, `Instance.new`, events with `:Connect`, `task.wait`, Players and Humanoids, `leaderstats` on a leaderboard, Tools, RemoteEvents, TweenService, raycasts, GUIs, and the newer syntax (`+=`, `continue`, `` `Cash: {n}` ``, type annotations).
- Every brick is a Part scripts can move, recolour, hide, make or remove; parts a script moves glide and turn smoothly and carry players standing on them. Stopping play puts the level back exactly as it was built.
- Morphs (colours, face, shirt, hat), custom weapons (Tools with a look, Activated, the game's own bolts and rockets), custom vehicles (any seat reports its driver's keys), custom NPCs (spawn, behave, walk to a point), click detectors, proximity prompts, price tags over parts, hints and messages.
- Scripts run sandboxed: no web, no files, no saving between games; a script stuck in a loop is stopped without stopping the game.
- Online, the host runs the server scripts and every player runs their own LocalScripts.

### In the editor
- A new Script menu: Explorer (the level's objects; name a brick with the Configure tool, group it, give it a script), Properties, a script editor with highlighting, and Output with a Lua command line.
- Examples to open or add: a tycoon, a factory, morph pads, custom weapons, a hovercraft, NPCs and an obstacle course.
- Script > Scripting Reference explains everything scripts can use.
- Select several bricks at once: Ctrl-click or Shift-click to add or remove one, or drag a box over empty space. Move, delete, paint or group the selection together; the Explorer selects the same way.
- File > New opens the full Create a Level window (every template and option). New: a **Void** template with nothing in it, and the Baseplate is one big plate of any size from 8 to 512 studs (pick one or type your own).
- File > Save to My Levels (Ctrl+S) and Save As keep levels in this browser; File > Publish shares the level you are building, and Build a Level has a Publish button on every saved level. Download Level File still saves a file.
- Worlds built together online are saved too: everyone in the room keeps a copy in My Levels (moving vehicles and blasted bricks put back), to keep building later or publish as a group build.
- The mouse wheel zooms toward the cursor (Shift + wheel: flying speed), and flying goes where the camera points, up and down included.
- Tab no longer switches the editor to weapons (it still does in play).

### Planes
- A plane you pilot flies like a ship: no gravity, it goes straight at the crosshair while you hold the mouse button (or W), and hovers when you let go. Steer with the view: hold the right mouse button in third person, or just move the mouse in first person and the shoulder view (both work in the pilot's seat now).

### Phones and tablets
- One finger turns the camera and two fingers pinch to zoom, in the editor and in play (they did nothing once the title screen had been touched first).
- A tidier play screen: health as a bar with its number, buttons named for touch in the tips, nothing running off the screen held upright, and the saber's Alt, Spin and Style buttons only with a saber in hand.

### Graphics
- On first start the game picks graphics settings to suit the computer (shadows, 3D studs, soft bevels, anti-aliasing), and turns them down once if the first few seconds run slowly. Options > Graphics > Suit this computer picks them again; anything you set yourself stays.

### Fixes
- Faces next to a ball, wheel or slope are drawn again instead of showing a hole.
- The Mover drops a brick onto a ledge the same way from every side.
- Baseplates (and other locked bricks) can always be unlocked with the Lock tool, also where something overlaps them.
- The key list calls the saber's spin key what it is (there is no ducking).
- Scripts are held to firmer limits (time, memory, parts, NPCs, messages), so a broken or hostile script cannot slow down or upset other players in an online game.

### AI agents
- Script > Agent Connection lets an AI coding agent (Claude Code, Codex or any MCP client) build and script levels in the running game through the Octabrix MCP server (`tools/mcp/server.mjs`), with a token you copy from the game. It is off until you turn it on.
