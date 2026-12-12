/**
 * Next/webpack can resolve optional `bufferutil` to a broken stub.
 * Force `ws` (used by Softtynet zca-js) onto pure-JS path before it loads.
 */
process.env.WS_NO_BUFFER_UTIL ??= "1";
process.env.WS_NO_UTF_8_VALIDATE ??= "1";
