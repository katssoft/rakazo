import { contrastRatio } from "./bot-avatar-colors.js";
import { SHIPPED_BOT_AVATAR_CENTER } from "./bot-avatar-shapes.js";

/** Where a body sits in its view box and how wide it is, so one face fits every set. */
export interface AvatarFace {
  cx: number;
  cy: number;
  diameter: number;
}

export const SHIPPED_AVATAR_FACE: AvatarFace = {
  cx: SHIPPED_BOT_AVATAR_CENTER,
  cy: SHIPPED_BOT_AVATAR_CENTER,
  diameter: 228,
};

export const ORGANIC_AVATAR_FACE: AvatarFace = { cx: 0, cy: 0, diameter: 100 };

/** Degrees the eyes lean back: two short pills tipped like "\\ \\", as in Grok Bot. */
export const AVATAR_EYE_TILT = -24;

/** A round-joined outline in the body colour this share of the body wide: softens corners. */
export const AVATAR_BODY_ROUNDING = 0.08;

/** Eye size and placement as shares of the body width: a little up and right of centre. */
const EYE = { width: 0.105, height: 0.23, spacing: 0.21, dx: 0.05, dy: -0.08, rise: 0.025 };

export interface AvatarFaceEyes {
  cx: number;
  cy: number;
  rects: { x: number; y: number; width: number; height: number; rx: number }[];
}

/** The two pill eyes for a body; the right one sits a touch higher. */
export function avatarFaceEyes(face: AvatarFace): AvatarFaceEyes {
  const d = face.diameter;
  const cx = round(face.cx + EYE.dx * d);
  const cy = round(face.cy + EYE.dy * d);
  const width = round(EYE.width * d);
  const height = round(EYE.height * d);
  const half = (EYE.spacing * d) / 2;
  const rise = EYE.rise * d;
  return {
    cx,
    cy,
    rects: [-1, 1].map((side) => ({
      x: round(cx + side * half - width / 2),
      y: round(cy - height / 2 - side * rise),
      width,
      height,
      rx: round(width / 2),
    })),
  };
}

/** A steady lean per bot between -10 and 10 degrees, so bots sharing a body still differ. */
export function avatarBodyTilt(seed: number): number {
  return (Math.floor(seed / 7) % 21) - 10;
}

/** White eyes, as in Grok Bot, unless the body is so pale they would vanish. */
export function avatarFaceEyeInk(bodyHex: string): string {
  return contrastRatio(bodyHex, "#FFFFFF") < 1.5 ? "#1f1f1f" : "#ffffff";
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
