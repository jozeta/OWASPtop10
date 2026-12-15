<?php
declare(strict_types=1);

// The intranet's lessons: variant id => mode => the mode file, which returns Closure(Request): Response.
// Each mode is mounted at /v/<variant>/<mode>/.
return [
    'cmdi-append' => [
        'vulnerable' => __DIR__ . '/variants/cmdi-append/vulnerable.php',
        'naive' => __DIR__ . '/variants/cmdi-append/naive.php',
        'fixed' => __DIR__ . '/variants/cmdi-append/fixed.php',
    ],
    'cmdi-blind' => [
        'vulnerable' => __DIR__ . '/variants/cmdi-blind/vulnerable.php',
        'naive' => __DIR__ . '/variants/cmdi-blind/naive.php',
        'fixed' => __DIR__ . '/variants/cmdi-blind/fixed.php',
    ],
    'cmdi-eval' => [
        'vulnerable' => __DIR__ . '/variants/cmdi-eval/vulnerable.php',
        'naive' => __DIR__ . '/variants/cmdi-eval/naive.php',
        'fixed' => __DIR__ . '/variants/cmdi-eval/fixed.php',
    ],
    'path-traversal' => [
        'vulnerable' => __DIR__ . '/variants/path-traversal/vulnerable.php',
        'naive' => __DIR__ . '/variants/path-traversal/naive.php',
        'fixed' => __DIR__ . '/variants/path-traversal/fixed.php',
    ],
    'path-traversal-filter' => [
        'vulnerable' => __DIR__ . '/variants/path-traversal-filter/vulnerable.php',
        'naive' => __DIR__ . '/variants/path-traversal-filter/naive.php',
        'fixed' => __DIR__ . '/variants/path-traversal-filter/fixed.php',
    ],
    'brute-force-hydra' => [
        'vulnerable' => __DIR__ . '/variants/brute-force-hydra/vulnerable.php',
        'naive' => __DIR__ . '/variants/brute-force-hydra/naive.php',
        'fixed' => __DIR__ . '/variants/brute-force-hydra/fixed.php',
    ],
    'password-spraying' => [
        'vulnerable' => __DIR__ . '/variants/password-spraying/vulnerable.php',
        'naive' => __DIR__ . '/variants/password-spraying/naive.php',
        'fixed' => __DIR__ . '/variants/password-spraying/fixed.php',
    ],
    'session-fixation' => [
        'vulnerable' => __DIR__ . '/variants/session-fixation/vulnerable.php',
        'naive' => __DIR__ . '/variants/session-fixation/naive.php',
        'fixed' => __DIR__ . '/variants/session-fixation/fixed.php',
    ],
    'default-credentials' => [
        'vulnerable' => __DIR__ . '/variants/default-credentials/vulnerable.php',
        'naive' => __DIR__ . '/variants/default-credentials/naive.php',
        'fixed' => __DIR__ . '/variants/default-credentials/fixed.php',
    ],
    'xxe-file-read' => [
        'vulnerable' => __DIR__ . '/variants/xxe-file-read/vulnerable.php',
        'naive' => __DIR__ . '/variants/xxe-file-read/naive.php',
        'fixed' => __DIR__ . '/variants/xxe-file-read/fixed.php',
    ],
    // A06: the mode files are Bash CGIs (vulnerable.cgi, naive.cgi, fixed.cgi) that Apache runs itself
    // (zz-nordvik.conf); the console page around them is the same in every mode.
    'shellshock-cgi' => [
        'vulnerable' => __DIR__ . '/variants/shellshock-cgi/nas.php',
        'naive' => __DIR__ . '/variants/shellshock-cgi/nas.php',
        'fixed' => __DIR__ . '/variants/shellshock-cgi/nas.php',
    ],
    // A08: the Deploy page is the same in every mode; the mode files are the build server's recipes
    // (targets/builder/src/variants/dependency-confusion), which the page asks for by its mode.
    'dependency-confusion' => [
        'vulnerable' => __DIR__ . '/variants/dependency-confusion/deploy.php',
        'naive' => __DIR__ . '/variants/dependency-confusion/deploy.php',
        'fixed' => __DIR__ . '/variants/dependency-confusion/deploy.php',
    ],
    // A09: the staff sign-in with its log; the mode files are how each mode writes a sign-in event.
    'log-injection' => [
        'vulnerable' => __DIR__ . '/variants/log-injection/vulnerable.php',
        'naive' => __DIR__ . '/variants/log-injection/naive.php',
        'fixed' => __DIR__ . '/variants/log-injection/fixed.php',
    ],
    // A09: the staff sign-in with its log; the mode files are the alert rules that read it.
    'brute-force-no-alert' => [
        'vulnerable' => __DIR__ . '/variants/brute-force-no-alert/vulnerable.php',
        'naive' => __DIR__ . '/variants/brute-force-no-alert/naive.php',
        'fixed' => __DIR__ . '/variants/brute-force-no-alert/fixed.php',
    ],
    // A09: IT's Network check (A03's injection, in every mode) with its log; the mode files are where the log goes.
    'logs-deleted-after-rce' => [
        'vulnerable' => __DIR__ . '/variants/logs-deleted-after-rce/vulnerable.php',
        'naive' => __DIR__ . '/variants/logs-deleted-after-rce/naive.php',
        'fixed' => __DIR__ . '/variants/logs-deleted-after-rce/fixed.php',
    ],
    // LLM02: IT's Handbook assistant (behind the staff sign-on); the mode files are what its retrieval may search
    // and which questions it answers.
    'rag-hr-leak' => [
        'vulnerable' => __DIR__ . '/variants/rag-hr-leak/vulnerable.php',
        'naive' => __DIR__ . '/variants/rag-hr-leak/naive.php',
        'fixed' => __DIR__ . '/variants/rag-hr-leak/fixed.php',
    ],
    // The CI/CD lab: IT's Code, Pipelines, Audit log and Service status pages over Nordvik Git, the same in every mode;
    // the mode files are the forge's (targets/forge/src/variants/<lesson>). forge-selftest is the stack tests' own.
    'forge-selftest' => [
        'vulnerable' => __DIR__ . '/forge/routes.php',
        'naive' => __DIR__ . '/forge/routes.php',
        'fixed' => __DIR__ . '/forge/routes.php',
    ],
    'poisoned-pipeline' => [
        'vulnerable' => __DIR__ . '/forge/routes.php',
        'naive' => __DIR__ . '/forge/routes.php',
        'fixed' => __DIR__ . '/forge/routes.php',
    ],
    'release-tag-bypass' => [
        'vulnerable' => __DIR__ . '/forge/routes.php',
        'naive' => __DIR__ . '/forge/routes.php',
        'fixed' => __DIR__ . '/forge/routes.php',
    ],
    'stale-contractor-token' => [
        'vulnerable' => __DIR__ . '/forge/routes.php',
        'naive' => __DIR__ . '/forge/routes.php',
        'fixed' => __DIR__ . '/forge/routes.php',
    ],
    'history-rewrite-unlogged' => [
        'vulnerable' => __DIR__ . '/forge/routes.php',
        'naive' => __DIR__ . '/forge/routes.php',
        'fixed' => __DIR__ . '/forge/routes.php',
    ],
];
