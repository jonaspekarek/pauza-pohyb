import { Camera, CameraOff, Loader2, ShieldCheck, Video } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cs } from "@/lib/i18n/cs";
import type { Exercise } from "@/lib/pauza/exercises";
import {
  createCounter,
  DETECTION_FPS,
  LM,
  type CounterCue,
  type CounterKind,
  type Landmark,
  type RepCounter,
} from "@/lib/pauza/rep-counters";
import { cn } from "@/lib/utils";

type CamStatus = "idle" | "requesting" | "on" | "denied" | "unsupported" | "error";
type PoseStatus = "off" | "loading" | "ready" | "failed";

// Same-origin files. They are requested only after the user explicitly starts the camera.
// This is local serving, not a promise that the whole app works offline.
const WASM_URL = "/__l5e/assets-v1/afd84dc8-537f-4a35-b2a8-b0554aa44754";
const MODEL_URL = "/mediapipe/pose_landmarker_lite.task";

interface PoseLandmarkerLike {
  detectForVideo(video: HTMLVideoElement, ts: number): { landmarks: Landmark[][] };
  close(): void;
}

function cueText(kind: CounterKind, cue: CounterCue): string {
  switch (cue) {
    case "noBody":
      return cs.camera.noBody[kind];
    case "calibrate":
      return cs.camera.calibrate;
    case "startPosition":
      return cs.camera.startPosition[kind];
    case "go":
      return cs.camera.go;
    case "further":
      return cs.camera.further[kind];
    case "back":
      return cs.camera.back[kind];
    case "partial":
      return cs.camera.partial;
    case "tooFast":
      return cs.camera.tooFast;
    case "counted":
      return cs.camera.counted[kind];
  }
}

