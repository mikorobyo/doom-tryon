import { FaceLandmarker, FilesetResolver, type FaceLandmarkerResult } from '@mediapipe/tasks-vision';

export interface Tracker {
  landmarker: FaceLandmarker;
  delegate: 'GPU' | 'CPU';
}

/** Loads the face tracker from files bundled with the app (no CDN needed at runtime). */
export async function createTracker(onStatus: (s: string) => void): Promise<Tracker> {
  const base = new URL('./', document.baseURI).href;
  onStatus('Loading face tracker…');
  const fileset = await FilesetResolver.forVisionTasks(base + 'wasm');
  const opts = (delegate: 'GPU' | 'CPU') => ({
    baseOptions: { modelAssetPath: base + 'models/face_landmarker.task', delegate },
    runningMode: 'VIDEO' as const,
    numFaces: 1,
    outputFacialTransformationMatrixes: true,
    outputFaceBlendshapes: false,
    minFaceDetectionConfidence: 0.5,
    minFacePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
  try {
    const landmarker = await FaceLandmarker.createFromOptions(fileset, opts('GPU'));
    return { landmarker, delegate: 'GPU' };
  } catch (e) {
    console.warn('GPU delegate failed, falling back to CPU', e);
    onStatus('Loading face tracker (compatibility mode)…');
    const landmarker = await FaceLandmarker.createFromOptions(fileset, opts('CPU'));
    return { landmarker, delegate: 'CPU' };
  }
}

export type { FaceLandmarkerResult };
