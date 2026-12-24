import "@mcp-b/global"

// Long enough for a person to answer the approval dialog, which waits up to 5 minutes.
const embed = Object.assign(document.createElement("script"), {
  src: "/webmcp-relay/embed.js",
})
embed.dataset.requestTimeout = "310000"

// Without a local relay running, the widget looks for one on ports 9333 to 9348 of 127.0.0.1 and
// [::1], and the browser logs each failed WebSocket. ?relay=off stops that for this browser (the
// widget then connects only when asked); ?relay=on starts it again.
const relayParam = new URLSearchParams(window.location.search).get("relay")
if (relayParam === "off") localStorage.setItem("relay", "off")
else if (relayParam === "on") localStorage.removeItem("relay")
if (localStorage.getItem("relay") === "off") embed.dataset.autoConnect = "false"
document.head.append(embed)
