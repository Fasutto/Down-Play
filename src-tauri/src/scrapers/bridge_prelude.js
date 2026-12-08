(function() {
  if (typeof window.__dpSendBridgePayload === "function") return;
  function chunkUtf16Safe(str, maxChars) {
    const chunks = [];
    let start = 0;
    while (start < str.length) {
      let end = Math.min(start + maxChars, str.length);
      if (end < str.length) {
        const code = str.charCodeAt(end - 1);
        if (code >= 0xD800 && code <= 0xDBFF) end--;
      }
      chunks.push(str.slice(start, end));
      start = end;
    }
    return chunks.length ? chunks : ["{}"];
  }
  window.__dpSendBridgePayload = function(nonce, payload) {
    const chunks = chunkUtf16Safe(JSON.stringify(payload), 2200);
    const total = chunks.length;
    for (let i = 0; i < total; i++) {
      const url =
        "https://__DOWNPLAY_BRIDGE_HOST__/chunk?t=" +
        encodeURIComponent(nonce) +
        "&i=" + i +
        "&n=" + total +
        "&d=" + encodeURIComponent(chunks[i]);
      setTimeout(() => { window.location.href = url; }, i * 25);
    }
  };
})();
