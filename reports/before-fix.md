# Report: before-fix

- Browser: Chrome/151.0.7922.76
- Page: http://localhost:3000/

| Measurement | Value |
| --- | ---: |
| Cookies present | 17 (1021 bytes) |
| Distinct cookie names requested | 20 |
| Components calling the composable | 10 |
| `useCookie()` calls | 200 |
| **`document.cookie` reads** | **200** |
| **`document.cookie` writes** | **30** |
| Reads per `useCookie()` call | 1.00 |
| Time inside the native getter | 10.5 ms |

Result: reads scale with call count, not with distinct cookie names.
