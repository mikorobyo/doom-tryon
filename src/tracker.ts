import { FaceLandmarker, FilesetResolver, ImageSegmenter, PoseLandmarker, type FaceLandmarkerResult } from '@mediapipe/tasks-vision';

type Fileset = Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>;

export interface Tracker {
  landmarker: FaceLandmarker;
  delegate: 'GPU' | 'CPU';
  fileset: Fileset;
}

const base = () => new URL('./', document.baseURI).href;

/** Tries the GPU first, then the CPU (older phones, blocked WebGL). */
async function withFallback<T>(make: (d: 'GPU' | 'CPU') => Promise<T>): Promise<{ task: T; delegate: 'GPU' | 'CPU' }> {
  try {
    return { task: await make('GPU'), delegate: 'GPU' };
  } catch (e) {
    console.warn('GPU delegate failed, falling back to CPU', e);
    return { task: await make('CPU'), delegate: 'CPU' };
  }
}

/** Loads the face tracker from files bundled with the app (no CDN needed at runtime). */
export async function createTracker(onStatus: (s: string) => void, faceModel?: Uint8Array): Promise<Tracker> {
  onStatus('Starting the face tracker…');
  const fileset = await FilesetResolver.forVisionTasks(base() + 'wasm');
  const { task, delegate } = await withFallback(d => FaceLandmarker.createFromOptions(fileset, {
    baseOptions: faceModel ? { modelAssetBuffer: faceModel, delegate: d } : { modelAssetPath: base() + 'models/face_landmarker.task', delegate: d },
    runningMode: 'VIDEO',
    numFaces: 1,
    outputFacialTransformationMatrixes: true,
    outputFaceBlendshapes: false,
    minFaceDetectionConfidence: 0.5,
    minFacePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  }));
  return { landmarker: task, delegate, fileset };
}

export interface Segmenters { hair: ImageSegmenter; person: ImageSegmenter }

/** Hair (0.8 MB) and person/background (0.25 MB) segmenters, for hiding hair outside the hood. */
export async function createSegmenters(fileset: Fileset): Promise<Segmenters> {
  const make = (file: string) => withFallback(d => ImageSegmenter.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: base() + 'models/' + file, delegate: d },
    runningMode: 'VIDEO',
    outputConfidenceMasks: true,
    outputCategoryMask: false,
  }));
  const [hair, person] = await Promise.all([make('hair_segmenter.tflite'), make('selfie_segmenter.tflite')]);
  return { hair: hair.task, person: person.task };
}

/** Body tracking (lite, 5.8 MB) for the shoulders; loaded after the face tracker is running. */
export async function createPose(fileset: Fileset): Promise<PoseLandmarker> {
  const { task } = await withFallback(d => PoseLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: base() + 'models/pose_landmarker_lite.task', delegate: d },
    runningMode: 'VIDEO',
    numPoses: 1,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  }));
  return task;
}

export type { FaceLandmarkerResult };
