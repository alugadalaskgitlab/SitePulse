// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";

const state = vi.hoisted(() => ({ isOwner: true }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryKey }: any) => ({
    data: queryKey[0] === "/api/plant-module/mix-templates" ? [{
      id: 3, name: "Fixture mix", mixType: "BC", bitumenPercent: 5, ldoNorm: 6,
    }] : [],
    isLoading: false,
  }),
  useMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    isOwner: state.isOwner, user: { isOwner: state.isOwner },
    sectionCan: () => true, featureCan: () => true,
  }),
}));
vi.mock("@/lib/queryClient", () => ({
  apiRequest: vi.fn(), queryClient: { invalidateQueries: vi.fn() },
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/lib/featureFlags", () => ({
  useFeatureFlags: () => ({ companyName: "Fixture company", companyShortName: "Fixture" }),
}));
vi.mock("@/hooks/use-origin", () => ({ useOrigin: () => ({ appendPlantContext: (path: string) => path }) }));

import { MixTemplateMaster } from "../client/src/pages/Plant";

beforeEach(() => {
  state.isOwner = true;
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
});
afterEach(cleanup);

describe("STOCK-SYNC-01 mix-template rebuild placement", () => {
  it("shows rebuild only while an Owner edits an existing template", () => {
    render(<MixTemplateMaster />);
    expect(screen.queryByTestId("mix-template-rebuild")).toBeNull();
    fireEvent.click(screen.getByTestId("button-add-mix-template"));
    expect(screen.queryByTestId("mix-template-rebuild")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByTestId("button-edit-template-3"));
    const rebuild = screen.getByTestId("button-edit-template-rebuild");
    expect(rebuild.closest("a")?.getAttribute("href")).toBe("/plant/ledger-rebuild?template=3");
    expect(screen.getByText("Use only after correcting a mix %. Recalculates past dispatches of this mix.")).toBeTruthy();
  });

  it("does not offer rebuild to a non-Owner even with normal master edit access", () => {
    state.isOwner = false;
    render(<MixTemplateMaster />);
    fireEvent.click(screen.getByTestId("button-edit-template-3"));
    expect(screen.queryByTestId("mix-template-rebuild")).toBeNull();
    expect(screen.queryByRole("button", { name: /rebuild ledger/i })).toBeNull();
  });

  it("removes the alternative Stores hub maintenance entry points", () => {
    const source = readFileSync("client/src/pages/StoresHub.tsx", "utf8");
    expect(source).not.toContain('data-testid="tile-dispatch-ledger-rebuild"');
    expect(source).not.toContain('data-testid="tile-stock-reassignment"');
  });
});
