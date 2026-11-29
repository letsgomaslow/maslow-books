import type { ComponentProps } from "react";

/*
 * An owner table that stacks on a phone (`.mb-stack`, spec §6.3): each element states its table role, because the
 * phone layout changes `display` on the table, its rows and cells, and WebKit then drops their native semantics for
 * VoiceOver (ruling R22). Use these in place of the plain table elements; everything else passes through.
 */

export function StackTable(props: ComponentProps<"table">) {
  // biome-ignore lint/a11y/noRedundantRoles: display changes on phone drop native table semantics in WebKit/VoiceOver
  return <table role="table" {...props} />;
}

export function StackHead(props: ComponentProps<"thead">) {
  // biome-ignore lint/a11y/noRedundantRoles: display changes on phone drop native table semantics in WebKit/VoiceOver
  return <thead role="rowgroup" {...props} />;
}

export function StackBody(props: ComponentProps<"tbody">) {
  // biome-ignore lint/a11y/noRedundantRoles: display changes on phone drop native table semantics in WebKit/VoiceOver
  return <tbody role="rowgroup" {...props} />;
}

export function StackRow(props: ComponentProps<"tr">) {
  // biome-ignore lint/a11y/noRedundantRoles: display changes on phone drop native table semantics in WebKit/VoiceOver
  return <tr role="row" {...props} />;
}

/** A header cell: `columnheader`, or `rowheader` with `scope="row"`. */
export function StackTh(props: ComponentProps<"th">) {
  return <th role={props.scope === "row" ? "rowheader" : "columnheader"} {...props} />;
}

export function StackCell(props: ComponentProps<"td">) {
  // biome-ignore lint/a11y/noRedundantRoles: display changes on phone drop native table semantics in WebKit/VoiceOver
  return <td role="cell" {...props} />;
}
