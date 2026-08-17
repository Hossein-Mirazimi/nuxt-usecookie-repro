# Report: after-fix-all-cookies-present

- Browser: Chrome/151.0.7922.76
- Page: http://localhost:3000/

| Measurement | Value |
| --- | ---: |
| Cookies present | 20 (1215 bytes) |
| Distinct cookie names requested | 20 |
| Components calling the composable | 10 |
| `useCookie()` calls | 200 |
| **`document.cookie` reads** | **1** |
| **`document.cookie` writes** | **0** |
| Reads per `useCookie()` call | 0.01 |
| Time inside the native getter | 1.3 ms |

Result: reads are deduplicated.
