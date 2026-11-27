# Security Policy

## Reporting a vulnerability

Please **do not open a public issue** for security problems.

If this project is hosted on GitHub, report it privately through the repository's **Security** tab
→ **Report a vulnerability**. Include what you found, how to reproduce it, and the impact you expect.

This is a personal project maintained in spare time. You can expect an acknowledgement within a
week, and fixes as soon as practical.

## Supported versions

Only the latest version on the `main` branch receives security fixes.

## Threat model

### Assets

Files the tool reads and writes, and the machine it runs on.

### Untrusted input

Command-line arguments, environment variables and input files.

### Trust boundaries

User input → file system and child processes: paths and arguments are validated first.

### Top risks

Path traversal or command injection from input: no shell strings built from input.
