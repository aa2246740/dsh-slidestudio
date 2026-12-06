export default function slidestudio(pi) {
  pi.registerMcpServer?.("slidestudio", {
    command: "slidestudio",
    args: ["mcp"],
    exposure: "direct",
    description: "Editable PPTX slides (YAML PPTD v2) with live editor preview",
  });
  pi.registerCommand("slides", {
    description: "Show the SlideStudio editor setup",
    handler: async (_args, ctx) => {
      ctx.ui.notify(
        "Run slidestudio serve --open in a terminal, or use the editorUrl returned by slides_preview.",
        "info",
      );
    },
  });
}
