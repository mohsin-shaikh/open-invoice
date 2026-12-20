import "@mcp-b/global"

// Long enough for a person to answer the approval dialog, which waits up to 5 minutes.
const embed = Object.assign(document.createElement("script"), {
  src: "/webmcp-relay/embed.js",
})
embed.dataset.requestTimeout = "310000"
document.head.append(embed)
