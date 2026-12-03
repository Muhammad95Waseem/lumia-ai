import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import * as icons from "@/components/ui/icons";

// Contract 7.2: exactly these icons.
const EXPECTED = [
  "IconBell",
  "IconBook",
  "IconCalendar",
  "IconChart",
  "IconChat",
  "IconCheck",
  "IconChevronDown",
  "IconChevronLeft",
  "IconChevronRight",
  "IconClock",
  "IconCode",
  "IconCopy",
  "IconDashboard",
  "IconEdit",
  "IconFlame",
  "IconInfo",
  "IconLock",
  "IconLogout",
  "IconMenu",
  "IconMoon",
  "IconPlay",
  "IconPlus",
  "IconQuiz",
  "IconRefresh",
  "IconSearch",
  "IconSend",
  "IconSettings",
  "IconSparkles",
  "IconStop",
  "IconSun",
  "IconTrash",
  "IconWarning",
  "IconX",
];

describe("icons", () => {
  it("exports exactly the contract icon names", () => {
    expect(Object.keys(icons).sort()).toEqual([...EXPECTED].sort());
    expect(EXPECTED.length).toBe(33);
  });

  it("every icon renders an svg that is decorative by default", () => {
    for (const name of EXPECTED) {
      const Icon = (icons as unknown as Record<string, (p: icons.IconProps) => React.ReactElement>)[
        name
      ];
      expect(Icon, name).toBeTypeOf("function");
      const { container, unmount } = render(<>{Icon?.({})}</>);
      const svg = container.querySelector("svg");
      expect(svg, name).toBeTruthy();
      expect(svg?.getAttribute("aria-hidden"), name).toBe("true");
      unmount();
    }
  });

  it("a titled icon is exposed as an image", () => {
    render(<icons.IconSend title="Send" />);
    expect(screen.getByRole("img", { name: "Send" })).toBeTruthy();
  });

  it("defaults to 20 px and accepts a size", () => {
    const { container, rerender } = render(<icons.IconCheck />);
    expect(container.querySelector("svg")?.getAttribute("width")).toBe("20");
    rerender(<icons.IconCheck size={32} />);
    expect(container.querySelector("svg")?.getAttribute("width")).toBe("32");
  });
});
