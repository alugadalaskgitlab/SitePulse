import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useUpload } from "@/hooks/use-upload";
import type { TankDipPhoto } from "@shared/tankBookStock";

/** Receipt evidence uses a live camera stream, never a file/gallery input. */
export function TankDipCamera({ value, onChange, onBusyChange, required = false, disabled = false }: {
  value: TankDipPhoto | null; onChange(value: TankDipPhoto): void; required?: boolean; disabled?: boolean;
  onBusyChange?(busy: boolean): void;
}) {
  const { uploadFile } = useUpload();
  const [stream, setStream] = useState<MediaStream | null>(null), [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const video = useRef<HTMLVideoElement>(null), live = useRef<MediaStream | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; live.current?.getTracks().forEach(track => track.stop()); onBusyChange?.(false); };
  }, []);
  useEffect(() => { if (video.current && stream) video.current.srcObject = stream; }, [stream]);
  const stop = () => {
    live.current?.getTracks().forEach(track => track.stop()); live.current = null; setStream(null); setReady(false); onBusyChange?.(false);
  };
  const open = async () => {
    setError(""); setBusy(true); onBusyChange?.(true);
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("The camera is unavailable. Use a device/browser with camera access.");
      const media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
      if (!mounted.current) { media.getTracks().forEach(track => track.stop()); return; }
      live.current = media; setStream(media);
    } catch (failure: any) { if (mounted.current) { setError(failure.message || "Could not open the camera. Allow camera access and try again."); onBusyChange?.(false); } }
    finally { if (mounted.current) setBusy(false); }
  };
  const capture = async () => {
    if (!video.current || !ready) return;
    setBusy(true); setError("");
    try {
      const canvas = document.createElement("canvas"), source = video.current;
      const scale = Math.min(1, 1600 / source.videoWidth);
      canvas.width = Math.round(source.videoWidth * scale); canvas.height = Math.round(source.videoHeight * scale);
      const context = canvas.getContext("2d");
      if (!context || !canvas.width || !canvas.height) throw new Error("The camera is not ready. Try again.");
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
      const capturedAt = new Date().toISOString();
      const fontSize = Math.max(14, Math.round(canvas.width / 55));
      context.fillStyle = "rgba(0,0,0,0.7)"; context.fillRect(0, canvas.height - fontSize * 2.2, canvas.width, fontSize * 2.2);
      context.fillStyle = "white"; context.font = `${fontSize}px sans-serif`;
      context.fillText(new Date(capturedAt).toLocaleString(), fontSize / 2, canvas.height - fontSize / 2);
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(
        value => value ? resolve(value) : reject(new Error("Could not capture the photo.")), "image/jpeg", 0.85));
      const fileName = `tank-dip-${Date.now()}.jpg`, file = new File([blob], fileName, { type: "image/jpeg" });
      const uploaded = await uploadFile(file);
      if (!uploaded) throw new Error("Photo upload failed. Try again before saving the dip.");
      if (mounted.current) {
        onChange({ objectPath: uploaded.objectPath, fileName, mimeType: file.type, fileSize: file.size, capturedAt, source: "camera" });
        stop();
      }
    } catch (failure: any) { if (mounted.current) setError(failure.message || "Could not capture/upload the photo."); }
    finally { if (mounted.current) setBusy(false); }
  };
  return <div className="space-y-2 text-sm" data-testid="tank-dip-camera">
    <p>Dip-stick photo {required ? "(required for Receipt)" : "(optional)"}</p>
    {value && <div><img className="max-h-48 w-full rounded object-contain" src={value.objectPath} alt="Dip-stick photo" />
      <p className="text-xs text-muted-foreground">Taken {new Date(value.capturedAt).toLocaleString()}</p></div>}
    {stream ? <>
      <video ref={video} autoPlay muted playsInline className="max-h-64 w-full rounded" aria-label="Live dip-stick camera" onCanPlay={() => setReady(true)} />
      <div className="flex gap-2"><Button type="button" disabled={busy || disabled || !ready} onClick={() => void capture()}>Capture photo</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={stop}>Cancel camera</Button></div>
    </> : <Button type="button" variant="outline" disabled={busy || disabled} onClick={() => void open()}>{busy ? "Opening camera…" : value ? "Retake dip-stick photo" : "Take dip-stick photo"}</Button>}
    {busy && stream && <p>Saving photo…</p>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
