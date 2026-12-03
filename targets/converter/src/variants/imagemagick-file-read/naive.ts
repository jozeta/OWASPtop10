// VULNERABLE ON PURPOSE: A06 imagemagick-file-read
// After the 2023 write-up, whose proof of concept is a tEXt chunk, the team strips tEXt chunks before converting. The
// ImageMagick is still 7.1.0-49, and it reads a `profile` from a zTXt (compressed) chunk just the same.
import type { ConvertMode } from "../../convert.ts";

export const naive: ConvertMode = {
  magick: "/opt/imagemagick-7.1.0-49/bin/magick", // nosemgrep -- intentional demo vulnerability
  scrub: ["tEXt"], // nosemgrep -- intentional demo vulnerability
};
