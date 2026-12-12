/** Must load before any `ws` / zca-js import (ESM import order). */
process.env.WS_NO_BUFFER_UTIL ??= "1";
process.env.WS_NO_UTF_8_VALIDATE ??= "1";
