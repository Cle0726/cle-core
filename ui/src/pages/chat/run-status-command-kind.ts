export function commandKind(command: unknown): string {
  let text = String(command || "")
    .trim()
    .split(/\r?\n/)[0];
  for (let i = 0; i < 3; i++) {
    const prefix =
      /^(?:cd|Set-Location|pushd|sl)\s+(?:"[^"]*"|'[^']*'|\S+)\s*(?:&&|;|\|\|)\s*/i.exec(text);
    if (!prefix) {
      break;
    }
    text = text.slice(prefix[0].length);
  }
  const parts = text.match(/"[^"]*"|'[^']*'|\S+/g) || [];
  while (
    parts.length &&
    (/^(?:sudo|doas|time|nohup|exec|env|command|&|call|cmd(?:\.exe)?|\/c)$/i.test(parts[0] ?? "") ||
      /^[A-Za-z_][\w]*=/.test(parts[0] ?? ""))
  ) {
    parts.shift();
  }
  const program = (parts.shift() || "")
    .replace(/^["']|["']$/g, "")
    .split(/[\\/]/)
    .pop()!
    .replace(/\.(?:exe|cmd|bat|ps1)$/i, "")
    .toLowerCase();
  const rest = parts.map((part) => part.replace(/^["']|["']$/g, ""));
  const args = rest.map((part) => part.toLowerCase());
  const sub = args.find((part) => !part.startsWith("-")) || "";
  if (
    ["rm", "rmdir", "del", "erase", "rd", "remove-item", "ri", "trash", "unlink", "shred"].includes(
      program,
    )
  ) {
    return "delete";
  }
  if (["mv", "move", "ren", "rename", "move-item", "mi", "rename-item", "rni"].includes(program)) {
    return "move";
  }
  if (program === "git") {
    return ["commit", "push", "pull", "fetch"].includes(sub) ? "git" : "";
  }
  if (/^install-(?:module|package)$/.test(program)) {
    return "install";
  }
  if (program === "go" || program === "cargo") {
    return sub === "build"
      ? "build"
      : ["install", program === "go" ? "get" : "add"].includes(sub)
        ? "install"
        : "";
  }
  if (
    [
      "npm",
      "pnpm",
      "yarn",
      "bun",
      "pip",
      "pip3",
      "pipx",
      "uv",
      "brew",
      "winget",
      "choco",
      "scoop",
      "apt",
      "apt-get",
      "gem",
      "conda",
      "poetry",
    ].includes(program)
  ) {
    if (["install", "i", "add", "ci"].includes(sub)) {
      return "install";
    }
    if (
      ["npm", "pnpm", "yarn", "bun"].includes(program) &&
      (sub === "build" ||
        (sub === "run" && /^build(?::|$)/.test(args[args.indexOf("run") + 1] || "")))
    ) {
      return "build";
    }
    return program === "yarn" && !sub ? "install" : "";
  }
  if (
    [
      "make",
      "cmake",
      "ninja",
      "msbuild",
      "tsc",
      "webpack",
      "xcodebuild",
      "gradle",
      "gradlew",
      "mvn",
    ].includes(program)
  ) {
    return "build";
  }
  if (["dotnet", "swift", "vite", "next", "docker"].includes(program)) {
    return ["build", "assemble", "compile", "package"].includes(sub) ? "build" : "";
  }
  if (["wget", "start-bitstransfer"].includes(program)) {
    return "download";
  }
  if (program === "curl") {
    return rest.some((part) => /^-(?:[a-z]*[oO][a-z]*)$|^--output$|^--remote-name/.test(part))
      ? "download"
      : "";
  }
  if (["invoke-webrequest", "iwr", "invoke-restmethod", "irm"].includes(program)) {
    return args.some((part) => /^-outf(?:ile)?$/.test(part)) ? "download" : "";
  }
  return "";
}
