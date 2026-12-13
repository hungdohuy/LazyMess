import { expect, test } from "bun:test";
import { listColumn } from "./list-column";

interface Node {
  name: string;
  children: Node[];
}
const node = (name: string, ...children: Node[]): Node => ({ name, children });
const find = (navigation: Node) =>
  listColumn(navigation, (parent) => parent.children.filter((child) => child.name !== "ours"));

test("finds the chat list's column under any number of wrappers", () => {
  const column = node("column", node("header"), node("search"), node("list"));
  expect(find(node("nav", node("a", column)))?.name).toBe("column");
  expect(find(node("nav", node("a", node("b", node("c", column)))))?.name).toBe("column");
  // LazyMess's pane edge sits beside Facebook's wrapper.
  expect(find(node("nav", node("a", column), node("ours")))?.name).toBe("column");
  // Nothing to pad: an empty chain, or the landmark itself.
  expect(find(node("nav", node("a", node("b"))))).toBeNull();
  expect(find(node("nav", node("x"), node("y")))).toBeNull();
});
