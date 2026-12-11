import { describe, expect, it } from "vitest";
import {
  avatarBodyTilt,
  avatarFaceEyeInk,
  avatarFaceEyes,
  ORGANIC_AVATAR_FACE,
  SHIPPED_AVATAR_FACE,
} from "./avatar-face.js";

describe("Grok-style avatar face", () => {
  it("puts two equal pill eyes up and right of the body's centre, the right one higher", () => {
    for (const face of [SHIPPED_AVATAR_FACE, ORGANIC_AVATAR_FACE]) {
      const eyes = avatarFaceEyes(face);
      expect(eyes.cx).toBeGreaterThan(face.cx);
      expect(eyes.cy).toBeLessThan(face.cy);
      const [left, right] = eyes.rects;
      expect(left!.width).toBe(right!.width);
      expect(left!.height).toBeGreaterThan(left!.width * 2);
      expect(right!.x).toBeGreaterThan(left!.x + left!.width);
      expect(right!.y).toBeLessThan(left!.y);
    }
  });

  it("leans each bot between -10 and 10 degrees, the same every time", () => {
    for (let seed = 0; seed < 500; seed++) {
      const tilt = avatarBodyTilt(seed);
      expect(tilt).toBeGreaterThanOrEqual(-10);
      expect(tilt).toBeLessThanOrEqual(10);
      expect(avatarBodyTilt(seed)).toBe(tilt);
    }
  });

  it("keeps eyes white except on a near-white body", () => {
    expect(avatarFaceEyeInk("#F59E0B")).toBe("#ffffff");
    expect(avatarFaceEyeInk("#111111")).toBe("#ffffff");
    expect(avatarFaceEyeInk("#FAFAFA")).toBe("#1f1f1f");
  });
});
