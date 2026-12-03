import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Select } from "@/components/ui/Select";

const options = [
  { value: "python", label: "Python" },
  { value: "cpp", label: "C++" },
];

describe("Select", () => {
  it("shows the current value and lists the options", () => {
    render(
      <Select aria-label="Language" value="cpp" onChange={() => undefined} options={options} />,
    );
    const select = screen.getByLabelText("Language") as HTMLSelectElement;
    expect(select.value).toBe("cpp");
    expect(select.options.length).toBe(2);
  });

  it("calls onChange with the chosen value", () => {
    const onChange = vi.fn();
    render(<Select aria-label="Language" value="python" onChange={onChange} options={options} />);
    fireEvent.change(screen.getByLabelText("Language"), { target: { value: "cpp" } });
    expect(onChange).toHaveBeenCalledWith("cpp");
  });

  it("marks invalid", () => {
    render(
      <Select
        aria-label="Language"
        value="python"
        invalid
        onChange={() => undefined}
        options={options}
      />,
    );
    expect(screen.getByLabelText("Language").getAttribute("aria-invalid")).toBe("true");
  });
});
