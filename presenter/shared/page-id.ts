/**
 * A presenter page load's own id (`client/page-id.ts`'s `PAGE_ID`, `page-<uuid>`): the snapshot store keeps a page's
 * stills under it, and the presenter channel addresses a page's commands to it. One form for both.
 */
export const PAGE_FORM = /^[A-Za-z0-9-]{16,64}$/;
