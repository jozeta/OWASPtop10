<?php
// The staff handbook's editor account (A05 exposed-git), outside every repository: the bcrypt hash (cost 10, made
// once with password_hash) of the editor's password, per copy of the site. Demo passwords, used by the lesson and its tests.
// Vulnerable and Naive never changed the password after it left the repository; Fixed's was changed.
return [
    'vulnerable' => '$2y$10$zH3nNcnqAlsHyCUejkCeee49YnwecwMle33u2e0Vms0OZP2iivCrO', // nosemgrep: generic.secrets.security.detected-bcrypt-hash.detected-bcrypt-hash -- a demo password's hash (the lesson and its tests); secret-scan:allow
    'naive' => '$2y$10$zH3nNcnqAlsHyCUejkCeee49YnwecwMle33u2e0Vms0OZP2iivCrO', // nosemgrep: generic.secrets.security.detected-bcrypt-hash.detected-bcrypt-hash -- a demo password's hash (the lesson and its tests); secret-scan:allow
    'fixed' => '$2y$10$peC/IKZoAK72zlSivvqGA.HMOuFudWI22x3zhcDoKYulQ7PIfZTOS', // nosemgrep: generic.secrets.security.detected-bcrypt-hash.detected-bcrypt-hash -- a demo password's hash (the lesson and its tests); secret-scan:allow
];
