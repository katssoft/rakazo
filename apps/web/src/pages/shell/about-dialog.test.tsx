// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { AboutDialog, buildDate } from "./about-dialog";

it("reads the build id as a UTC date", () => {
  expect(buildDate("20261217164103")?.toISOString()).toBe("2026-12-17T16:41:03.000Z");
  expect(buildDate("")).toBeNull();
});

it("shows the name, version, copy button and policy links", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<AboutDialog open onOpenChange={() => {}} />));
  const dialog = document.querySelector('[data-testid="about-dialog"]');
  expect(dialog?.textContent).toContain("AMD Bot");
  expect(dialog?.textContent).toContain("Version 1.0.3");
  expect(dialog?.textContent).toContain("Copy version info");
  expect(dialog?.textContent).not.toContain("Help");
  const links = [...(dialog?.querySelectorAll("a") ?? [])].map((a) => a.getAttribute("href"));
  expect(links).toEqual(["/privacy.html", "/privacy.html#terms"]);
  await act(async () => root.unmount());
  host.remove();
});
