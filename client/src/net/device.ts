/**
 * Coarse device details sent with hosting, uploading and joining while the server asks for them
 * (the notice in menu/notice.ts): user agent, client hints, the WebGL renderer string,
 * screen size, CPU cores, memory class, time zone and language. Nothing is stored on the device.
 */

export interface DeviceInfo {
  ua: string;
  platform: string;
  mobile: boolean;
  brands: string[];
  glVendor: string;
  glRenderer: string;
  screenW: number;
  screenH: number;
  dpr: number;
  colorDepth: number;
  cores: number;
  memory: number;
  tz: string;
  lang: string;
  touch: number;
}

interface UAData {
  platform?: string;
  mobile?: boolean;
  brands?: { brand: string; version: string }[];
}

let cached: DeviceInfo | null = null;

function webgl(): { vendor: string; renderer: string } {
  if (typeof document === 'undefined') return { vendor: '', renderer: '' };
  try {
    const canvas = document.createElement('canvas');
    const gl = (canvas.getContext('webgl') || canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null;
    if (!gl) return { vendor: '', renderer: '' };
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const vendor = String(gl.getParameter(ext ? ext.UNMASKED_VENDOR_WEBGL : gl.VENDOR) ?? '');
    const renderer = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return { vendor, renderer };
  } catch {
    return { vendor: '', renderer: '' };
  }
}

export function collectDeviceInfo(): DeviceInfo {
  if (cached) return cached;
  const nav = (typeof navigator !== 'undefined' ? navigator : {}) as Partial<Navigator> & { userAgentData?: UAData; deviceMemory?: number };
  const scr = (typeof screen !== 'undefined' ? screen : {}) as Partial<Screen>;
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio : 1;
  const ua = nav.userAgentData;
  const gl = webgl();
  let tz = '';
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    /* none */
  }
  cached = {
    ua: nav.userAgent || '',
    platform: ua?.platform || nav.platform || '',
    mobile: !!ua?.mobile,
    brands: (ua?.brands || []).map((b) => `${b.brand} ${b.version}`).slice(0, 6),
    glVendor: gl.vendor,
    glRenderer: gl.renderer,
    screenW: scr.width || 0,
    screenH: scr.height || 0,
    dpr: dpr || 1,
    colorDepth: scr.colorDepth || 0,
    cores: nav.hardwareConcurrency || 0,
    memory: nav.deviceMemory || 0,
    tz,
    lang: nav.language || '',
    touch: nav.maxTouchPoints || 0,
  };
  return cached;
}
