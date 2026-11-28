// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ExpectedTankStock, savedTankDipMessage } from "../client/src/components/ExpectedTankStock";
import { TankDipCamera } from "../client/src/components/TankDipCamera";
const fx = vi.hoisted(() => ({
  owner: false, verify: false, upload: vi.fn(), rows: [] as any[],
}));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ user: { isOwner: fx.owner }, featureCan: () => fx.verify }) }));
vi.mock("@tanstack/react-query", () => ({ useQuery: () => ({ data: fx.rows }) }));
vi.mock("@/hooks/use-upload", () => ({ useUpload: () => ({ uploadFile: fx.upload }) }));
const row = { tank: 1, kind: "bitumen", checker: true, dipDue: true, expected: 16.2, expectedDip: 86,
  received: 5, used: 1, latest: { date: "2026-11-28", time: "08:00" } };
afterEach(() => { cleanup(); fx.owner = false; fx.verify = false; fx.rows = []; vi.restoreAllMocks(); vi.unstubAllGlobals(); fx.upload.mockReset(); });
it.each(["Owner", "Verify", "Operator"])("shows the expected line only for %s with checker permission", role => {
  fx.owner = role === "Owner"; fx.verify = role === "Verify"; fx.rows = [row]; // includes a stale checker cache deliberately
  render(<ExpectedTankStock kind="bitumen" tank={1} plantName="Plant A" />);
  if (role === "Operator") {
    expect(screen.queryByText(/Expected now/)).toBeNull();
    expect(screen.getByText("Dip due for Tank 1")).toBeTruthy();
  } else {
    expect(screen.getByText(/Expected now: 16.200 MT, about 86.0 cm/)).toBeTruthy();
    expect(screen.getByText(/\+5.000 MT received\/decanted, −1.000 MT used/)).toBeTruthy();
  }
});
it("never shows expected figures while the entry dialog is active, even to the Owner", () => {
  fx.owner = true; fx.rows = [row];
  const page = render(<ExpectedTankStock kind="bitumen" tank={1} plantName="Plant A" active={false} />);
  expect(page.container.textContent).toBe("");
});
it("does not show a dip-due notice without an unmeasured receipt or decant", () => {
  fx.rows = [{ ...row, checker: false, dipDue: false }];
  const page = render(<ExpectedTankStock kind="bitumen" tank={1} plantName="Plant A" />);
  expect(page.container.textContent).toBe("");
});
it("uses only saved, authorized comparison results in the success message", () => {
  expect(savedTankDipMessage("bitumen", { depthCm: 70, weightKg: 12000 })).toEqual({ title: "Saved" });
  expect(savedTankDipMessage("bitumen", { depthCm: 70, weightKg: 12000, expectedComparison: { difference: -0.25 } }))
    .toEqual({ title: "Saved: 70 cm = 12.000 MT.", description: "0.250 MT less than expected" });
  expect(savedTankDipMessage("ldo", { depthCm: 70, volumeLiters: 1500, expectedComparison: { difference: 100 } }))
    .toEqual({ title: "Saved: 70 cm = 1500.0 L.", description: "100.0 L more than expected" });
});
it("takes and timestamps a live-camera photo through the existing upload flow; no gallery input exists", async () => {
  const stop = vi.fn(), getUserMedia = vi.fn(async () => ({ getTracks: () => [{ stop }] }));
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  const context = { drawImage: vi.fn(), fillRect: vi.fn(), fillText: vi.fn(), fillStyle: "", font: "" };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as any);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(callback => callback(new Blob(["image"], { type: "image/jpeg" })));
  fx.upload.mockResolvedValue({ objectPath: "/objects/uploads/photo" });
  const change = vi.fn(), busy = vi.fn();
  const page = render(<TankDipCamera value={null} onChange={change} onBusyChange={busy} required />);
  expect(page.container.querySelector('input[type="file"]')).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Take dip-stick photo" }));
  const video = await screen.findByLabelText("Live dip-stick camera");
  Object.defineProperty(video, "videoWidth", { value: 640 });
  Object.defineProperty(video, "videoHeight", { value: 480 });
  fireEvent.canPlay(video);
  fireEvent.click(screen.getByRole("button", { name: "Capture photo" }));
  await waitFor(() => expect(change).toHaveBeenCalledWith(expect.objectContaining({
    source: "camera", objectPath: "/objects/uploads/photo", mimeType: "image/jpeg", capturedAt: expect.stringMatching(/T.*Z$/),
  })));
  expect(getUserMedia).toHaveBeenCalledWith({ video: { facingMode: { ideal: "environment" } }, audio: false });
  expect(fx.upload.mock.calls[0][0]).toBeInstanceOf(File);
  expect(context.fillText).toHaveBeenCalled(); expect(stop).toHaveBeenCalled();
  expect(busy).toHaveBeenLastCalledWith(false);
});
it("reports denied camera access without falling back to gallery uploads", async () => {
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: vi.fn().mockRejectedValue(new Error("Camera permission denied")) } });
  const change = vi.fn();
  const page = render(<TankDipCamera value={null} onChange={change} required />);
  fireEvent.click(screen.getByRole("button", { name: "Take dip-stick photo" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Camera permission denied");
  expect(page.container.querySelector('input[type="file"]')).toBeNull();
  expect(change).not.toHaveBeenCalled(); expect(fx.upload).not.toHaveBeenCalled();
});