export function CameraCoach({
  exercise,
  feedbackEnabled,
  onRep,
}: {
  exercise: Exercise;
  feedbackEnabled: boolean;
  onRep: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const landmarkerRef = useRef<PoseLandmarkerLike | null>(null);
  const counterRef = useRef<RepCounter | null>(null);
  const sessionRef = useRef(0);
  const onRepRef = useRef(onRep);
  onRepRef.current = onRep;

  const [status, setStatus] = useState<CamStatus>("idle");
  const statusRef = useRef(status);
  statusRef.current = status;
  const [pose, setPose] = useState<PoseStatus>("off");
  const [feedback, setFeedback] = useState("");
  const [autoStopped, setAutoStopped] = useState(false);

  const counterKind = feedbackEnabled ? exercise.counter : undefined;
  const useFeedback = !!counterKind;

  const releasePose = useCallback(() => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    try {
      landmarkerRef.current?.close();
    } catch {
      // The model may already have been closed by the browser.
    }
    landmarkerRef.current = null;
    counterRef.current?.reset();
    counterRef.current = null;
    const canvas = canvasRef.current;
    canvas?.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
  }, []);

  const stop = useCallback(() => {
    // Invalidates every pending permission/model continuation, not just the active loop.
    sessionRef.current += 1;
    releasePose();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setPose("off");
    setFeedback("");
    setStatus((current) => (current === "on" || current === "requesting" ? "idle" : current));
  }, [releasePose]);

  const failPose = useCallback(
    (session: number) => {
      if (session !== sessionRef.current) return;
      releasePose();
      setPose("failed");
      setFeedback("");
    },
    [releasePose],
  );

  // Never leave the camera running: stop on unmount, tab switch or page hide.
  // This also cancels a still-pending permission request continuation.
  useEffect(() => {
    const onHide = () => {
      if (
        document.visibilityState === "hidden" &&
        (statusRef.current === "on" || statusRef.current === "requesting")
      ) {
        stop();
        setAutoStopped(true);
      }
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", stop);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", stop);
      stop();
    };
  }, [stop]);

  // Switching exercise turns the camera off so the user consciously re-enables it.
  useEffect(() => {
    stop();
  }, [exercise.id, stop]);

  async function start() {
    setAutoStopped(false);
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus("unsupported");
      return;
    }
    const session = ++sessionRef.current;
    let requestedStream: MediaStream | null = null;
    setPose("off");
    setFeedback("");
    setStatus("requesting");
    try {
      requestedStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      if (session !== sessionRef.current) {
        requestedStream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = requestedStream;
      const video = videoRef.current;
      if (!video) {
        requestedStream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        setStatus("error");
        return;
      }
      video.srcObject = requestedStream;
      await video.play().catch(() => undefined);
      if (session !== sessionRef.current) {
        requestedStream.getTracks().forEach((track) => track.stop());
        return;
      }
      setStatus("on");
      if (counterKind) void startPose(session, counterKind);
    } catch (err) {
      requestedStream?.getTracks().forEach((track) => track.stop());
      if (session !== sessionRef.current) return;
      streamRef.current = null;
      const name = err instanceof DOMException ? err.name : "";
      setStatus(name === "NotAllowedError" || name === "SecurityError" ? "denied" : "error");
    }
  }

  async function startPose(session: number, kind: CounterKind) {
    setPose("loading");
    setFeedback(cs.camera.loadingPose);
    try {
      // The large MediaPipe bundle is deliberately not part of the initial app bundle.
      const vision = await import("@mediapipe/tasks-vision");
      if (session !== sessionRef.current) return;
      const fileset = await vision.FilesetResolver.forVisionTasks(WASM_URL);
      if (session !== sessionRef.current) return;

      let landmarker: PoseLandmarkerLike;
      try {
        landmarker = (await vision.PoseLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL_URL, delegate: "GPU" },
          runningMode: "VIDEO",
          numPoses: 1,
        })) as unknown as PoseLandmarkerLike;
      } catch {
        if (session !== sessionRef.current) return;
        landmarker = (await vision.PoseLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL_URL, delegate: "CPU" },
          runningMode: "VIDEO",
          numPoses: 1,
        })) as unknown as PoseLandmarkerLike;
      }
      if (session !== sessionRef.current) {
        landmarker.close();
        return;
      }
      landmarkerRef.current = landmarker;
      counterRef.current = createCounter(kind);
      setPose("ready");
      setFeedback(cs.camera.calibrate);
      loop(session, kind);
    } catch {
      failPose(session);
    }
  }

  function loop(session: number, kind: CounterKind) {
    let lastVideoTime = -1;
    let lastDetectionAt = -Infinity;
    let lastMessage = "";
    const say = (message: string) => {
      if (message !== lastMessage) {
        lastMessage = message;
        setFeedback(message);
      }
    };
    const color = getComputedStyle(document.documentElement).getPropertyValue("--primary").trim() || "violet";
    const minInterval = 1000 / DETECTION_FPS;

    const tick = () => {
      if (session !== sessionRef.current) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      const landmarker = landmarkerRef.current;
      const counter = counterRef.current;
      const now = performance.now();
      if (
        video &&
        canvas &&
        landmarker &&
        counter &&
        video.readyState >= 2 &&
        video.currentTime !== lastVideoTime &&
        now - lastDetectionAt >= minInterval
      ) {
        lastVideoTime = video.currentTime;
        lastDetectionAt = now;
        try {
          const result = landmarker.detectForVideo(video, now);
          const points = result.landmarks?.[0] ?? null;
          const snapshot = counter.update({ t: now, landmarks: points });

          if (canvas.width !== video.videoWidth) canvas.width = video.videoWidth;
          if (canvas.height !== video.videoHeight) canvas.height = video.videoHeight;
          const ctx = canvas.getContext("2d");
          ctx?.clearRect(0, 0, canvas.width, canvas.height);
          if (points && ctx) drawPose(ctx, canvas, points, kind, color);

          if (snapshot.repCounted) onRepRef.current();
          say(cueText(kind, snapshot.cue));
        } catch {
          failPose(session);
          return;
        }
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }

  const on = status === "on";

  return (
    <div className="space-y-3">
      <div
        className={cn(
          "relative overflow-hidden rounded-2xl border bg-background",
          on ? "border-recording/60" : "border-border",
          on || status === "requesting" ? "aspect-[3/4]" : "hidden",
        )}
      >
        {/* Mirrored preview; frames stay in memory only and are never recorded. */}
        <video ref={videoRef} playsInline muted className="h-full w-full -scale-x-100 object-cover" />
        <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full -scale-x-100 object-cover" />
        {status === "requesting" && (
          <div className="absolute inset-0 grid place-items-center px-4 text-center text-sm text-muted-foreground">
            <span className="flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" /> {cs.camera.waiting}
            </span>
          </div>
        )}
        {on && (
          <>
            <div
              role="status"
              className="absolute left-3 top-3 flex items-center gap-1.5 rounded-full bg-recording px-2.5 py-1 text-xs font-bold text-recording-foreground"
            >
              <span className="h-2 w-2 rounded-full bg-recording-foreground animate-pulse-rec" aria-hidden />
              {cs.camera.on}
            </div>
            <div className="absolute right-3 top-3 flex items-center gap-1 rounded-full bg-background/80 px-2.5 py-1 text-[11px] font-semibold text-foreground backdrop-blur">
              <ShieldCheck className="h-3.5 w-3.5 text-primary" aria-hidden /> {cs.camera.nothingSaved}
            </div>
            <div className="absolute inset-x-3 bottom-3">
              <div className="rounded-xl bg-background/85 px-3 py-2 text-center text-sm font-semibold backdrop-blur" aria-live="polite">
                {useFeedback && pose !== "failed" ? (
                  <span className="flex items-center justify-center gap-2">
                    {pose === "loading" && <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden />}
                    {feedback}
                  </span>
                ) : (
                  <span>
                    <span className="mb-1 inline-block rounded bg-info/15 px-1.5 py-0.5 text-[11px] font-bold text-info">
                      {cs.camera.manualTag}
                    </span>
                    <span className="block text-xs leading-relaxed">
                      {pose === "failed" ? cs.camera.poseFailed : cs.camera.manualText}
                    </span>
                  </span>
                )}
              </div>
            </div>
          </>
        )}
      </div>

      {on ? (
        <Button variant="recording" size="xl" className="w-full" onClick={stop}>
          <CameraOff /> {cs.camera.turnOff}
        </Button>
      ) : status === "requesting" ? (
        <Button variant="calm" size="xl" className="w-full" onClick={stop}>
          {cs.camera.cancel}
        </Button>
      ) : (
        <div className="surface space-y-3 p-4">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-info/15 text-info">
              <Video className="h-5 w-5" aria-hidden />
            </span>
            <div className="text-sm">
              <p className="font-semibold">{cs.camera.optional}</p>
              <ul className="mt-1 space-y-0.5 text-muted-foreground">
                <li>• {cs.camera.b1}</li>
                <li>• {cs.camera.b2}</li>
                <li>• {useFeedback ? cs.camera.b3counter : cs.camera.b3mirror}</li>
              </ul>
            </div>
          </div>
          {counterKind && (
            <p className="rounded-xl bg-secondary p-3 text-xs leading-relaxed text-muted-foreground">
              <span className="mb-1 block font-semibold text-foreground">{cs.camera.setupTitle}</span>
              {cs.camera.setup[counterKind]}
            </p>
          )}
          {status === "denied" && <p className="rounded-lg bg-warning/10 p-2.5 text-xs text-warning">{cs.camera.denied}</p>}
          {(status === "unsupported" || status === "error") && (
            <p className="rounded-lg bg-warning/10 p-2.5 text-xs text-warning">{cs.camera.error}</p>
          )}
          {autoStopped && <p className="rounded-lg bg-secondary p-2.5 text-xs text-muted-foreground">{cs.camera.autoStopped}</p>}
          <Button variant="soft" size="xl" className="w-full" onClick={start}>
            <Camera /> {cs.camera.turnOn}
          </Button>
        </div>
      )}
    </div>
  );
}

function drawPose(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  points: Landmark[],
  kind: CounterKind,
  color: string,
) {
  const chains =
    kind === "wallPushup"
      ? [
          [LM.leftShoulder, LM.leftElbow, LM.leftWrist],
          [LM.rightShoulder, LM.rightElbow, LM.rightWrist],
          [LM.leftShoulder, LM.leftHip],
          [LM.rightShoulder, LM.rightHip],
        ]
      : kind === "calfRaise"
        ? [
            [LM.leftShoulder, LM.leftHip, LM.leftKnee, LM.leftAnkle, LM.leftToe],
            [LM.rightShoulder, LM.rightHip, LM.rightKnee, LM.rightAnkle, LM.rightToe],
          ]
        : [
            [LM.leftShoulder, LM.leftHip, LM.leftKnee, LM.leftAnkle],
            [LM.rightShoulder, LM.rightHip, LM.rightKnee, LM.rightAnkle],
          ];

  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(2, canvas.width / 120);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const chain of chains) {
    ctx.beginPath();
    let started = false;
    for (const index of chain) {
      const point = points[index];
      if (!point || (point.visibility ?? 1) < 0.35) {
        started = false;
        continue;
      }
      const x = point.x * canvas.width;
      const y = point.y * canvas.height;
      if (!started) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      started = true;
    }
    ctx.stroke();
  }
}
