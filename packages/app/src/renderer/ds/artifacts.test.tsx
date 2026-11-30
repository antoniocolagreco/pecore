import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { PullRequestLink } from "./artifacts";

afterEach(cleanup);

it("keeps a disconnected pull request URL as plain text", () => {
  const { container } = render(<PullRequestLink url="https://github.com/ada/shop/pull/42" linked={false} />);
  const text = container.firstElementChild!;
  expect(text.textContent).toBe("https://github.com/ada/shop/pull/42");
  expect(text.tagName).toBe("SPAN");
  expect(text.getAttribute("class")).toBeNull();
});

it("links an https pull request URL when connected", () => {
  const { container } = render(<PullRequestLink url="https://github.com/ada/shop/pull/42" />);
  const link = container.querySelector("a")!;
  expect(link.getAttribute("href")).toBe("https://github.com/ada/shop/pull/42");
});
