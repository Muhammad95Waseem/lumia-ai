import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Table } from "@/components/ui/Table";

type Row = { id: string; name: string; score: number };
const rows: Row[] = [
  { id: "1", name: "Ada", score: 90 },
  { id: "2", name: "Grace", score: 80 },
];

describe("Table", () => {
  it("renders headers with scope=col and one row per item", () => {
    render(
      <Table<Row>
        columns={[
          { key: "name", header: "Name" },
          { key: "score", header: "Score" },
        ]}
        rows={rows}
        rowKey={(r) => r.id}
      />,
    );
    const header = screen.getByRole("columnheader", { name: "Name" });
    expect(header.getAttribute("scope")).toBe("col");
    expect(screen.getAllByRole("row").length).toBe(3);
    expect(screen.getByText("Grace")).toBeTruthy();
    expect(screen.getByText("80")).toBeTruthy();
  });

  it("uses a custom cell renderer", () => {
    render(
      <Table<Row>
        columns={[{ key: "score", header: "Score", render: (r) => `${r.score}%` }]}
        rows={rows}
        rowKey={(r) => r.id}
      />,
    );
    expect(screen.getByText("90%")).toBeTruthy();
  });

  it("renders the empty node when there are no rows", () => {
    render(
      <Table<Row>
        columns={[{ key: "name", header: "Name" }]}
        rows={[]}
        rowKey={(r) => r.id}
        empty={<p>No results yet</p>}
      />,
    );
    expect(screen.getByText("No results yet")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("is keyboard scrollable", () => {
    const { container } = render(
      <Table<Row> columns={[{ key: "name", header: "Name" }]} rows={rows} rowKey={(r) => r.id} />,
    );
    expect(container.firstElementChild?.getAttribute("tabindex")).toBe("0");
  });
});
