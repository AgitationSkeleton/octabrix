/**
 * The player's country for the scoreboard flag. Online, the server reports it (Cloudflare's
 * CF-IPCountry header, on the identity and on each room member); offline it is the region of the
 * browser's language (navigator.languages, e.g. "de-AT" -> at). Nothing else is guessed: no region,
 * no flag.
 *
 * Flags are the famfamfam set in public/icons/flags/ (credits there), one PNG per ISO 3166-1
 * alpha-2 code in lower case.
 */

/** Codes that have a flag PNG (the set's 243 two-letter files). */
const FLAG_CODES = new Set(
  (
    'ad ae af ag ai al am an ao ar as at au aw ax az ba bb bd be bf bg bh bi bj bm bn bo br bs bt bv bw by bz ca cc cd cf cg ch ci ck cl cm cn co cr cs cu cv cx cy cz ' +
    'de dj dk dm do dz ec ee eg eh er es et fi fj fk fm fo fr ga gb gd ge gf gg gh gi gl gm gn gp gq gr gs gt gu gw gy hk hm hn hr ht hu id ie il in io iq ir is it je jm jo jp ' +
    'ke kg kh ki km kn kp kr kw ky kz la lb lc li lk lr ls lt lu lv ly ma mc md me mg mh mk ml mm mn mo mp mq mr ms mt mu mv mw mx my mz na nc ne nf ng ni nl no np nr nu nz ' +
    'om pa pe pf pg ph pk pl pm pn pr ps pt pw py qa re ro rs ru rw sa sb sc sd se sg sh si sj sk sl sm sn so sr st sv sy sz tc td tf tg th tj tk tl tm tn to tr tt tv tw tz ' +
    'ua ug um us uy uz va vc ve vg vi vn vu wf ws ye yt za zm zw'
  ).split(' '),
);
/** The set's own aliases (same flag), plus the UK's common non-ISO code. */
const ALIASES: Record<string, string> = { mf: 'fr', bq: 'nl', uk: 'gb' };

/** A valid two-letter country code in lower case, or null (XX = unknown, T1 = Tor, numbers, junk). */
export function normalizeCountry(c: unknown): string | null {
  if (typeof c !== 'string' || !/^[A-Za-z]{2}$/.test(c)) return null;
  const v = c.toLowerCase();
  return v === 'xx' || v === 't1' ? null : v;
}

/** The flag image for a country code, or null when the set has none. */
export function flagUrl(country: string | null | undefined): string | null {
  const c = normalizeCountry(country);
  if (!c) return null;
  const f = ALIASES[c] ?? c;
  return FLAG_CODES.has(f) ? `${import.meta.env.BASE_URL}icons/flags/${f}.png` : null;
}

/** The region of the first browser language that names one ("en-GB" -> gb, "es-419" -> none). */
export function localeCountry(langs?: readonly string[]): string | null {
  const list = langs ?? (typeof navigator !== 'undefined' ? (navigator.languages?.length ? navigator.languages : [navigator.language]) : []);
  for (const tag of list) {
    if (!tag) continue;
    let region: string | undefined;
    try {
      region = new Intl.Locale(tag).region;
    } catch {
      region = /^[a-z]{2,3}[-_](?:[a-z]{4}[-_])?([a-z]{2})\b/i.exec(tag)?.[1];
    }
    const c = normalizeCountry(region);
    if (c) return c;
  }
  return null;
}

/** undefined = offline; null = online but the server did not know the country. */
let online: string | null | undefined;

/** The server's word on this player's country (undefined when leaving the room / going offline). */
export function setOnlineCountry(c: unknown) {
  online = c === undefined ? undefined : normalizeCountry(c);
}

/** This player's country: the server's when online (if it knew), else the browser locale's. */
export function localCountry(): string | null {
  return online ?? localeCountry();
}
