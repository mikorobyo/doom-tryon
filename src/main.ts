import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { createPose, createSegmenters, createTracker, type Tracker } from './tracker';
import { TorsoTracker } from './torso';
import { buildArmor, buildNeckMail } from './armor';
import { Compositor } from './composite';
import { Capture, saveOrShare, stamp } from './capture';
import { DoomVoice } from './voice';
import { HairFix } from './hairfix';
import { OneEuro, OneEuroQuat, OneEuroVec3 } from './filter';
import { buildFaceOccluder } from './mask';
import { buildDoomMask, startBake } from './doomMask';
import { buildHood, buildHeadOccluders, clothMaterials } from './hood';
import { makeClothTextures, makeIronTextures } from './textures';
import canon from './data/canonical.json';
import { buildSkinEffects } from './skin';
import { VideoEnvironment } from './envmap';
import { loadCostumePart } from './costume';
import { preloadCore } from './loader';
import { QualityGovernor, type Tier } from './quality';
import { buildReport, copyText, gpuName, logIssue } from './diagnostics';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('view');
const video = $<HTMLVideoElement>('cam');
const intro = $('intro'), startBtn = $<HTMLButtonElement>('start'), msg = $('msg');
const bar = $('bar'), debugEl = $('debug'), hint = $('hint');

// MediaPipe's face-geometry pipeline assumes this vertical field of view for the input frame.
const TRACKER_FOV = 63;
const WHITE = new THREE.Color(1, 1, 1);
// Neck pivot in canonical face space (cm): the drape rotates about this, not the nose.
const NECK = new THREE.Vector3(0, -9.5, -4.5);

function say(text: string, err = false) { msg.textContent = text; msg.classList.toggle('err', err); }

/** A blocking message with one action (camera lost, graphics reset, the device report). */
function notice(text: string, button: string, action: () => void, report?: string) {
  const el = $('notice'), ta = $<HTMLTextAreaElement>('noticeReport'), btn = $<HTMLButtonElement>('noticeBtn');
  $('noticeText').textContent = text;
  ta.hidden = !report;
  if (report) ta.value = report;
  btn.textContent = button;
  btn.onclick = () => { el.hidden = true; action(); };
  el.hidden = false;
  if (report) { ta.focus(); ta.select(); } else btn.focus();
}

// Keep the engine and models on the phone after the first visit (see public/sw.js).
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('./sw.js').catch(e => console.warn('Offline cache unavailable', e));
}

// Bake the mask's edge detail in the background while the camera and tracker load.
const bake = startBake();

const portrait = () => window.innerHeight > window.innerWidth;

async function openCamera(): Promise<MediaStream> {
  if (!window.isSecureContext) throw new Error('This page must be opened over HTTPS to use the camera.');
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot open the camera.');
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: false,
      // Ask for a frame shaped like the screen so little of it is cropped away.
      video: portrait()
        ? { facingMode: 'user', width: { ideal: 720 }, height: { ideal: 1280 }, frameRate: { ideal: 30 } }
        : { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
    });
  } catch (e) {
    const name = (e as DOMException).name;
    if (name === 'NotAllowedError') throw new Error('Camera access was blocked. Allow the camera for this site in your browser settings, then reload.');
    if (name === 'NotFoundError' || name === 'OverconstrainedError') throw new Error('No front camera was found.');
    throw e;
  }
}

startBtn.addEventListener('click', async () => {
  startBtn.disabled = true;
  try {
    say('Opening camera…');
    const stream = await openCamera();
    video.srcObject = stream;
    await video.play();
    if (!video.videoWidth) await new Promise(r => video.addEventListener('loadedmetadata', r, { once: true }));
    const t0 = performance.now();
    const mb = (n: number) => (n / 1e6).toFixed(1);
    const core = await preloadCore((done, total) => say(`Downloading ${mb(done)} of ${mb(total)} MB…`));
    const tracker = await createTracker(s => say(s), core.faceModel);
    say('Forging the mask…');
    await new Promise(r => setTimeout(r, 30)); // let the message paint
    run(tracker, stream, (performance.now() - t0) / 1000);
    intro.hidden = true;
    intro.style.display = 'none';
    bar.hidden = false;
    $('shoot').hidden = false;
  } catch (e) {
    console.error(e);
    say((e as Error).message || String(e), true);
    startBtn.disabled = false;
  }
});

