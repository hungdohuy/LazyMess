// The chat list's column, for the macOS title bar strip (features/title-bar.ts).

/**
 * The element under the chat list's navigation landmark that lays out the
 * list's parts: the first one, going down, with more than one child. Facebook
 * wraps it in single-child elements and changes how many, so it isn't found
 * by depth. `childrenOf` gives Facebook's children only, without what
 * LazyMess adds. Null when the chain ends before one.
 */
export function listColumn<T>(navigation: T, childrenOf: (node: T) => T[]): T | null {
  let node = navigation;
  let children = childrenOf(node);
  while (children.length === 1 && children[0]) {
    node = children[0];
    children = childrenOf(node);
  }
  return node !== navigation && children.length > 1 ? node : null;
}
