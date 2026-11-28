## Why

```php
$out = shell_exec("ping " . $host);
```

## Fix

```php
$out = shell_exec("ping " . escapeshellarg($host));
```

## Recap
