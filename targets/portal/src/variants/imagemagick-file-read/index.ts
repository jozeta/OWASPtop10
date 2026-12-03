// The imagemagick-file-read lesson's portal pages (A06): the same router in every mode. What differs per mode is the
// image service's ImageMagick, which the converter's mode files name (`/convert/<mode>`).
import type { Mode } from "../../../../../packages/trace/src/types.ts";
import type { ModeFactory } from "../index.ts";
import { avatarRouter } from "./avatar.ts";

export const IMAGEMAGICK_VARIANTS: Record<string, Partial<Record<Mode, ModeFactory>>> = {
  "imagemagick-file-read": { vulnerable: avatarRouter, naive: avatarRouter, fixed: avatarRouter },
};
