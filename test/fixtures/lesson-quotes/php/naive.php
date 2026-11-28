<?php
// VULNERABLE ON PURPOSE: fixture
$out = shell_exec('ping "' . $host . '"');
