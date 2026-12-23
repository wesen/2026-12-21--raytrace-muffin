// The log's commands: slop glog <store> post add|ls|rm, slop glog <store> say now (or slop on <store> …)
doc`---
verb: add
---
Posts a picture and its story. The picture comes in on stdin as base64:

    base64 < render.jpg | slop on griddle-log post add "Caustics in a ring" \
      --note "A cardioid, from photon mapping." --tags caustics --facts "256 samples"

Without anything piped in it is a post of words only.`;
function add(title, note, tags, facts, w, h, image) {
  return require("slop").board().call("add", { title, note, tags, facts, w, h, image });
}
__verb__("add", {
  parents: ["post"], short: "Post a picture (base64 on stdin) with a title and a note",
  fields: {
    title: { argument: true, help: "What the picture shows" }, note: { help: "What is new, or what went wrong", default: "" },
    tags: { type: "stringList", help: "Tags (repeat or comma-separate)" }, facts: { type: "stringList", help: "Short facts, such as '256 samples'" },
    w: { type: "int", default: 0, help: "Width in pixels" }, h: { type: "int", default: 0, help: "Height in pixels" },
    image: { type: "stdin", format: "text", default: "", help: "JPEG, PNG or WebP as base64" },
  },
});
function ls(limit) { return require("slop").board().call("list", { limit }).map(p => ({ id: p.id, at: new Date(p.at).toISOString(), title: p.title, tags: (p.tags || []).join(" ") })); }
__verb__("ls", { parents: ["post"], short: "The latest posts", fields: { limit: { type: "int", default: 20, help: "At most this many" } } });
function rm(id) { return require("slop").board().call("remove", { id }); }
__verb__("rm", { parents: ["post"], short: "Take a post down", fields: { id: { argument: true, help: "The post's id" } } });
function now(text) { return require("slop").board().call("now", { text }); }
__verb__("now", { parents: ["say"], short: "Say what is being worked on; it shows at the top of the page", fields: { text: { argument: true, help: "One line" } } });