function run(tracker: Tracker, firstStream: MediaStream, loadSeconds: number) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.autoClear = false;

  // --- Background: the camera feed, cropped exactly like CSS object-fit: cover. ---
  const videoTex = new THREE.VideoTexture(video);
  videoTex.colorSpace = THREE.SRGBColorSpace;
  const bgScene = new THREE.Scene();
  const bgCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  // The camera shader also paints over hair that pokes out of the hood (see hairfix.ts).
  const hairFix = new HairFix(video, videoTex);
  bgScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), hairFix.bgMaterial));
  // Load order: segmenters, then the (bigger) body tracker; the costume uses head-based shoulders until then.
  const torsoTracker = new TorsoTracker(video);
  createSegmenters(tracker.fileset).then(s => hairFix.attach(s)).catch(e => console.warn('Hair segmentation unavailable', e))
    .then(() => createPose(tracker.fileset)).then(p => torsoTracker.attach(p)).catch(e => console.warn('Body tracking unavailable', e));

  // --- 3D scene in the tracker's camera space (cm, camera at origin looking down -z). ---
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(TRACKER_FOV, 1, 1, 10000);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.8;
  const hemi = new THREE.HemisphereLight(0xffffff, 0x303830, 0.5);
  const key = new THREE.DirectionalLight(0xffffff, 1.4);
  key.position.set(-30, 60, 40);
  scene.add(hemi, key);

  const head = new THREE.Group(); head.matrixAutoUpdate = false;
  const body = new THREE.Group(); body.matrixAutoUpdate = false;
  const torso = new THREE.Group(); torso.matrixAutoUpdate = false;
  scene.add(head, body, torso);

  const iron = makeIronTextures();
  const cloth = makeClothTextures();
  const mask = { group: buildDoomMask(iron, bake), faceOccluder: buildFaceOccluder() };
  const hood = buildHood(cloth.normal);
  const occ = buildHeadOccluders();
  const skin = buildSkinEffects();
  head.add(mask.faceOccluder, occ.head, skin.group, mask.group, hood.group);
  body.add(occ.neck);
  const neckMail = buildNeckMail();
  body.add(neckMail);
  const armor = buildArmor(clothMaterials(cloth.normal));
  torso.add(armor);

  // An artist-made mask (public/costumes/doom/mask.glb) replaces the placeholder when present.
  let maskSource = 'procedural';
  loadCostumePart('doom', 'mask').then(obj => {
    if (!obj) return;
    mask.group.clear();
    mask.group.add(obj);
    maskSource = 'glb';
  });

  // Reflections from the camera image, refreshed a few times a second.
  const venv = new VideoEnvironment(renderer, video);

  // Automatic quality: what each tier changes is in quality.ts.
  let tier: Tier;
  const governor = new QualityGovernor(t => {
    tier = t;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, t.pixelRatio));
    compositor.setSamples(t.msaa);
    layout();
  });

  // --- Layout: match the 3D camera to the visible (cropped) part of the video. ---
  const compositor = new Compositor();
  const capture = new Capture(canvas);
  let vw = 0, vh = 0, cw = 0, ch = 0;
  const fullCam = new THREE.PerspectiveCamera(TRACKER_FOV, 1, 1, 10000); // whole video frame, no crop
  function layout() {
    vw = video.videoWidth; vh = video.videoHeight;
    cw = window.innerWidth; ch = window.innerHeight;
    renderer.setSize(cw, ch, false);
    const db = renderer.getDrawingBufferSize(new THREE.Vector2());
    compositor.setSize(db.x, db.y);
    const s = Math.max(cw / vw, ch / vh);
    const sw = cw / s, sh = ch / s, x0 = (vw - sw) / 2, y0 = (vh - sh) / 2;
    // Softness to match: how many screen pixels one camera pixel covers.
    compositor.match.blur = THREE.MathUtils.clamp(0.4 * (db.x / sw), 0.35, 1.6);
    hairFix.setCrop(x0 / vw, y0 / vh, sw / vw, sh / vh);
    camera.setViewOffset(vw, vh, x0, y0, sw, sh);
    camera.updateProjectionMatrix();
    fullCam.aspect = vw / vh;
    fullCam.updateProjectionMatrix();
  }
  governor.start();
  window.addEventListener('resize', layout);

  // --- Light estimation from the camera image (cheap: 16×16 average). ---
  const probe = document.createElement('canvas');
  probe.width = probe.height = 16;
  const pctx = probe.getContext('2d', { willReadFrequently: true })!;
  const ambient = { lum: 0.4, color: new THREE.Color(1, 1, 1), black: 0.01 };
  const toLin = (c: number) => Math.pow(c / 255, 2.2);
  function sampleLight() {
    pctx.drawImage(video, 0, 0, 16, 16);
    const d = pctx.getImageData(0, 0, 16, 16).data;
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < d.length; i += 4) { r += toLin(d[i]); g += toLin(d[i + 1]); b += toLin(d[i + 2]); }
    const n = d.length / 4; r /= n; g /= n; b /= n;
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    ambient.lum += (lum - ambient.lum) * 0.3;
    // Camera black level: the 5th-percentile luminance of the (blurred) frame.
    const ls: number[] = [];
    for (let i = 0; i < d.length; i += 4) ls.push(0.2126 * toLin(d[i]) + 0.7152 * toLin(d[i + 1]) + 0.0722 * toLin(d[i + 2]));
    ls.sort((x, y) => x - y);
    ambient.black += (ls[Math.floor(ls.length * 0.05)] - ambient.black) * 0.3;
    const m = Math.max(r, g, b, 1e-4);
    ambient.color.lerp(new THREE.Color(0.5 + 0.5 * r / m, 0.5 + 0.5 * g / m, 0.5 + 0.5 * b / m), 0.3);
  }

  // --- Tracking state and smoothing. ---
  const posF = new OneEuroVec3(1.0, 0.015);
  const rotF = new OneEuroQuat(1.6, 0.5);
  const scaleF = new OneEuro(0.6, 0.0);
  const M = new THREE.Matrix4(), tp = new THREE.Vector3(), tq = new THREE.Quaternion(), ts = new THREE.Vector3();
  const fp = new THREE.Vector3(), fq = new THREE.Quaternion(), S = new THREE.Vector3();
  let haveTarget = false, lastSeen = -1e9, lost = true;
  let lastVideoTime = -1, lastTs = 0, frame = 0, prev = performance.now();
  let infMs = 0, fps = 0;
  let showArmor = true;
  let showHood = true, showMask = true, showDebug = false, glowTarget = 0, glow = 0, hairOn = 0, hairEnabled = true;
  const shoulder = new THREE.Vector3(), hp = new THREE.Vector3();
  const toUv = (v: THREE.Vector3) => new THREE.Vector2((v.x + 1) / 2, (v.y + 1) / 2);

  const B = new THREE.Matrix4(), tmp = new THREE.Matrix4(), bq = new THREE.Quaternion(), ID = new THREE.Quaternion();
  const neckW = new THREE.Vector3();

  const checks: { i: number; dx: number; dy: number }[] = [];
  (window as any).__doom = { checks, quality: () => ({ tier: tier.name, history: governor.history, pr: renderer.getPixelRatio() }), report: () => report(), match: (on: boolean) => (compositor.match.on = on), pose: () => ({ ready: torsoTracker.ready, conf: torsoTracker.confidence, ms: torsoTracker.ms, ...torsoTracker.debug }), hairEnabled: (v: boolean) => { hairEnabled = v; hairOn = v ? 1 : 0; }, hairDebug: (v: boolean) => (hairFix.bgMaterial.uniforms.uDebug.value = v ? 1 : 0), sway: () => hood.blend.uSway.value.map(v => +v.length().toFixed(2)), hair: () => ({ ready: hairFix.ready, ms: hairFix.segMs, on: hairOn }), setGlow: (v: number) => (glowTarget = glow = v), state: () => ({ maskSource, vw, vh, cw, ch, infMs, fps, delegate: tracker.delegate, visible: head.visible }) };

  function tick() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - prev) / 1000);
    prev = now;
    fps += ((dt > 0 ? 1 / dt : 0) - fps) * 0.05;
    frame++;
    if (video.videoWidth !== vw || video.videoHeight !== vh) layout();

    if (video.readyState >= 2 && video.currentTime !== lastVideoTime) {
      lastVideoTime = video.currentTime;
      const ts0 = Math.max(lastTs + 1, Math.round(now));
      lastTs = ts0;
      const t0 = performance.now();
      const res = tracker.landmarker.detectForVideo(video, ts0);
      infMs += (performance.now() - t0 - infMs) * 0.1;
      const mat = res.facialTransformationMatrixes?.[0];
      if (mat) {
        M.fromArray(mat.data);
        M.decompose(tp, tq, ts);
        // Raw (unsmoothed) head anchors for the hair mask's motion compensation.
        hairFix.setHead(toUv(hp.set(0, 2, -4).applyMatrix4(M).project(fullCam)), toUv(hp.set(6, 2, -4).applyMatrix4(M).project(fullCam)));
        const fc = toUv(hp.set(0, -1, 4).applyMatrix4(M).project(fullCam));
        hairFix.setFace(fc, toUv(hp.set(6.8, -1, 2).applyMatrix4(M).project(fullCam)), toUv(hp.set(0, 8, 4).applyMatrix4(M).project(fullCam)));
        haveTarget = true;
        lastSeen = now;
        if (lost) { posF.reset(); rotF.reset(); scaleF.reset(); hood.sway.reset(); lost = false; }
        if (frame % 30 === 0 && res.faceLandmarks?.[0]) alignmentCheck(res.faceLandmarks[0]);
      }
      if (frame % 12 === 0) sampleLight();
      // Hair masks (the two segmenters alternate), body tracking and reflections, at the tier's rates.
      if (showHood && head.visible && tier.hairEvery && frame % tier.hairEvery === 0) hairFix.update(renderer, now);
      if (showArmor && head.visible && frame % tier.poseEvery === 1) torsoTracker.detect(now, fullCam, neckW.z);
      if (tier.envEvery && frame % tier.envEvery === 0) scene.environment = venv.update();
    }

    const visible = haveTarget && now - lastSeen < 350;
    if (!visible) lost = true;
    head.visible = body.visible = visible;
    torso.visible = visible && showArmor;
    neckMail.visible = showArmor;
    hint.hidden = visible;

    if (visible) {
      posF.filter(tp, dt, fp);
      rotF.filter(tq, dt, fq);
      const s = scaleF.filter((ts.x + ts.y + ts.z) / 3, dt);
      S.set(s, s, s);
      head.matrix.compose(fp, fq, S);
      head.matrixWorldNeedsUpdate = true;
      // Body: pinned at the neck, keeps only a fraction of the head's rotation.
      neckW.copy(NECK).applyMatrix4(head.matrix);
      bq.copy(ID).slerp(fq, 0.3);
      B.compose(neckW, bq, S).multiply(tmp.makeTranslation(-NECK.x, -NECK.y, -NECK.z));
      body.matrix.copy(B);
      body.matrixWorldNeedsUpdate = true;
      hood.blend.uBodyRel.value.copy(head.matrix).invert().multiply(B);
      hood.sway.step(head.matrix, B, dt);
      torso.matrix.copy(torsoTracker.compose(B, now, dt));
      torso.matrixWorldNeedsUpdate = true;
      // Shoulder line: hair below it (long hair over the chest) is left alone.
      shoulder.set(0, -15, -4.5).applyMatrix4(B).project(fullCam);
    }
    hairOn += ((visible && showHood && hairEnabled && hairFix.ready && tier.hairEvery ? 1 : 0) - hairOn) * Math.min(1, dt * 5);
    hairFix.setActive(hairOn, (shoulder.y + 1) / 2);
    mask.group.visible = showMask;
    skin.group.visible = showMask;
    glow += (glowTarget - glow) * Math.min(1, dt * 4);
    skin.setGlow(glow);
    skin.tick(now / 1000);
    hood.group.visible = showHood;

    // Ease lighting toward the room estimate.
    // The environment map already carries the room's brightness; this only nudges extremes.
    const targetEnv = THREE.MathUtils.clamp(0.55 + ambient.lum * 1.1, 0.5, 1.3);
    scene.environmentIntensity += (targetEnv - scene.environmentIntensity) * 0.1;
    key.intensity += (THREE.MathUtils.clamp(0.3 + ambient.lum * 4, 0.3, 2.4) - key.intensity) * 0.1;
    hemi.color.copy(ambient.color);
    hemi.intensity = THREE.MathUtils.clamp(0.15 + ambient.lum * 1.5, 0.15, 1.0);

    // Camera matching for the costume layer (see composite.ts).
    const m = compositor.match;
    const mx = Math.max(ambient.color.r, ambient.color.g, ambient.color.b);
    m.tint.setRGB(ambient.color.r / mx, ambient.color.g / mx, ambient.color.b / mx).lerp(WHITE, 0.6);
    m.lift = THREE.MathUtils.clamp(ambient.black * 0.6, 0, 0.05);
    m.grain = 0.012 + 0.032 * (1 - THREE.MathUtils.smoothstep(ambient.lum, 0.03, 0.35));

    renderer.clear();
    renderer.render(bgScene, bgCam);
    renderer.clearDepth();
    compositor.render(renderer, scene, camera, now / 1000);
    capture.afterRender();
    if (capture.recording) {
      const t = (now - capture.startedAt) / 1000;
      recTime.textContent = `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
      if (t >= MAX_REC_S) stopRecording();
    }

    governor.frame(now);
    if (showDebug && frame % 10 === 0) {
      debugEl.textContent = `fps ${fps.toFixed(0)}  quality ${tier.name}${governor.fixed ? ' (fixed)' : ''}  track ${infMs.toFixed(1)}ms (${tracker.delegate})\n` +
        `video ${vw}×${vh}  view ${cw}×${ch}\nlight ${ambient.lum.toFixed(2)}  scale ${S.x.toFixed(2)}  mask ${maskSource}\n` +
        `hair ${!tier.hairEvery ? 'off (quality)' : hairFix.ready ? hairFix.segMs.toFixed(1) + 'ms' : 'loading'}  pose ${torsoTracker.ready ? torsoTracker.ms.toFixed(1) + 'ms ' + Math.round(torsoTracker.confidence * 100) + '%' : 'loading'}\n` +
        (checks.length ? `align err ${checks.map(c => Math.hypot(c.dx, c.dy).toFixed(1)).join(' ')} px` : '');
    }
    requestAnimationFrame(tick);
  }

  /** Projects canonical landmarks through the tracker's pose and compares with detected 2D points (pixels). */
  const canonical = canon.positions;
  function alignmentCheck(lms: { x: number; y: number }[]) {
    checks.length = 0;
    const full = camera.clone();
    full.clearViewOffset();
    full.aspect = vw / vh;
    full.updateProjectionMatrix();
    for (const i of [1, 33, 263, 61, 291, 152]) {
      const v = new THREE.Vector3(canonical[i * 3], canonical[i * 3 + 1], canonical[i * 3 + 2]).applyMatrix4(M).project(full);
      checks.push({ i, dx: ((v.x + 1) / 2 - lms[i].x) * vw, dy: ((1 - v.y) / 2 - lms[i].y) * vh });
    }
  }

  // --- UI toggles. ---
  const toggle = (id: string, set: (v: boolean) => void) => {
    const b = $<HTMLButtonElement>(id);
    b.addEventListener('click', () => {
      const v = b.getAttribute('aria-pressed') !== 'true';
      b.setAttribute('aria-pressed', String(v));
      set(v);
    });
  };
  toggle('tHood', v => (showHood = v));
  toggle('tMask', v => (showMask = v));
  toggle('tArmor', v => (showArmor = v));
  toggle('tGlow', v => (glowTarget = v ? 1 : 0));
  toggle('tDebug', v => { showDebug = v; debugEl.hidden = !v; $('report').hidden = !v; });

  // --- Device report (Stats → Copy report): what's needed to tune for a phone. ---
  const gpu = gpuName(renderer.getContext());
  const report = () => buildReport({
    gpu, delegate: tracker.delegate, tier: `${tier.name}${governor.fixed ? ' (fixed)' : ''}`, fpsHistory: governor.history,
    video: `${vw}×${vh}`, view: `${cw}×${ch} @${renderer.getPixelRatio()}x`, trackMs: infMs,
    hairMs: hairFix.ready && tier.hairEvery ? hairFix.segMs : null, poseMs: torsoTracker.ready ? torsoTracker.ms : null,
    poseConfidence: torsoTracker.confidence, loadSeconds, recorderType: Capture.recorderType(),
    extra: { mask: maskSource, offlineCache: !!navigator.serviceWorker?.controller },
  });
  $('report').addEventListener('click', async () => {
    const text = report();
    if (await copyText(text)) notice('Report copied. Paste it into the chat.', 'OK', () => {});
    else notice('Select all and copy this report, then paste it into the chat.', 'Close', () => {}, text);
  });

  // --- Staying alive on phones: background, camera loss, graphics reset. ---
  let stream = firstStream;
  const watchCamera = (s: MediaStream) => s.getVideoTracks().forEach(t => t.addEventListener('ended', () => {
    logIssue('camera track ended');
    if (capture.recording) stopRecording();
    notice('The camera stopped. Another app may be using it.', 'Restart camera', restartCamera);
  }));
  async function restartCamera() {
    try {
      stream.getTracks().forEach(t => t.stop());
      stream = await openCamera();
      video.srcObject = stream;
      await video.play();
      watchCamera(stream);
    } catch (e) {
      notice((e as Error).message || 'The camera could not be restarted.', 'Try again', restartCamera);
    }
  }
  watchCamera(stream);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (capture.recording) stopRecording(); return; }
    // iOS pauses the camera video when the app is in the background.
    if (video.paused) video.play().catch(() => {});
    if (stream.getVideoTracks().every(t => t.readyState === 'ended')) restartCamera();
  });
  canvas.addEventListener('webglcontextlost', e => {
    e.preventDefault();
    logIssue('webgl context lost');
    notice('Your phone reset the graphics (usually low memory). Reload to put the mask back on.', 'Reload', () => location.reload());
  });

  // --- Photo, video, voice. ---
  const MAX_REC_S = 30;
  const recTime = $('recTime'), recBtn = $<HTMLButtonElement>('rec'), snapBtn = $<HTMLButtonElement>('snap');
  const preview = $('preview'), media = preview.querySelector('.media') as HTMLElement, prevMsg = $('prevMsg');
  const voice = new DoomVoice();
  let voiceOn = false, last: { blob: Blob; name: string } | null = null, audioStream: MediaStream | null = null;
  toggle('tVoice', v => (voiceOn = v));
  if (!Capture.canRecord()) recBtn.hidden = true;

  function show(blob: Blob, name: string, note = '') {
    last = { blob, name };
    const url = URL.createObjectURL(blob);
    media.replaceChildren();
    if (blob.type.startsWith('image')) {
      const img = document.createElement('img');
      img.src = url; img.alt = 'Your Doom photo';
      media.append(img);
    } else {
      const v = document.createElement('video');
      v.src = url; v.controls = true; v.playsInline = true; v.loop = true; v.autoplay = true;
      media.append(v);
    }
    prevMsg.textContent = note;
    preview.hidden = false;
    (window as any).__doom.lastCapture = { type: blob.type, size: blob.size };
  }
  $('pClose').addEventListener('click', () => {
    preview.hidden = true;
    media.querySelectorAll('img,video').forEach(el => URL.revokeObjectURL((el as HTMLImageElement).src));
    media.replaceChildren();
  });
  $('pSave').addEventListener('click', async () => {
    if (!last) return;
    const r = await saveOrShare(last.blob, last.name);
    prevMsg.textContent = r === 'downloaded' ? 'Saved to your downloads.' : r === 'shared' ? 'Done.' : '';
  });

  snapBtn.addEventListener('click', async () => {
    const flash = $('flash');
    flash.classList.add('on');
    requestAnimationFrame(() => requestAnimationFrame(() => flash.classList.remove('on')));
    const blob = await capture.photo();
    show(blob, `doom-${stamp()}.jpg`);
  });

  async function stopRecording() {
    if (!capture.recording) return;
    recBtn.setAttribute('aria-pressed', 'false');
    recTime.hidden = true;
    const blob = await capture.stop();
    audioStream?.getTracks().forEach(t => t.stop());
    voice.stop();
    audioStream = null;
    const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
    show(blob, `doom-${stamp()}.${ext}`);
  }
  recBtn.addEventListener('click', async () => {
    if (capture.recording) return stopRecording();
    if (voiceOn) voice.prime(); // iOS: audio must start inside the tap, before any await
    recBtn.disabled = true;
    let note = '';
    try {
      audioStream = voiceOn ? await voice.start() : await voice.plainMic();
    } catch (e) {
      console.warn('No microphone; recording without sound', e);
      audioStream = null;
      note = 'Recorded without sound (microphone not available).';
    }
    capture.start(audioStream);
    recBtn.disabled = false;
    recBtn.setAttribute('aria-pressed', 'true');
    recTime.textContent = '0:00';
    recTime.hidden = false;
    if (note) console.info(note);
  });

  requestAnimationFrame(tick);
}

