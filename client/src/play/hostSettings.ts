/**
 * The host's own game settings and which source a room uses ("the level's settings" or "my
 * settings"), kept in this browser until online rooms carry them (net/settings.ts
 * RoomSettingsPayload is the same shape). Privacy, max players and bots always come from here.
 */
import { GameSettings, RoomSettingsPayload, SettingsSource, effectiveSettings, validateSettings, validateSource } from '../net/settings';

const KEY = 'octabrix.hostSettings.v1';
/** The older item-only host override (Room Rules dialog), imported once. */
const OLD_RULES_KEY = 'octabrix.roomRules.v1';

export function loadHostSettings(): RoomSettingsPayload {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const j = JSON.parse(raw);
      return { source: validateSource(j?.source), settings: validateSettings(j?.settings) };
    }
    const old = localStorage.getItem(OLD_RULES_KEY);
    if (old) {
      const r = JSON.parse(old);
      const p: RoomSettingsPayload = { source: 'host', settings: validateSettings({ allowedItems: Array.isArray(r?.allowed) ? r.allowed : null }) };
      saveHostSettings(p);
      localStorage.removeItem(OLD_RULES_KEY);
      return p;
    }
  } catch {
    /* defaults */
  }
  return { source: 'level', settings: validateSettings(null) };
}

export function saveHostSettings(p: RoomSettingsPayload) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ source: p.source, settings: validateSettings(p.settings) }));
  } catch {
    /* storage full: kept for this session only */
  }
}

/** The settings in force for a level's settings under the stored host choice. */
export function settingsInForce(level: GameSettings, host: RoomSettingsPayload = loadHostSettings()): GameSettings {
  return effectiveSettings(host.source, host.settings, level);
}

export function setHostSource(source: SettingsSource): RoomSettingsPayload {
  const p = loadHostSettings();
  p.source = source;
  saveHostSettings(p);
  return p;
}
