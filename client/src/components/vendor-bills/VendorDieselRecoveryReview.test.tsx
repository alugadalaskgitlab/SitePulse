// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { VendorDieselRecoveryReview } from "./VendorDieselRecoveryReview";

const days = [
  { date: "2026-05-05", actualDiesel: 30, rate: 90, amount: 2_700, rateDate: "2026-05-01" },
  { date: "2026-05-06", actualDiesel: 20, rate: 100, amount: 2_000, rateDate: "2026-05-06" },
];

describe("VendorDieselRecoveryReview", () => {
  it("shows day rates and amounts and lets the user accept, edit, or ignore with a reason", () => {
    const onDecision = vi.fn();
    const props = {
      testId: "vendor-diesel-recovery-test", days, suggestedAmount: 4_700, rateUnavailable: false,
      onDecision, onFinalAmount: vi.fn(), onRemarks: vi.fn(),
    };
    const view = render(<VendorDieselRecoveryReview {...props} />);
    expect(screen.getByText("30.00 L")).toBeTruthy();
    expect(screen.getByText("₹90.00 / L")).toBeTruthy();
    expect(screen.getByText("₹2700.00")).toBeTruthy();
    expect(screen.getByTestId("vendor-diesel-recovery-test-total").textContent).toContain("₹4700.00");
    fireEvent.click(screen.getByRole("button", { name: "Accept suggested" }));
    view.rerender(<VendorDieselRecoveryReview {...props} decision="edit" />);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByLabelText("Vendor diesel final recovery amount")).toBeTruthy();
    expect(screen.getByLabelText("Vendor diesel recovery reason")).toBeTruthy();
    view.rerender(<VendorDieselRecoveryReview {...props} decision="ignore" />);
    fireEvent.click(screen.getByRole("button", { name: "Ignore" }));
    expect(screen.getByLabelText("Vendor diesel ignore reason")).toBeTruthy();
    expect(onDecision.mock.calls.map(([decision]) => decision)).toEqual(["accept", "edit", "ignore"]);
  });

  it("keeps the accept action unavailable when any day's purchase rate is missing", () => {
    render(<VendorDieselRecoveryReview
      testId="vendor-diesel-unpriced" days={[{ date: "2026-05-05", actualDiesel: 4 }]}
      rateUnavailable suggestedAmount={undefined} onDecision={vi.fn()} onFinalAmount={vi.fn()} onRemarks={vi.fn()}
    />);
    expect(screen.getByText("Rate not available")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Accept suggested" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ignore" })).toBeTruthy();
  });

  it("shows the saved decision actor and system time", () => {
    render(<VendorDieselRecoveryReview
      testId="vendor-diesel-audit" days={days} suggestedAmount={4_700} rateUnavailable={false}
      decision="accept" decidedBy="Fixture Admin" decidedAt="2026-11-30T04:53:00.000Z"
      onDecision={vi.fn()} onFinalAmount={vi.fn()} onRemarks={vi.fn()}
    />);
    expect(screen.getByTestId("vendor-diesel-audit-decision-audit").textContent)
      .toContain("Decision recorded by Fixture Admin · 30 Nov 2026, 10:23 am");
  });
});
