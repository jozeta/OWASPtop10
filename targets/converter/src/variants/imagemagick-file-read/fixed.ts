// Fixed: the image service upgraded ImageMagick to 7.1.2-25, past CVE-2022-44268 (fixed in 7.1.0-52). A `profile`
// text chunk is now copied as plain text, and no file is read.
import type { ConvertMode } from "../../convert.ts";

export const fixed: ConvertMode = {
  magick: "/opt/imagemagick-7.1.2-25/bin/magick",
  scrub: [],
};
