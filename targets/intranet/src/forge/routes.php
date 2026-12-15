<?php
declare(strict_types=1);

// The CI/CD lab's IT pages (P-F13), the same in every mode of every CI/CD lesson (the registry maps each mode here):
// Code (`it/code`), Pipelines (`it/pipelines`, `it/pipelines/<n>`, `it/pipelines/latest`), the Audit log (`ops/logs`,
// Nordvik Ops · Logs, P-F7) and Service status (`it/status`). GET only: the pages only read the forge. The decisions a
// lesson teaches are the forge's mode files (targets/forge/src/variants/<lesson>).

require_once __DIR__ . '/client.php';
require_once __DIR__ . '/code.php';
require_once __DIR__ . '/pipelines.php';
require_once __DIR__ . '/audit.php';
require_once __DIR__ . '/status.php';

return static function (Request $req): Response {
    if ($req->method !== 'GET' && $req->method !== 'HEAD') {
        return nordvik_not_found($req->base());
    }
    if ($req->path === FORGE_CODE_PATH) {
        return forge_code_page($req);
    }
    if ($req->path === FORGE_PIPELINES_PATH) {
        return forge_pipelines_page($req);
    }
    if (preg_match('#^it/pipelines/(\d{1,6}|latest)$#D', $req->path, $m) === 1) {
        return forge_pipeline_page($req, $m[1]);
    }
    if ($req->path === 'ops/logs') {
        return forge_audit_page($req);
    }
    if ($req->path === FORGE_STATUS_PATH) {
        return forge_status_page($req);
    }
    return nordvik_not_found($req->base());
};
