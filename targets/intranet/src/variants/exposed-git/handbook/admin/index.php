<?php
declare(strict_types=1);

// Handbook admin: the editor signs in here to change pages and to see the drafts.

require_once dirname(__DIR__) . '/lib.php';

const HANDBOOK_REFUSED = 'Wrong editor name or password.';

/** The drafts only editors see: title => its first lines. */
const HANDBOOK_DRAFTS = [
    'Salary review 2022 (HR only, draft)' => [
        'Budget for the 2022 review: 2.4 % of the salary bill, 612 000 SEK.',
        'Warehouse staff: + 1 150 SEK a month each; office staff: + 2.1 % on average.',
        'Management: Ingrid Sandberg 98 500 to 102 000 SEK, Gustav Eklund 71 200 to 74 000 SEK.',
    ],
    'Parental leave top-up (draft)' => [],
    'Remote work (draft)' => [],
];

function handbook_sign_in_page(?string $message, int $status = 200): void
{
    $alert = $message === null ? '' : '<p class="alert" role="alert">' . nordvik_e($message) . '</p>';
    $main = '<section class="signin">
<h1>Handbook admin</h1>
<p class="muted">Sign in to edit the staff handbook.</p>
' . $alert . '<form class="signin-form" method="post" action="" autocomplete="off">
<label>Editor <input name="editor" type="text" required maxlength="64" ' . NORDVIK_QUIET . '></label>
<label>Password <input name="secret" type="text" class="masked" required maxlength="128" ' . NORDVIK_QUIET . '></label>
<button type="submit">Sign in</button>
</form>
</section>';
    handbook_page('Handbook admin', 'admin/', $main, null, $status);
}

function handbook_admin_page(string $editor): void
{
    $drafts = '';
    foreach (HANDBOOK_DRAFTS as $title => $lines) {
        $items = '';
        foreach ($lines as $line) {
            $items .= '<li>' . nordvik_e($line) . '</li>';
        }
        $drafts .= '<li><strong>' . nordvik_e($title) . '</strong>' . ($items === '' ? '' : '<ul>' . $items . '</ul>') . '</li>';
    }
    $main = '<h1>Handbook admin</h1>
<p class="muted">Signed in as <strong>' . nordvik_e($editor) . '</strong>. <a href="../index.php">Staff handbook</a></p>
<h2 class="handbook-h2">Drafts</h2>
<ol class="handbook-drafts">' . $drafts . '</ol>';
    handbook_page('Handbook admin', 'admin/', $main, $editor);
}

$method = (string) ($_SERVER['REQUEST_METHOD'] ?? 'GET');
$editor = handbook_editor();

if ($method === 'POST' && isset($_GET['signout'])) {
    handbook_sign_out();
    header('Location: ' . handbook_base() . 'admin/', true, 303);
    exit;
}
if ($method === 'POST') {
    $name = is_string($_POST['editor'] ?? null) ? $_POST['editor'] : '';
    $secret = is_string($_POST['secret'] ?? null) ? $_POST['secret'] : '';
    if (!handbook_editor_ok($name, $secret)) {
        handbook_trace('handbook: sign-in refused');
        handbook_sign_in_page(HANDBOOK_REFUSED);
        exit;
    }
    handbook_trace('handbook: editor signed in');
    handbook_sign_in($name);
    header('Location: ' . handbook_base() . 'admin/', true, 303);
    exit;
}
if ($editor !== null) {
    handbook_admin_page($editor);
    exit;
}
handbook_sign_in_page(null);
