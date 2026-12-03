// VULNERABLE ON PURPOSE: A06 imagemagick-file-read
// The image service's ImageMagick is 7.1.0-49, inside CVE-2022-44268: a PNG text chunk named `profile` makes it read
// the file the chunk names and embed it, hex-encoded, in the thumbnail it writes.
import type { ConvertMode } from "../../convert.ts";

export const vulnerable: ConvertMode = {
  magick: "/opt/imagemagick-7.1.0-49/bin/magick", // nosemgrep -- intentional demo vulnerability
  scrub: [],
};
