/**
 * Device report for tuning: everything needed to understand how the app runs on a phone,
 * copied as plain text from the Stats panel. Contains no images, no audio and no location.
 */
const errors: string[] = [];
const keep = (s: string) => { errors.push(`${new Date().toISOString().slice(11, 19)} ${s.slice(0, 220)}`); if (errors.length > 12) errors.shift(); };
window.addEventListener('error', e => keep(`error: ${e.message} @${(e.filename || '').split('/').pop()}:${e.lineno}`));
window.addEventListener('unhandledrejection', e => keep(`rejection: ${(e.reason && (e.reason.message || e.reason)) ?? ''}`));
export const logIssue = keep;

export function gpuName(gl: WebGL2RenderingContext | WebGLRenderingContext | null) {
  if (!gl) return 'unknown';
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
}

export interface ReportInput {
  gpu: string; delegate: string; tier: string; fpsHistory: number[];
  video: string; view: string; trackMs: number; hairMs: number | null; poseMs: number | null;
  poseConfidence: number; loadSeconds: number; recorderType: string; extra?: Record<string, string | number | boolean>;
}

export function buildReport(r: ReportInput) {
  const n = navigator as Navigator & { deviceMemory?: number; userAgentData?: { platform?: string; mobile?: boolean } };
  const h = r.fpsHistory;
  const lines = [
    `Doom try-on report ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
    `app: ${__APP_VERSION__}`,
    `browser: ${navigator.userAgent}`,
    `platform: ${n.userAgentData?.platform ?? navigator.platform}  mobile: ${n.userAgentData?.mobile ?? /Mobi|iPhone|Android/.test(navigator.userAgent)}`,
    `cores: ${navigator.hardwareConcurrency ?? '?'}  memory: ${n.deviceMemory ?? '?'} GB  dpr: ${devicePixelRatio}  screen: ${screen.width}×${screen.height}`,
    `gpu: ${r.gpu}  ml: ${r.delegate}`,
    `video: ${r.video}  view: ${r.view}`,
    `quality: ${r.tier}`,
    `fps (2 s windows, newest last): ${h.join(' ') || 'n/a'}${h.length ? `  min ${Math.min(...h)} avg ${Math.round(h.reduce((a, b) => a + b, 0) / h.length)}` : ''}`,
    `face ${r.trackMs.toFixed(1)} ms  hair ${r.hairMs === null ? 'off/loading' : r.hairMs.toFixed(1) + ' ms'}  pose ${r.poseMs === null ? 'off/loading' : r.poseMs.toFixed(1) + ' ms'} (${Math.round(r.poseConfidence * 100)}%)`,
    `first load: ${r.loadSeconds.toFixed(1)} s  recorder: ${r.recorderType || 'unsupported'}  worklet: ${'AudioWorkletNode' in window}`,
    ...Object.entries(r.extra ?? {}).map(([k, v]) => `${k}: ${v}`),
    `errors: ${errors.length ? '\n  ' + errors.join('\n  ') : 'none'}`,
  ];
  return lines.join('\n');
}

/** Clipboard where allowed, otherwise a selectable text box the user can copy by hand. */
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}
