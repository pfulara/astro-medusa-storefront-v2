import { describe, expect, it } from "vitest";
import { findLocalImage, imageSourceOptions } from "@/lib/images";

describe("imageSourceOptions", () => {
  it("a /images/... URL points to a project file with dimensions from the import", () => {
    const local = findLocalImage("/images/products/urban-runner/grape-teal.png");
    expect(local).toMatchObject({ width: 1024, height: 1024, format: "png" });
    expect(imageSourceOptions("/images/products/urban-runner/grape-teal.png")).toEqual({ src: local });
  });

  it("a missing local file is an error, not a silent link to a missing asset", () => {
    expect(() => imageSourceOptions("/images/products/nope.png")).toThrow(/does not exist/);
  });

  it("remote URL: dimensions from the data, otherwise read at render time", () => {
    const url = "https://cdn.example.com/a.png";
    expect(imageSourceOptions(url, { width: 800, height: 600 })).toEqual({ src: url, width: 800, height: 600 });
    expect(imageSourceOptions(url, { width: 800, height: null })).toEqual({ src: url, inferSize: true });
    expect(imageSourceOptions(url)).toEqual({ src: url, inferSize: true });
  });
});
