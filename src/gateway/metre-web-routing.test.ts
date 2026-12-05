import { describe, expect, it } from "vitest";
import {
  classifyMetreWebRequest,
  isMetreWebPath,
  normalizeMetreBasePath,
} from "./metre-web-routing.js";

describe("classifyMetreWebRequest", () => {
  it("redirects the bare /metre entrypoint with the original query", () => {
    expect(
      classifyMetreWebRequest({
        basePath: "",
        pathname: "/metre",
        search: "?session=x",
        method: "GET",
      }),
    ).toEqual({ kind: "redirect", location: "/metre/?session=x" });
  });

  it("classifies the bootstrap config path", () => {
    expect(
      classifyMetreWebRequest({
        basePath: "",
        pathname: "/metre/control-ui-config.json",
        search: "",
        method: "GET",
      }),
    ).toEqual({ kind: "config" });
  });

  it("serves index.html for the /metre/ root", () => {
    expect(
      classifyMetreWebRequest({ basePath: "", pathname: "/metre/", search: "", method: "HEAD" }),
    ).toEqual({ kind: "serve", relativePath: "index.html" });
  });

  it("passes unrelated paths through to other handlers", () => {
    expect(
      classifyMetreWebRequest({ basePath: "", pathname: "/chat", search: "", method: "GET" }),
    ).toEqual({ kind: "not-metre-web" });
    expect(
      classifyMetreWebRequest({
        basePath: "",
        pathname: "/metre-other",
        search: "",
        method: "GET",
      }),
    ).toEqual({ kind: "not-metre-web" });
  });

  it("does not claim write methods", () => {
    expect(
      classifyMetreWebRequest({ basePath: "", pathname: "/metre/", search: "", method: "POST" }),
    ).toEqual({ kind: "not-metre-web" });
  });

  it("honours a configured basePath", () => {
    expect(
      classifyMetreWebRequest({
        basePath: "/gateway",
        pathname: "/gateway/metre/assets/app.js",
        search: "",
        method: "GET",
      }),
    ).toEqual({ kind: "serve", relativePath: "assets/app.js" });
    expect(isMetreWebPath("/gateway", "/gateway/metre/")).toBe(true);
    expect(isMetreWebPath("/gateway", "/metre/")).toBe(false);
  });

  it("normalizes basePath trailing slashes", () => {
    expect(normalizeMetreBasePath("/gateway/")).toBe("/gateway");
    expect(normalizeMetreBasePath("/")).toBe("");
  });
});
