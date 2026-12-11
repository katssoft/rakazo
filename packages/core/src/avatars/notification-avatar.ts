import { BotAvatarValueSchema, isBotAvatarFileUrl, parseBotAvatarValue } from "@rakazo/contracts";
import { lightTokens } from "@rakazo/ui-tokens";
import type { AvatarFace } from "./avatar-face.js";
import {
  AVATAR_BODY_ROUNDING,
  AVATAR_EYE_TILT,
  avatarBodyTilt,
  avatarFaceEyeInk,
  avatarFaceEyes,
  ORGANIC_AVATAR_FACE,
  SHIPPED_AVATAR_FACE,
} from "./avatar-face.js";
import {
  avatarIdentitySeed,
  ORGANIC_AVATAR_VIEWBOX,
  organicAvatarEyeTilt,
  organicAvatarPath,
} from "./avatar-shape.js";
import { resolvePersonaColorDef } from "./bot-avatar-colors.js";
import { SHIPPED_BOT_AVATAR_VIEWBOX, shippedBotAvatarShapePath } from "./bot-avatar-shapes.js";
import {
  LOGO_AVATAR_BODY_Y,
  LOGO_AVATAR_EYES,
  LOGO_AVATAR_VIEWBOX,
  LOGO_BODY_PATH,
  logoAvatarEyeInk,
} from "./logo-avatar-art.js";
import { logoAvatarTraits } from "./logo-avatar-traits.js";

/** A static notification portrait, with the same identity, saved photo and silhouette as chat. */
export function notificationAvatarSource(bot: {
  id: string;
  color: string;
  avatarSet?: string | null;
}): string {
  if (isBotAvatarFileUrl(bot.color)) return bot.color;
  const parsed = BotAvatarValueSchema.safeParse(bot.color).success
    ? parseBotAvatarValue(bot.color)
    : null;
  if (parsed?.kind === "image") return parsed.imageUrl;
  const color = resolvePersonaColorDef(
    bot.id,
    parsed && "color" in parsed ? parsed.color : bot.color,
  ).hex;
  let viewBox: string;
  let body: string;
  if (parsed?.kind === "shape") {
    viewBox = SHIPPED_BOT_AVATAR_VIEWBOX;
    const seed = avatarIdentitySeed(bot.id);
    body = mascot(
      shippedBotAvatarShapePath(parsed.shapeIndex),
      color,
      SHIPPED_AVATAR_FACE,
      seed,
      0,
    );
  } else if (bot.avatarSet === "rakazo") {
    const fill = logoAvatarTraits(bot.id, color).color;
    const { width, height, leftCx, rightCx, cy } = LOGO_AVATAR_EYES;
    const eyes = [leftCx, rightCx]
      .map((cx) => `<ellipse cx="${cx}" cy="${cy}" rx="${width / 2}" ry="${height / 2}"/>`)
      .join("");
    viewBox = LOGO_AVATAR_VIEWBOX;
    body = `<g transform="translate(0 ${LOGO_AVATAR_BODY_Y})"><path d="${LOGO_BODY_PATH}" fill="${fill}"/><g fill="${logoAvatarEyeInk(fill, lightTokens)}">${eyes}</g></g>`;
  } else {
    const seed = avatarIdentitySeed(bot.id);
    viewBox = ORGANIC_AVATAR_VIEWBOX;
    body = mascot(
      organicAvatarPath(seed),
      color,
      ORGANIC_AVATAR_FACE,
      seed,
      organicAvatarEyeTilt(seed),
    );
  }
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="${viewBox}">${body}</svg>`)}`;
}

/** The chat mascot as static markup: tilted, soft-cornered body and Grok-style pill eyes. */
function mascot(path: string, color: string, face: AvatarFace, seed: number, eyeTilt: number) {
  const eyes = avatarFaceEyes(face);
  const rects = eyes.rects
    .map(
      ({ x, y, width, height, rx }) =>
        `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${rx}"/>`,
    )
    .join("");
  const stroke = face.diameter * AVATAR_BODY_ROUNDING;
  return `<g transform="rotate(${avatarBodyTilt(seed)} ${face.cx} ${face.cy})"><path d="${path}" fill="${color}" stroke="${color}" stroke-width="${stroke}" stroke-linejoin="round"/></g><g transform="rotate(${AVATAR_EYE_TILT + eyeTilt} ${eyes.cx} ${eyes.cy})"><g fill="${avatarFaceEyeInk(color)}">${rects}</g></g>`;
}
