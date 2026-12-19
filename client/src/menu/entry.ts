/**
 * The few things main.ts needs from the menu side, kept here so main.ts only gains a handful of
 * calls: whether to show the title, stored options, autosave slots, and the way back to the title.
 */
import { storedPlayerName } from './names';
import { SharedUniforms } from '../render/ffMaterial';
import { setVolume as setSoundVolume } from '../audio/sounds';
import { GraphicsOptions, loadOptions, setGraphics } from './options';
import { currentSlotName, latestSlot, slotData, thumbnailOf, useSlot, writeAutosave } from './autosaves';
import { runTitle } from './title';
import { MenuResult } from './ui';
import { setOnlineAdapter } from './onlineAdapter';
import { createLiveAdapter } from '../net/liveAdapter';
import { serverRoot } from '../net/api';

export type { MenuResult };

/**
 * Show the title unless the page is driven by a script or asks to skip it:
 * `cam=` (screenshots), `fresh=1` (tests) or `skiptitle=1`.
 */
export function showTitle(params: URLSearchParams): boolean {
  return !(params.has('cam') || params.get('fresh') === '1' || params.get('skiptitle') === '1');
}

export function titleEntry(params: URLSearchParams): Promise<MenuResult> | null {
  if (!showTitle(params)) return null;
  const ready = params.get('mock') !== '1' ? connectServer() : Promise.resolve();
  // an invite link opens Play Online at once: it must not join with the sample lobbies before the
  // server has answered (at most the health check's 4 s)
  const join = params.get('join') ?? undefined;
  return join ? ready.then(() => runTitle({ join })) : runTitle({ join });

}

/**
 * Use the real server when it answers its health check; until then (or if it never does, e.g.
 * before it is deployed, or offline) the menus keep the sample data and say so. ?mock=1 forces samples.
 */
/** Use the live server when it answers (else the offline samples stay). */
export async function connectServer() {
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 4000);
    const res = await fetch(`${serverRoot()}/health`, { signal: ctl.signal });
    clearTimeout(timer);
    if (res.ok && (await res.json())?.ok) setOnlineAdapter(createLiveAdapter());
  } catch {
    // no server: stay on the samples
  }
}

/** The graphics options saved by Options / the View menu (none for scripted pages). */
export function storedGraphics(scripted: boolean): GraphicsOptions {
  setSoundVolume(loadOptions().soundVolume);
  return scripted ? {} : loadOptions().graphics;
}

export function mouseSensitivity(): number {
  return loadOptions().mouseSensitivity;
}

interface ViewLike {
  look: number;
  env: number;
  studs3d: boolean;
  shadows: boolean;
  bevels: boolean;
  lowres: boolean;
}

/** Apply stored toggles that the URL did not set (call after setLook). */
export function applyStoredGraphics(g: GraphicsOptions, view: ViewLike, shared: SharedUniforms, params: URLSearchParams) {
  if (g.shadows !== undefined && !params.has('shadows')) view.shadows = g.shadows;
  if (g.studs3d !== undefined && !params.has('studs')) view.studs3d = g.studs3d;
  if (g.bevels !== undefined && !params.has('bevels')) view.bevels = g.bevels;
  if (g.lowres !== undefined && !params.has('lowres')) view.lowres = g.lowres;
  if (g.perPixel !== undefined && !params.has('pp')) shared.uPerPixel.value = g.perPixel ? 1 : 0;
  if (g.vertexFog !== undefined && !params.has('vfog')) shared.uVertexFog.value = g.vertexFog ? 1 : 0;
  if (g.dither !== undefined && !params.has('dither')) shared.uDither16.value = g.dither ? 1 : 0;
}

/** Remember the View menu's state as the Options' graphics. */
export function rememberGraphics(view: ViewLike, shared: SharedUniforms) {
  setGraphics({
    look: view.look,
    env: view.env,
    studs3d: view.studs3d,
    shadows: view.shadows,
    bevels: view.bevels,
    lowres: view.lowres,
    perPixel: shared.uPerPixel.value === 1,
    vertexFog: shared.uVertexFog.value === 1,
    dither: shared.uDither16.value === 1,
  });
}

/** The newest autosave slot's data (and continue writing into it), or null. */
export function latestAutosave(): string | null {
  const s = latestSlot();
  if (!s) return null;
  useSlot(s.id);
  return slotData(s.id);
}

/** Save the editor's level into the current slot; `render` redraws the view for the thumbnail. */
export function autosaveLevel(data: string, bricks: number, canvas: HTMLCanvasElement, render: () => void) {
  let thumb: string | null = null;
  try {
    render();
    thumb = thumbnailOf(canvas);
  } catch {
    /* no thumbnail */
  }
  writeAutosave(data, bricks, thumb);
}

/** Reload into the title screen (without the URL's test flags). */
export function goToTitle() {
  location.assign(location.pathname);
}

/** The level's name for the status bar: its autosave slot's name, else "Untitled level". */
export function levelName(): string {
  return currentSlotName() ?? 'Untitled level';
}

/** The player's name as shown to others: the chosen one, else "Octabrikkian". */
export function playerName(): string {
  return storedPlayerName() ?? 'Octabrikkian';
}
